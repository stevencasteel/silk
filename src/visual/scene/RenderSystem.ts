import { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { ArenaGeometry } from "../mesh/ArenaGeometry";
import { POST_PROCESSING_PRESETS, LIGHTING_RIG, PHOTOSENSITIVITY } from "../../core/engine/ArenaConfig";
import type { IFlashLimiter } from "../../contracts/IServices";
import { VisualRegistry } from "./VisualRegistry";
import { IEventBroker } from "../../contracts/ICore";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { ProceduralTextureGenerator } from "./ProceduralTextureGenerator";
import { createStudioEnvironment } from "../lighting/EnvironmentStudio";
import { AtmosphereLayer } from "./AtmosphereLayer";
import { getQualityTier } from "./QualityTier";
import * as BABYLON from "@babylonjs/core";

/**
 * Owns the Babylon engine, scene, camera and the post-processing stack.
 *
 * Stack, in order: SSAO (high tier) -> HDR scene -> glow layer for emissive
 * parts -> bloom -> ACES tonemap with a cinematic colour grade -> chromatic
 * aberration, grain and vignette driven by gameplay (damage, tension, flings).
 */
export class RenderSystem implements ISystem {
  readonly phase = SystemPhase.PostRender;
  // After the world is spawned, so the arena and shader compile see every mesh.
  readonly initPhase = InitPhase.UI;

  private engine: BABYLON.Engine | null = null;
  private scene: BABYLON.Scene | null = null;
  private canvas: HTMLCanvasElement;
  private pipeline: BABYLON.DefaultRenderingPipeline | null = null;
  private ssao: BABYLON.SSAO2RenderingPipeline | null = null;
  private glow: BABYLON.GlowLayer | null = null;
  private atmosphere: AtmosphereLayer | null = null;
  private _tracker = new SubscriptionTracker();

  // Gameplay-driven grading targets, eased every frame.
  private aberration = 0;
  private damagePulse = 0;
  private tension = 0;
  private launchKick = 0;
  private time = 0;
  /** Photosensitivity gate (TD10); set by the composition root. Reads through on use. */
  private flashGate: (() => IFlashLimiter) | null = null;

  /** INT: vignette pulses and exposure kicks are flashes and go through the limiter. */
  public setFlashLimiter(gate: () => IFlashLimiter): void {
    this.flashGate = gate;
  }

  private flashGranted(kind: "VIGNETTE" | "EXPOSURE", areaFrac: number, intensity: number): boolean {
    if (!this.flashGate) return true;
    const grant = this.flashGate().request(kind, areaFrac, intensity);
    return grant === "GRANTED" || grant === "MERGED";
  }

  constructor(
    canvas: HTMLCanvasElement,
    private visualRegistry: VisualRegistry,
    private broker: IEventBroker
  ) {
    this.canvas = canvas;
    const tier = getQualityTier();
    this.engine = new BABYLON.Engine(
      this.canvas,
      tier.msaaSamples > 1,
      {
        preserveDrawingBuffer: false,
        stencil: true,
        powerPreference: "high-performance",
        antialias: tier.msaaSamples > 1
      },
      true
    );
    this.engine.setHardwareScalingLevel(tier.hardwareScaling);
    this.scene = new BABYLON.Scene(this.engine);
    this.scene.clearColor = new BABYLON.Color4(0.012, 0.005, 0.022, 1.0);
    this.scene.ambientColor = new BABYLON.Color3(0, 0, 0);
    // Nothing is picked with the pointer; skip the per-move raycasts.
    this.scene.skipPointerMovePicking = true;

    // Every material must see the whole light rig. Babylon defaults to 4 and
    // silently ignores the rest, so set it the moment a material exists.
    this.scene.onNewMaterialAddedObservable.add((material) => {
      const lit = material as BABYLON.Material & { maxSimultaneousLights?: number };
      if (typeof lit.maxSimultaneousLights === "number") {
        lit.maxSimultaneousLights = LIGHTING_RIG.MAX_LIGHTS;
      }
    });

    // Bind early so getScene() is alive from InitPhase.Bootstrap.
    this.visualRegistry.setScene(this.scene);
  }

  public async init(): Promise<void> {
    const scene = this.scene!;
    const tier = getQualityTier();
    const preset = POST_PROCESSING_PRESETS;

    this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
      status: "Lighting the shaft..."
    });
    await this.warnIfSoftwareRendering();

    const camera = new BABYLON.FreeCamera(
      "renderCamera",
      new BABYLON.Vector3(
        preset.CAMERA.DEFAULT_POS.x,
        preset.CAMERA.DEFAULT_POS.y,
        preset.CAMERA.DEFAULT_POS.z
      ),
      scene
    );
    camera.setTarget(
      new BABYLON.Vector3(
        preset.CAMERA.DEFAULT_TARGET.x,
        preset.CAMERA.DEFAULT_TARGET.y,
        preset.CAMERA.DEFAULT_TARGET.z
      )
    );
    camera.fovMode = BABYLON.Camera.FOVMODE_HORIZONTAL_FIXED;
    // Tight near/far planes give the depth buffer (and SSAO) real precision.
    camera.minZ = 4;
    camera.maxZ = 140;
    scene.activeCamera = camera;

    const env = await createStudioEnvironment(scene, tier.name === "high" ? 256 : 128);
    if (env) {
      scene.environmentTexture = env;
      scene.environmentIntensity = LIGHTING_RIG.ENVIRONMENT_INTENSITY;
    }

    const pipeline = new BABYLON.DefaultRenderingPipeline("defaultPipeline", true, scene, [camera]);
    pipeline.samples = tier.msaaSamples;
    pipeline.fxaaEnabled = tier.msaaSamples <= 1;

    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 0.82;
    pipeline.bloomWeight = 0.42;
    pipeline.bloomKernel = 64;
    pipeline.bloomScale = 0.5;

    pipeline.imageProcessingEnabled = true;
    const ip = pipeline.imageProcessing;
    ip.toneMappingEnabled = true;
    ip.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
    ip.exposure = 1.22;
    ip.contrast = 1.25;
    ip.vignetteEnabled = true;
    ip.vignetteWeight = 2.2;
    ip.vignetteStretch = 0.25;
    ip.vignetteColor = new BABYLON.Color4(0.03, 0.0, 0.07, 1);
    ip.vignetteBlendMode = BABYLON.ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY;
    ip.ditheringEnabled = true;
    ip.ditheringIntensity = 1 / 255;

    // Cinematic grade: cool violet shadows, warm highlights, rich midtones.
    const curves = new BABYLON.ColorCurves();
    curves.globalSaturation = 12;
    curves.shadowsHue = 265;
    curves.shadowsDensity = 35;
    curves.shadowsSaturation = 40;
    curves.shadowsExposure = -6;
    curves.midtonesHue = 200;
    curves.midtonesDensity = 8;
    curves.highlightsHue = 35;
    curves.highlightsDensity = 18;
    curves.highlightsSaturation = 20;
    ip.colorCurvesEnabled = true;
    ip.colorCurves = curves;

    pipeline.chromaticAberrationEnabled = true;
    pipeline.chromaticAberration.aberrationAmount = 0.0;
    pipeline.chromaticAberration.radialIntensity = 1.4;

    pipeline.grainEnabled = true;
    pipeline.grain.intensity = 7;
    pipeline.grain.animated = true;

    pipeline.sharpenEnabled = tier.name === "high";
    pipeline.sharpen.edgeAmount = 0.18;
    pipeline.sharpen.colorAmount = 1.0;
    this.pipeline = pipeline;

    if (tier.ssao && BABYLON.SSAO2RenderingPipeline.IsSupported) {
      const ssao = new BABYLON.SSAO2RenderingPipeline("ssao", scene, { ssaoRatio: 0.5, blurRatio: 1 }, [camera]);
      ssao.radius = 1.6;
      ssao.totalStrength = 1.1;
      ssao.base = 0.08;
      ssao.samples = 12;
      ssao.maxZ = 140;
      ssao.minZAspect = 0.4;
      ssao.expensiveBlur = true;
      this.ssao = ssao;
    }

    // Selective glow for emissive detail (eyes, spikes, ticks, tether, sparks).
    const glow = new BABYLON.GlowLayer("emissiveGlow", scene, {
      mainTextureRatio: tier.glowRatio,
      blurKernelSize: tier.name === "high" ? 48 : 24
    });
    glow.intensity = 0.85;
    // Only small emissive accents glow. Large emissive surfaces (the Weaver's
    // abdomen, health-bug cores, the cocoon) would bloom into flat blobs.
    const glowNames = /^(leftTick|rightTick|spike|head_spike|spikeL|spikeR|eye|eyeL|eyeR|weaver_eye|foot|footL|footR|ring|stripL|stripR|hLineL|hLineR|heal_particle|girder_lamp|tether)/;
    glow.customEmissiveColorSelector = (mesh, _subMesh, material, result) => {
      const emissive = (material as BABYLON.Material & { emissiveColor?: BABYLON.Color3 }).emissiveColor;
      if (emissive && glowNames.test(mesh.name)) {
        result.set(emissive.r, emissive.g, emissive.b, 1);
      } else {
        result.set(0, 0, 0, 0);
      }
    };
    this.glow = glow;

    this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
      status: "Building 3D arena geometry..."
    });
    const arenaGeo = new ArenaGeometry(scene);
    await arenaGeo.generateElevatorShaft();

    this.atmosphere = new AtmosphereLayer(scene, tier);
    // Atmosphere sprites are additive and self-lit; keep them out of the glow pass.
    for (const m of this.atmosphere.meshes) glow.addExcludedMesh(m);

    this.subscribe();
    window.addEventListener("resize", this.handleResize);
    this.handleResize();
  }

  /**
   * Compiles every material against the final light rig and environment and
   * pushes a few frames through the GPU, so the first seconds of play never
   * stall on a shader compile.
   */
  public async warmUp(): Promise<void> {
    const scene = this.scene;
    const engine = this.engine;
    if (!scene || !engine) return;

    this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
      status: "Compiling shaders (this may take a moment)..."
    });

    const compiles: Promise<void>[] = [];
    for (const mesh of scene.meshes) {
      const material = mesh.material;
      if (!material || typeof material.forceCompilationAsync !== "function") continue;
      compiles.push(
        Promise.race([
          material.forceCompilationAsync(mesh).catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 4000))
        ])
      );
    }
    await Promise.all(compiles);

    await Promise.race([
      scene.whenReadyAsync(),
      new Promise<void>((resolve) => setTimeout(resolve, 15000))
    ]).catch((err) => console.warn("RenderSystem: ready check failed:", err));

    for (let i = 0; i < 3; i++) {
      engine.beginFrame();
      scene.render();
      engine.endFrame();
    }
  }

  private subscribe(): void {
    this._tracker.add(
      this.broker.subscribe(GameEvent.PLAYER_DAMAGED, (p) => {
        // Zero-damage web hits and i-frame-absorbed hits show no CA and no vignette pulse (05 §2).
        if (!p || p.amount <= 0 || p.blocked) return;
        this.aberration = Math.max(this.aberration, PHOTOSENSITIVITY.CA_MAX);
        if (this.flashGranted("VIGNETTE", 0.4, 1)) this.damagePulse = 1;
      })
    );
    this._tracker.add(
      this.broker.subscribe(GameEvent.WEAVER_DAMAGED, () => {
        this.aberration = Math.max(this.aberration, PHOTOSENSITIVITY.CA_MAX * 0.6);
      })
    );
    this._tracker.add(
      this.broker.subscribe(GameEvent.TETHER_TENSION_CHANGE, ({ tension }) => {
        this.tension = tension;
      })
    );
    this._tracker.add(
      this.broker.subscribe(GameEvent.PLAYER_STATE_CHANGE, (payload) => {
        if (payload.state === "LAUNCHING" && payload.launchPower !== undefined) {
          if (payload.launchPower >= 0.72) {
            this.aberration = Math.max(this.aberration, PHOTOSENSITIVITY.CA_MAX * 0.5 * payload.launchPower);
          }
          if (this.flashGranted("EXPOSURE", 1, payload.launchPower)) {
            this.launchKick = Math.max(this.launchKick, payload.launchPower);
          }
        }
      })
    );
    this._tracker.add(
      this.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.aberration = 0;
        this.damagePulse = 0;
        this.launchKick = 0;
        this.tension = 0;
      })
    );
  }

  public update(dt: number): void {
    this.time += dt;
    this.aberration = Math.max(0, this.aberration - dt * PHOTOSENSITIVITY.CA_MAX * 2.5);
    this.damagePulse = Math.max(0, this.damagePulse - dt * 2.4);
    this.launchKick = Math.max(0, this.launchKick - dt * 3.0);
  }

  public render(): void {
    const scene = this.scene;
    const engine = this.engine;
    if (!scene || !engine || !scene.activeCamera) return;

    if (this.pipeline) {
      const ip = this.pipeline.imageProcessing;
      // Tension closes the frame in; a hit flashes it red-violet and desaturates.
      const strain = Math.max(0, (this.tension - 0.427) / 0.573);
      ip.vignetteWeight = 2.2 + strain * 1.6 + this.damagePulse * 2.5;
      ip.vignetteColor.r = 0.03 + this.damagePulse * 0.35;
      if (ip.colorCurves) {
        ip.colorCurves.globalSaturation = 12 - this.damagePulse * 60 + strain * 10;
      }
      ip.exposure = 1.22 + this.launchKick * PHOTOSENSITIVITY.EXPOSURE_KICK_MAX;
      this.pipeline.chromaticAberration.aberrationAmount = this.aberration;
    }
    if (this.atmosphere) {
      this.atmosphere.update(scene.activeCamera, engine.getDeltaTime() / 1000);
    }

    engine.beginFrame();
    scene.render();
    engine.endFrame();
  }

  private async warnIfSoftwareRendering(): Promise<void> {
    const gl = (this.engine as unknown as { _gl: WebGLRenderingContext | null })._gl;
    if (!gl) return;
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    if (!debugInfo) return;
    const renderer = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? "").toLowerCase();
    if (renderer.includes("llvmpipe") || renderer.includes("swiftshader")) {
      console.warn("Software rendering detected:", renderer);
      this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, {
        status:
          "PERFORMANCE ALERT: your browser is rendering on the CPU. Turn on hardware acceleration in its settings for smooth play."
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 3000));
    }
  }

  private handleResize = () => {
    if (this.engine) this.engine.resize();
  };

  public dispose(): void {
    window.removeEventListener("resize", this.handleResize);
    this._tracker.clear();
    this.atmosphere?.dispose();
    this.glow?.dispose();
    this.ssao?.dispose();
    this.pipeline?.dispose();
    this.visualRegistry.clear();
    if (this.scene) {
      this.scene.dispose();
      this.scene = null;
    }
    if (this.engine) {
      this.engine.dispose();
      this.engine = null;
    }
    ProceduralTextureGenerator.clearCache();
  }
}
