import { ColorCache, SubscriptionTracker } from "../../core/utils/EngineUtils";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import { SystemContext } from "../../core/engine/SystemContext";
import { POST_PROCESSING_PRESETS, LIGHTING_RIG, FLASH_LIMITER, PHOTOSENSITIVITY } from "../../core/engine/ArenaConfig";

/** Strain shimmer on the player light: 1.5 Hz, under PHOTOSENSITIVITY.PULSE_MAX_HZ (was 4.5 Hz). */
const STRAIN_PULSE_RAD_S = 2 * Math.PI * Math.min(1.5, PHOTOSENSITIVITY.PULSE_MAX_HZ);
import { getQualityTier } from "../scene/QualityTier";
import { VisualRegistry } from "../scene/VisualRegistry";
import * as BABYLON from "@babylonjs/core";

/**
 * The whole scene's direct lighting: a fixed budget of eight lights that
 * every material is allowed to see (RenderSystem raises maxSimultaneousLights
 * to LIGHTING_RIG.MAX_LIGHTS on every material). Nothing else may create
 * lights: a light past the budget silently lights nothing, and adding one at
 * runtime forces every material to recompile.
 *
 *   key      directional, casts the only shadows, follows the camera
 *   rim      directional from behind, cool edge light on silhouettes
 *   ambient  hemispheric fill, violet ground bounce
 *   uplight  spot from the shaft floor, gives the backdrop depth
 *   weaver   point riding the boss, tinted by its phase hue
 *   wkey     spot that keeps the boss's carapace modelled from the front
 *   player   point riding the cocoon, tinted by tether tension
 *   fx       point reused for muzzle flashes, impacts and deaths
 */
