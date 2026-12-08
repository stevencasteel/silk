import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { ArenaGeometry } from "../mesh/ArenaGeometry";
import { LIGHTING_RIG, POST_PROCESSING_PRESETS } from "../../core/engine/ArenaConfig";
import { POST_V2, WORLD_FOG } from "../../core/config/world";
import type { IFlashLimiter } from "../../contracts/IServices";
import type { VisualRegistry } from "./VisualRegistry";
import type { IEventBroker } from "../../contracts/ICore";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { ProceduralTextureGenerator } from "./ProceduralTextureGenerator";
import { createStudioEnvironment } from "../lighting/EnvironmentStudio";
import { AtmosphereLayer } from "./AtmosphereLayer";
import { HaloGrate } from "./HaloGrate";
import { getQualityTier } from "./QualityTier";
import { palLinear } from "../../core/engine/Palette";
import { readMeshMeta } from "../meshMeta";
import { WORLD_GRADE_STATE } from "../lighting/WorldGradePlugin";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import type { ServiceRegistry } from "../../core/engine/ServiceRegistry";
import type { Settings } from "../../core/config/settings";
import type { PostFxController } from "./PostFxController";
import type { ShaftRegistry } from "./ShaftRegistry";
import type { TextureLibrary } from "../textures/TextureLibrary";
import * as BABYLON from "@babylonjs/core";

/** Everything RenderSystem needs from the world-art installer (07 §4.10). */
export interface WorldArtBinding {
  runtime: RuntimeState;
  services: ServiceRegistry;
  textures: TextureLibrary;
  postFx: PostFxController;
  registry: ShaftRegistry;
  /** Kicked off at install time so authored files and fallbacks load during the earlier init phases. */
  texturePreload: Promise<void>;
  texturePreloadProgress: () => number;
}

/**
 * Owns the Babylon engine, scene, camera and the post stack (02 §10).
 *
 * Stack: SSAO (HIGH) → HDR scene with linear FOG → glow layer (exactly the
 * meshes with `metadata.glow`) → bloom (threshold 1.0: environment emissives
 * ≤ 0.9 never bloom) → ACES + ColorCurves grade → CA, grain, neutral VOID
 * vignette. Every runtime change to the grade goes through `services.postFx`
 * (PostFxController), which is photosensitivity-gated.
 *
 * Boot stages: TEXTURES (byte-accurate when a manifest exists) and SHADERS.
 * A lost WebGL context publishes BOOT_FAILED { code: 'CONTEXT_LOST' }.
 */
export class RenderSystem implements ISystem {
  readonly phase = SystemPhase.PostRender;
  readonly timeDomain = "real" as const;
  // After the world is spawned, so the arena and shader compile see every mesh.
  readonly initPhase = InitPhase.UI;

  private engine: BABYLON.Engine | null = null;
  private scene: BABYLON.Scene | null = null;
  private canvas: HTMLCanvasElement;
  private pipeline: BABYLON.DefaultRenderingPipeline | null = null;
  private ssao: BABYLON.SSAO2RenderingPipeline | null = null;
  private glow: BABYLON.GlowLayer | null = null;
  private arena: ArenaGeometry | null = null;
  private _tracker = new SubscriptionTracker();
  private world: WorldArtBinding | null = null;
  private baseScaling = 1;
  private readonly readyCallbacks: ((scene: BABYLON.Scene, camera: BABYLON.Camera) => void)[] = [];

  public atmosphere: AtmosphereLayer | null = null;
  public halo: HaloGrate | null = null;

  /** Kept for the composition root (INT: the limiter is read from services now). */
  public setFlashLimiter(gate: () => IFlashLimiter): void {
    void gate;
  }

  constructor(
    canvas: HTMLCanvasElement,
    private visualRegistry: VisualRegistry,
    private broker: IEventBroker
  ) {
    this.canvas = canvas;
    const tier = getQualityTier();
    if (!BABYLON.Engine.isSupported()) {
      // bootstrap.ts surfaces the message; the Engine maps "WebGL" to WEBGL_UNAVAILABLE.
      throw new Error("WebGL unavailable: this browser or device cannot run WebGL 2/1.");
    }
    this.engine = new BABYLON.Engine(
      this.canvas,
      tier.msaaSamples > 1,
      {
        preserveDrawingBuffer: false,
        stencil: true,
        powerPreference: "high-performance",
        antialias: tier.msaaSamples > 1,
      },
      true
    );
    this.baseScaling = tier.hardwareScaling;
    this.engine.setHardwareScalingLevel(this.baseScaling);
    this.engine.onContextLostObservable.add(() => {
      this.broker.publish(GameEvent.BOOT_FAILED, { code: "CONTEXT_LOST", detail: "The WebGL context was lost." });
    });

    this.scene = new BABYLON.Scene(this.engine);
    const clear = palLinear("VOID", { r: 0, g: 0, b: 0 });
    this.scene.clearColor = new BABYLON.Color4(clear.r, clear.g, clear.b, 1);
    this.scene.ambientColor = BABYLON.Color3.Black();
    this.scene.fogMode = BABYLON.Scene.FOGMODE_LINEAR;
    this.scene.fogStart = WORLD_FOG.START;
    this.scene.fogEnd = WORLD_FOG.END;
    palLinear(WORLD_FOG.TOKEN, this.scene.fogColor);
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

  /** Called by installWorldArt (07 §4.10) before init. */
  public attachWorld(binding: WorldArtBinding): void {
    this.world = binding;
  }

  /** Runs `cb` once the camera and post stack exist (debug views). */
  public onReady(cb: (scene: BABYLON.Scene, camera: BABYLON.Camera) => void): void {
    this.readyCallbacks.push(cb);
  }

  public getScene(): BABYLON.Scene | null {
    return this.scene;
  }

  public getEngine(): BABYLON.Engine | null {
    return this.engine;
  }

  public getPipeline(): BABYLON.DefaultRenderingPipeline | null {
    return this.pipeline;
  }

  public async init(): Promise<void> {
    const scene = this.scene!;
    const tier = getQualityTier();
    const preset = POST_PROCESSING_PRESETS;
    const world = this.world;

    await this.warnIfSoftwareRendering();

    // ---- TEXTURES stage (04 §5.3): authored files or seeded fallbacks -------
    if (world) {
      let done = false;
      void world.texturePreload.then(() => {
        done = true;
      });
      while (!done) {
        this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, { stage: "TEXTURES", stageProgress: world.texturePreloadProgress() });
        await Promise.race([world.texturePreload, new Promise<void>((r) => setTimeout(r, 100))]);
      }
      this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, { stage: "TEXTURES", stageProgress: 1 });
    }

    const camera = new BABYLON.FreeCamera(
      "renderCamera",
      new BABYLON.Vector3(preset.CAMERA.DEFAULT_POS.x, preset.CAMERA.DEFAULT_POS.y, preset.CAMERA.DEFAULT_POS.z),
      scene
    );
    camera.setTarget(new BABYLON.Vector3(preset.CAMERA.DEFAULT_TARGET.x, preset.CAMERA.DEFAULT_TARGET.y, preset.CAMERA.DEFAULT_TARGET.z));
    camera.fovMode = BABYLON.Camera.FOVMODE_HORIZONTAL_FIXED;
    // Tight near/far planes give the depth buffer (and SSAO) real precision.
    camera.minZ = 4;
    camera.maxZ = 160;
    scene.activeCamera = camera;

    const env = await createStudioEnvironment(scene, tier.name === "high" ? 256 : 128);
    if (env) scene.environmentTexture = env;