export class LightingSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  // Bootstrap: the shadow generator must exist before entities spawn.
  readonly initPhase = InitPhase.Bootstrap;

  private _tracker = new SubscriptionTracker();
  private lights: BABYLON.Light[] = [];

  private key: BABYLON.DirectionalLight | null = null;
  private rim: BABYLON.DirectionalLight | null = null;
  private ambient: BABYLON.HemisphericLight | null = null;
  private uplight: BABYLON.SpotLight | null = null;
  private weaverLight: BABYLON.PointLight | null = null;
  private weaverKey: BABYLON.SpotLight | null = null;
  private playerLight: BABYLON.PointLight | null = null;
  private fxLight: BABYLON.PointLight | null = null;
  private shadowGen: BABYLON.ShadowGenerator | null = null;

  private weaverTarget = new BABYLON.Color3(1, 1, 1);
  private weaverColor = new BABYLON.Color3(1, 1, 1);
  private playerTarget = new BABYLON.Color3(0.13, 0.77, 0.37);
  private tension = 0;

  private fxIntensity = 0;
  private fxDecay = 12;
  private fxColor = new BABYLON.Color3(1, 1, 1);

  private flashTimer = 0;
  private duck = 1.0;
  private time = 0;

  constructor(private context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    const rig = LIGHTING_RIG;
    const tier = getQualityTier();

    this.key = new BABYLON.DirectionalLight("keyLight", new BABYLON.Vector3(-0.38, -0.72, 0.58), scene);
    this.key.intensity = rig.KEY.INTENSITY;
    this.key.diffuse = rig.KEY.COLOR.clone();
    this.key.specular = rig.KEY.COLOR.clone();
    this.key.shadowMinZ = 1;
    this.key.shadowMaxZ = 140;
    this.key.autoUpdateExtends = false;
    this.key.autoCalcShadowZBounds = false;
    // Light-space box that covers the visible slice of the shaft, not all 140 units.
    this.key.orthoLeft = -26;
    this.key.orthoRight = 26;
    this.key.orthoTop = 34;
    this.key.orthoBottom = -34;

    this.rim = new BABYLON.DirectionalLight("rimLight", new BABYLON.Vector3(0.0, -0.32, -0.95), scene);
    // No x component: a sideways rim would graze the side walls and glare into the lens.
    this.rim.intensity = rig.RIM.INTENSITY;
    this.rim.diffuse = rig.RIM.COLOR.clone();
    this.rim.specular = rig.RIM.COLOR.clone();

    this.ambient = new BABYLON.HemisphericLight("ambientLight", new BABYLON.Vector3(0, 1, -0.35), scene);
    this.ambient.intensity = rig.AMBIENT.INTENSITY;
    this.ambient.diffuse = rig.AMBIENT.SKY.clone();
    this.ambient.groundColor = rig.AMBIENT.GROUND.clone();
    this.ambient.specular = BABYLON.Color3.Black();

    this.uplight = new BABYLON.SpotLight(
      "shaftUplight",
      new BABYLON.Vector3(0, -14, -6),
      new BABYLON.Vector3(0, 1, 0.45),
      Math.PI * 0.45,
      2.2,
      scene
    );
    this.uplight.intensity = rig.UPLIGHT.INTENSITY;
    this.uplight.range = 70;
    this.uplight.diffuse = rig.UPLIGHT.COLOR.clone();
    this.uplight.specular = rig.UPLIGHT.COLOR.scale(0.5);

    this.weaverLight = new BABYLON.PointLight("weaverEmotionLight", new BABYLON.Vector3(0, 30, -6), scene);
    this.weaverLight.intensity = rig.WEAVER.INTENSITY;
    this.weaverLight.range = rig.WEAVER.RANGE;
    this.weaverLight.diffuse = this.weaverColor;
    this.weaverLight.specular = this.weaverColor;

    this.weaverKey = new BABYLON.SpotLight(
      "weaverKeyLight",
      new BABYLON.Vector3(-6, 40, -16),
      new BABYLON.Vector3(0.3, -0.35, 1),
      Math.PI * 0.32,
      3,
      scene
    );
    this.weaverKey.intensity = rig.WEAVER_KEY.INTENSITY;
    this.weaverKey.range = rig.WEAVER_KEY.RANGE;
    this.weaverKey.diffuse = rig.WEAVER_KEY.COLOR.clone();
    this.weaverKey.specular = rig.WEAVER_KEY.COLOR.clone();

    this.playerLight = new BABYLON.PointLight("playerTensionLight", new BABYLON.Vector3(0, 10, -2), scene);
    this.playerLight.intensity = rig.PLAYER.BASE_INTENSITY;
    this.playerLight.range = rig.PLAYER.RANGE;
    this.playerLight.diffuse = this.playerTarget.clone();
    this.playerLight.specular = this.playerLight.diffuse;

    this.fxLight = new BABYLON.PointLight("fxFlashLight", new BABYLON.Vector3(0, 0, -3), scene);
    this.fxLight.intensity = 0;
    this.fxLight.range = 18;
    this.fxLight.diffuse = this.fxColor;
    this.fxLight.specular = this.fxColor;

    this.lights = [
      this.key,
      this.rim,
      this.ambient,
      this.uplight,
      this.weaverLight,
      this.weaverKey,
      this.playerLight,
      this.fxLight
    ];
    // Inverse-square falloff with a smooth cutoff at `range`: local lights
    // pool naturally instead of washing the whole shaft.
    for (const l of [this.weaverLight, this.weaverKey, this.playerLight, this.fxLight, this.uplight]) {
      l.falloffType = BABYLON.Light.FALLOFF_GLTF;
    }

    if (tier.shadows) {
      const gen = new BABYLON.ShadowGenerator(tier.shadowMapSize, this.key);
      gen.bias = 0.0012;
      gen.normalBias = 0.018;
      gen.darkness = POST_PROCESSING_PRESETS.RENDERER.SHADOW_DARKNESS;
      gen.transparencyShadow = true;
      if (tier.softShadows) {
        // Percentage-closer soft shadows: crisp at contact, softer with distance.
        gen.useContactHardeningShadow = true;
        gen.contactHardeningLightSizeUVRatio = 0.035;
        gen.filteringQuality = BABYLON.ShadowGenerator.QUALITY_MEDIUM;
      } else {
        gen.usePercentageCloserFiltering = true;
        gen.filteringQuality = BABYLON.ShadowGenerator.QUALITY_LOW;
      }
      this.shadowGen = gen;
      (this.context.visualRegistry as VisualRegistry).setShadowGenerator(gen);
    }

    this.subscribe();
  }

  private subscribe(): void {
    const broker = this.context.broker;
    this._tracker.add(
      broker.subscribe(GameEvent.WEAVER_STATE_CHANGE, (payload) => {
        this.weaverTarget.copyFrom(ColorCache.getColor(payload.hue));
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.TETHER_TENSION_CHANGE, ({ tension }) => {
        this.tension = tension;
        const c = LIGHTING_RIG.PLAYER;
        const col = tension >= 0.8 ? c.STAGE3 : tension >= 0.427 ? c.STAGE2 : c.STAGE1;
        this.playerTarget.copyFrom(col);
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.WEAVER_DAMAGED, (payload) => {
        if (payload && payload.amount >= 25) {
          this.duck = 0.25;
          this.flash(0, 0, 1.0, 0.95, 0.9, 30, 6, true);
        }
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.PLAYER_DAMAGED, (payload) => {
        if (payload && payload.amount > 0 && payload.source !== "TETHER_SNAP") {
          this.duck = 0.35;
          this.flashAtPlayer(1.0, 0.15, 0.2, 16, 8);
        }
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.WEAVER_SHOOT, (p) => {
        if (p.isRelease) this.flash(p.x, p.y, 0.85, 0.95, 1.0, 22, 26);
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.PROJECTILE_IMPACT, (p) => {
        this.flash(p.x, p.y, 0.9, 0.95, 1.0, p.hitPlayer ? 14 : 8, 18);
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.PLAYER_STATE_CHANGE, (p) => {
        if (p.state === "LAUNCHING" && (p.launchPower ?? 0) >= 0.555) {
          const col = this.playerTarget;
          this.flashAtPlayer(col.r, col.g, col.b, 10 + 14 * (p.launchPower ?? 0), 7);
        }
      })
    );
    this._tracker.add(broker.subscribe(GameEvent.WEAVER_DIED, () => this.triggerDeathFlash()));
    this._tracker.add(broker.subscribe(GameEvent.PLAYER_DIED, () => this.triggerDeathFlash()));
    this._tracker.add(
      broker.subscribe(GameEvent.GAME_RESET, () => {
        this.duck = 1;
        this.fxIntensity = 0;
        this.flashTimer = 0;
        this.tension = 0;
      })
    );
  }

  /** Reuses the single fx light; a brighter flash wins over a fading one. */
  private flash(
    x: number,
    y: number,
    r: number,
    g: number,
    b: number,
    intensity: number,
    decay: number,
    atWeaver = false
  ): void {
    if (!this.fxLight || intensity < this.fxIntensity * 0.6) return;
    // TD10: every fx-light flash goes through the limiter; refused ones use the non-flash level.
    const grant = this.context.services.flash.request("FX_LIGHT", 0.1, intensity);
    if (grant === "DENIED") return;
    if (grant === "DOWNGRADED") intensity = Math.min(intensity, FLASH_LIMITER.DOWNGRADE_FX_INTENSITY);
    if (atWeaver) {
      const node = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
      if (node) {
        x = node.position.x;
        y = node.position.y;
      }
    }
    this.fxLight.position.set(x, y, -3.5);
    this.fxColor.set(r, g, b);
    this.fxIntensity = intensity;
    this.fxDecay = decay;
  }

  private flashAtPlayer(r: number, g: number, b: number, intensity: number, decay: number): void {
    const node = this.context.visualQuery.getTransformNode(this.context.refs.player);
    if (node) this.flash(node.position.x, node.position.y, r, g, b, intensity, decay);
  }

  private triggerDeathFlash(): void {
    const grant = this.context.services.flash.request("FX_LIGHT", 0.25, LIGHTING_RIG.WEAVER.INTENSITY * 2.2);
    if (grant !== "GRANTED" && grant !== "MERGED") return;
    this.flashTimer = 0.6;
    this.weaverColor.set(3, 3, 3);
  }

  public update(dt: number): void {
    this.time += dt;
    if (this.duck < 1) this.duck = Math.min(1, this.duck + dt * 3.5);

    if (this.flashTimer > 0) this.flashTimer -= dt;
    const hueRate = this.flashTimer > 0 ? 5 : 4;
    BABYLON.Color3.LerpToRef(this.weaverColor, this.weaverTarget, Math.min(1, dt * hueRate), this.weaverColor);

    if (this.playerLight) {
      BABYLON.Color3.LerpToRef(
        this.playerLight.diffuse,
        this.playerTarget,
        Math.min(1, dt * 10),
        this.playerLight.diffuse
      );
    }

    if (this.fxIntensity > 0) {
      this.fxIntensity *= Math.exp(-this.fxDecay * dt);
      if (this.fxIntensity < 0.05) this.fxIntensity = 0;
    }
  }

  /** Positions follow interpolated nodes, so this runs at display rate. */
  public render(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene || !this.key) return;
    const rig = LIGHTING_RIG;
    const duck = this.duck;

    const cam = scene.activeCamera;
    const camY = cam ? cam.position.y : POST_PROCESSING_PRESETS.CAMERA.DEFAULT_POS.y;
    // Keep the shadow frustum centred on what the camera sees.
    this.key.position.set(-this.key.direction.x * 60, camY - this.key.direction.y * 60, -this.key.direction.z * 60);
    this.key.intensity = rig.KEY.INTENSITY * duck;
    this.rim!.intensity = rig.RIM.INTENSITY * (0.6 + 0.4 * duck);
    this.ambient!.intensity = rig.AMBIENT.INTENSITY * duck;
    this.uplight!.position.y = camY - 28;
    this.uplight!.intensity = rig.UPLIGHT.INTENSITY * (0.85 + 0.15 * Math.sin(this.time * 0.7)) * duck;
    scene.environmentIntensity = rig.ENVIRONMENT_INTENSITY * (0.55 + 0.45 * duck);

    const weaverNode = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (weaverNode && this.weaverLight) {
      this.weaverLight.position.set(weaverNode.position.x, weaverNode.position.y + 1.4, weaverNode.position.z - 5.5);
      this.weaverLight.intensity = rig.WEAVER.INTENSITY * (this.flashTimer > 0 ? 2.2 : 1);
      if (this.weaverKey) {
        const p = weaverNode.position;
        this.weaverKey.position.set(p.x - 5, p.y + 7, p.z - 14);
        this.weaverKey.direction.set(5, -7, 14);
        this.weaverKey.intensity = rig.WEAVER_KEY.INTENSITY * (0.5 + 0.5 * duck);
      }
    }

    const playerNode = this.context.visualQuery.getTransformNode(this.context.refs.player);
    if (playerNode && this.playerLight) {
      this.playerLight.position.set(playerNode.position.x, playerNode.position.y, playerNode.position.z - 1.6);
      const t = this.tension;
      const pulse =
        t >= 0.8 && !this.context.runtime.settings.reducedMotionEffective
          ? 0.25 * Math.sin(this.time * STRAIN_PULSE_RAD_S)
          : 0;
      this.playerLight.intensity =
        rig.PLAYER.BASE_INTENSITY + rig.PLAYER.TENSION_INTENSITY * t * t * (1 + pulse);
    }

    if (this.fxLight) this.fxLight.intensity = this.fxIntensity;
  }

  public dispose(): void {
    this._tracker.clear();
    this.shadowGen?.dispose();
    this.shadowGen = null;
    for (const l of this.lights) l.dispose();
    this.lights = [];
  }
}