    const pipeline = new BABYLON.DefaultRenderingPipeline("defaultPipeline", true, scene, [camera]);
    pipeline.samples = tier.msaaSamples;
    pipeline.fxaaEnabled = tier.msaaSamples <= 1;
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = POST_V2.BLOOM.threshold;
    pipeline.bloomWeight = POST_V2.BLOOM.weight;
    pipeline.bloomKernel = POST_V2.BLOOM.kernel;
    pipeline.bloomScale = POST_V2.BLOOM.scale;
    pipeline.imageProcessingEnabled = true;
    pipeline.chromaticAberrationEnabled = true;
    pipeline.chromaticAberration.aberrationAmount = 0;
    pipeline.chromaticAberration.radialIntensity = 1.2;
    // Grain: animated on HIGH, off on LOW, static under reduced motion (02 §10, §4.8).
    pipeline.grainEnabled = tier.name === "high" && POST_V2.GRAIN.animatedOnHigh;
    pipeline.grain.intensity = POST_V2.GRAIN.amount;
    pipeline.grain.animated = true;
    pipeline.sharpenEnabled = tier.name === "high";
    pipeline.sharpen.edgeAmount = 0.12;
    pipeline.sharpen.colorAmount = 1.0;
    this.pipeline = pipeline;
    if (world) {
      world.postFx.attach(pipeline);
      world.postFx.applyBase();
    }

    if (tier.ssao && BABYLON.SSAO2RenderingPipeline.IsSupported) {
      const ssao = new BABYLON.SSAO2RenderingPipeline("ssao", scene, { ssaoRatio: 0.5, blurRatio: 1 }, [camera]);
      ssao.radius = 1.6;
      ssao.totalStrength = 1.0;
      ssao.base = 0.08;
      ssao.samples = 12;
      ssao.maxZ = 160;
      ssao.minZAspect = 0.4;
      ssao.expensiveBlur = true;
      this.ssao = ssao;
    }

    // Glow is opt-in per asset (02 pillar 5): exactly the meshes whose
    // factory set `metadata.glow`. Everything else renders black (occluder).
    const glow = new BABYLON.GlowLayer("emissiveGlow", scene, {
      mainTextureRatio: tier.glowRatio,
      blurKernelSize: tier.name === "high" ? POST_V2.GLOW_LAYER.blurKernel.HIGH : POST_V2.GLOW_LAYER.blurKernel.LOW,
    });
    glow.intensity = POST_V2.GLOW_LAYER.intensity;
    glow.customEmissiveColorSelector = (mesh, _subMesh, material, result) => {
      const g = readMeshMeta(mesh)?.glow;
      const emissive = (material as BABYLON.Material & { emissiveColor?: BABYLON.Color3 }).emissiveColor;
      if (g && emissive) {
        result.set(emissive.r * g.intensity, emissive.g * g.intensity, emissive.b * g.intensity, 1);
      } else {
        result.set(0, 0, 0, 0);
      }
    };
    this.glow = glow;

    if (world) {
      this.arena = new ArenaGeometry(scene, world.textures, world.registry, tier);
      await this.arena.generateElevatorShaft();
    }
    this.halo = new HaloGrate(scene);
    this.atmosphere = new AtmosphereLayer(scene, tier);
    // Additive sprites are self-lit: keep them out of the glow pass entirely.
    for (const m of this.atmosphere.meshes) glow.addExcludedMesh(m);
    for (const m of this.halo.meshes) glow.addExcludedMesh(m);
    if (world) for (const m of world.registry.additive) glow.addExcludedMesh(m as BABYLON.Mesh);

    this.subscribe();
    window.addEventListener("resize", this.handleResize);
    this.handleResize();
    for (const cb of this.readyCallbacks) cb(scene, camera);
  }

  /**
   * Compiles every material against the final light rig and environment and
   * pushes a few frames through the GPU, so the first seconds of play never
   * stall on a shader compile (SHADERS stage).
   */
  public async warmUp(): Promise<void> {
    const scene = this.scene;
    const engine = this.engine;
    if (!scene || !engine) return;

    const compiles: Promise<void>[] = [];
    let done = 0;
    const meshes = scene.meshes.filter((m) => m.material && typeof m.material.forceCompilationAsync === "function");
    const total = Math.max(1, meshes.length);
    for (const mesh of meshes) {
      compiles.push(
        Promise.race([
          mesh.material!.forceCompilationAsync(mesh).catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 4000)),
        ]).then(() => {
          done++;
          if (done % 8 === 0) this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, { stage: "SHADERS", stageProgress: (done / total) * 0.9 });
        })
      );
    }
    await Promise.all(compiles);

    await Promise.race([scene.whenReadyAsync(), new Promise<void>((resolve) => setTimeout(resolve, 15000))]).catch((err) =>
      console.warn("RenderSystem: ready check failed:", err)
    );

    for (let i = 0; i < 3; i++) {
      engine.beginFrame();
      scene.render();
      engine.endFrame();
    }
    this.broker.publish(GameEvent.GAME_BOOT_PROGRESS, { stage: "SHADERS", stageProgress: 1 });
  }

  private applySettings(s: Readonly<Partial<Settings>>): void {
    const engine = this.engine;
    if (!engine) return;
    const scale = s.renderScale === undefined || s.renderScale === "AUTO" ? 1 : s.renderScale;
    engine.setHardwareScalingLevel(this.baseScaling / Math.max(0.25, scale));
    if (this.pipeline) this.pipeline.grain.animated = !(s.reducedMotionEffective ?? false);
  }

  private subscribe(): void {
    const world = this.world;
    this._tracker.add(
      this.broker.subscribe(GameEvent.SETTINGS_CHANGED, ({ settings }) => this.applySettings(settings))
    );
    if (world) this.applySettings(world.runtime.settings);
    this._tracker.add(this.broker.subscribe(GameEvent.GAME_RESET, () => world?.postFx.reset()));
    if (!world || world.services.isProvided("shake")) return;

    // Legacy feedback (until WP4's FeedbackDirector owns these). 02 §10/§12:
    // never full-screen red, no CA for player damage, zero-damage hits show nothing.
    const fx = world.postFx;
    this._tracker.add(
      this.broker.subscribe(GameEvent.PLAYER_DAMAGED, (p) => {
        if (!p || p.amount <= 0 || p.blocked) return;
        fx.pulseVignette(POST_V2.VIGNETTE.DAMAGE_PULSE.add, POST_V2.VIGNETTE.DAMAGE_PULSE.dur);
        fx.desaturate(POST_V2.DESAT.DAMAGE.amount, POST_V2.DESAT.DAMAGE.dur);
      })
    );
    this._tracker.add(
      this.broker.subscribe(GameEvent.PLAYER_WEBBED, () => fx.desaturate(POST_V2.DESAT.WEBBED.amount, POST_V2.DESAT.WEBBED.dur))
    );
    this._tracker.add(this.broker.subscribe(GameEvent.WEAVER_DAMAGED, () => fx.chromatic(POST_V2.CA.BOSS_HIT, 0.3)));
    this._tracker.add(this.broker.subscribe(GameEvent.WEAVER_DIED, () => fx.chromatic(POST_V2.CA.BOSS_DEATH, 0.6)));
    this._tracker.add(
      this.broker.subscribe(GameEvent.PLAYER_HEALTH_CHANGED, ({ hp }) => fx.setLowHp(hp === 1))
    );
  }

  public update(dt: number): void {
    const world = this.world;
    if (!world) return;
    world.postFx.setStrikeVignette(world.runtime.attackReadout.power === "STRIKE");
    world.postFx.update(dt);
  }

  public render(): void {
    const scene = this.scene;
    const engine = this.engine;
    if (!scene || !engine || !scene.activeCamera) return;
    const world = this.world;
    const realDt = Math.min(0.1, engine.getDeltaTime() / 1000);
    const clock = world?.runtime.clock;
    // Babylon-native time follows the sim (05 §4.3): animations freeze with the impact frame.
    const simScale = clock ? (clock.frozen ? 0 : clock.simScale) : 1;
    scene.animationTimeScale = simScale;
    const rm = world?.runtime.settings.reducedMotionEffective ?? false;
    WORLD_GRADE_STATE.viewH = engine.getRenderHeight();
    WORLD_GRADE_STATE.envScale = world?.registry.envScale ?? 1;

    const camY = scene.activeCamera.position.y;
    this.halo?.update(realDt, camY, !rm, simScale);
    this.atmosphere?.update(scene.activeCamera, realDt, simScale, rm);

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
          "PERFORMANCE ALERT: your browser is rendering on the CPU. Turn on hardware acceleration in its settings for smooth play.",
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
    this.halo?.dispose();
    this.arena?.dispose();
    this.world?.registry.clear();
    this.world?.textures.dispose();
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
