import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import type { ISystem } from "../../contracts/ISystem";
import type { IFxLight } from "../../contracts/IServices";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import type { SystemContext } from "../../core/engine/SystemContext";
import { POST_PROCESSING_PRESETS } from "../../core/engine/ArenaConfig";
import { FLASH_LIMITER, PHOTOSENSITIVITY } from "../../core/config/time";
import { ENV_STUDIO, LIGHTING_RIG_V2 } from "../../core/config/world";
import { POWER_VISUALS } from "../../core/config/power";
import { palLinear, paletteVersion, type PaletteToken } from "../../core/engine/Palette";
import { WeaverVisualState } from "../../contracts/Readouts";
import type { TetherComponent } from "../../core/ecs/components/PhysicsComponents";
import type { WeaverAIComponent } from "../../core/ecs/components/weaver/WeaverComponents";
import { getQualityTier } from "../scene/QualityTier";
import type { VisualRegistry } from "../scene/VisualRegistry";
import * as BABYLON from "@babylonjs/core";

/**
 * The 8-light rig of 02 §8. Nothing else may create lights: a light past
 * the budget silently lights nothing, and adding one at runtime forces every
 * material to recompile. RenderSystem raises maxSimultaneousLights to
 * LIGHTING_RIG.MAX_LIGHTS on every material.
 *
 *   KEY            directional MERCURY 1.8, the only shadow caster, cold from the shaft mouth
 *   RIM            directional MERCURY 1.6 from behind (the boss no longer borrows the player's hue)
 *   AMBIENT        hemispheric: FAR_WALL sky, SODIUM bounce from below
 *   TETHER_LIGHT   point at the tether midpoint, colour/intensity from attackReadout.power (HIGH only)
 *   WEAVER_LIGHT   point under the cephalothorax, by WeaverVisualState
 *   WEAVER_RIM     spot behind-above the boss, MERCURY, Weaver meshes only: carries the silhouette
 *   PLAYER_CANDLE  point at the cocoon, fixed CANDLE (never stage-tinted, D4); +6 while clinging
 *   FX_FLASH       pooled point for `services.fxLight` (range ≤ 10, counted above 12)
 *
 * Real-time domain (05 §4.3). Zero allocation per frame.
 */
export class LightingSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;
  // Bootstrap: the shadow generator must exist before entities spawn.
  readonly initPhase = InitPhase.Bootstrap;

  private _tracker = new SubscriptionTracker();
  private lights: BABYLON.Light[] = [];

  private key: BABYLON.DirectionalLight | null = null;
  private rim: BABYLON.DirectionalLight | null = null;
  private ambient: BABYLON.HemisphericLight | null = null;
  private tetherLight: BABYLON.PointLight | null = null;
  private weaverLight: BABYLON.PointLight | null = null;
  private rimSpot: BABYLON.SpotLight | null = null;
  private candle: BABYLON.PointLight | null = null;
  private fxLight: BABYLON.PointLight | null = null;
  private shadowGen: BABYLON.ShadowGenerator | null = null;
  private readonly highTier = getQualityTier().name === "high";

  private readonly tmp = { r: 0, g: 0, b: 0 };
  private readonly tetherColor = new BABYLON.Color3(1, 1, 1);
  private tetherIntensity = 0;
  private readonly weaverColor = new BABYLON.Color3(1, 1, 1);
  private readonly weaverTarget = new BABYLON.Color3(1, 1, 1);
  private weaverIntensity = 0;
  private windupT = 0;
  private dyingT = 0;
  private lastVisual: WeaverVisualState = WeaverVisualState.IDLE;
  private readoutLive = false;

  private rimThrust = 0;
  private rimPhaseScale = 1;
  private rimNode: BABYLON.TransformNode | null = null;

  private candleStick = 0;
  private legacyWallStick = false;

  private fxIntensity = 0;
  private fxRate = 0;
  private readonly fxColor = new BABYLON.Color3(1, 1, 1);

  private paletteSeen = -1;
  /** Event-driven flashes before WP4's FeedbackDirector lands (INT: remove with the legacy events). */
  private legacyFlashes = false;

  /** `services.fxLight` (02 §8 FX_FLASH; 05 FD3 flash rules). */
  public readonly fxService: IFxLight = {
    flash: (token, intensity, range, dur, x, y) => this.flash(token, intensity, range, dur, x, y),
  };

  constructor(private context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    const rig = LIGHTING_RIG_V2;
    const tier = getQualityTier();
    this.legacyFlashes = !this.context.services.isProvided("shake");

    const kd = rig.KEY.dir;
    this.key = new BABYLON.DirectionalLight("keyLight", new BABYLON.Vector3(kd[0], kd[1], kd[2]).normalize(), scene);
    this.key.intensity = rig.KEY.intensity;
    this.key.shadowMinZ = 1;
    this.key.shadowMaxZ = 140;
    this.key.autoUpdateExtends = false;
    this.key.autoCalcShadowZBounds = false;
    // Light-space box over the visible slice of the play plane only.
    this.key.orthoLeft = -26;
    this.key.orthoRight = 26;
    this.key.orthoTop = 34;
    this.key.orthoBottom = -34;

    const rd = rig.RIM.dir;
    this.rim = new BABYLON.DirectionalLight("rimLight", new BABYLON.Vector3(rd[0], rd[1], rd[2]).normalize(), scene);
    this.rim.intensity = rig.RIM.intensity;

    this.ambient = new BABYLON.HemisphericLight("ambientLight", new BABYLON.Vector3(0, 1, -0.2), scene);
    this.ambient.intensity = rig.AMBIENT.intensity;
    this.ambient.specular = BABYLON.Color3.Black();

    this.tetherLight = new BABYLON.PointLight("tetherLight", new BABYLON.Vector3(0, 10, -1.5), scene);
    this.tetherLight.range = rig.TETHER_LIGHT.range;
    this.tetherLight.intensity = 0;
    this.tetherLight.diffuse = this.tetherColor;
    this.tetherLight.specular = this.tetherColor;

    this.weaverLight = new BABYLON.PointLight("weaverLight", new BABYLON.Vector3(0, 30, -4), scene);
    this.weaverLight.range = rig.WEAVER_LIGHT.range;
    this.weaverLight.intensity = 0;
    this.weaverLight.diffuse = this.weaverColor;
    this.weaverLight.specular = this.weaverColor;

    this.rimSpot = new BABYLON.SpotLight(
      "weaverRimSpot",
      new BABYLON.Vector3(0, 40, 8),
      new BABYLON.Vector3(0, -10, -8).normalize(),
      Math.PI * 0.42,
      2,
      scene
    );
    this.rimSpot.range = rig.WEAVER_RIM_SPOT.range;
    this.rimSpot.intensity = rig.WEAVER_RIM_SPOT.intensity;

    this.candle = new BABYLON.PointLight("playerCandle", new BABYLON.Vector3(0, 0, -0.6), scene);
    this.candle.range = rig.PLAYER_CANDLE.range;
    this.candle.intensity = rig.PLAYER_CANDLE.intensity;

    this.fxLight = new BABYLON.PointLight("fxFlashLight", new BABYLON.Vector3(0, 0, -3), scene);
    this.fxLight.intensity = 0;
    this.fxLight.range = rig.FX_FLASH.maxRange;
    this.fxLight.diffuse = this.fxColor;
    this.fxLight.specular = this.fxColor;

    this.lights = [
      this.key,
      this.rim,
      this.ambient,
      this.tetherLight,
      this.weaverLight,
      this.rimSpot,
      this.candle,
      this.fxLight,
    ];
    // Inverse-square falloff with a smooth cutoff at `range`: local lights pool.
    for (const l of [this.tetherLight, this.weaverLight, this.rimSpot, this.candle, this.fxLight]) {
      l.falloffType = BABYLON.Light.FALLOFF_GLTF;
    }
    this.applyPaletteColors();
    scene.environmentIntensity = ENV_STUDIO.INTENSITY;

    if (tier.shadows) {
      const gen = new BABYLON.ShadowGenerator(tier.shadowMapSize, this.key);
      gen.bias = 0.0012;
      gen.normalBias = 0.018;
      gen.darkness = POST_PROCESSING_PRESETS.RENDERER.SHADOW_DARKNESS;
      gen.transparencyShadow = true;
      if (tier.softShadows) {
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

  /** Restricts the rim spot to the Weaver before shaders are compiled. */
  public warmUp(): void {
    this.syncRimTargets();
  }

  /** Static rig colours from the palette (re-run when Signal Assist swaps tokens). */
  private applyPaletteColors(): void {
    const rig = LIGHTING_RIG_V2;
    this.paletteSeen = paletteVersion();
    if (!this.key || !this.rim || !this.ambient || !this.rimSpot || !this.candle) return;
    palLinear(rig.KEY.token, this.key.diffuse);
    this.key.specular.copyFrom(this.key.diffuse);
    palLinear(rig.RIM.token, this.rim.diffuse);
    this.rim.specular.copyFrom(this.rim.diffuse);
    const sky = palLinear(rig.AMBIENT.sky, this.ambient.diffuse);
    sky.scaleInPlace(rig.AMBIENT.skyMult);
    const ground = palLinear(rig.AMBIENT.ground, this.ambient.groundColor);
    ground.scaleInPlace(rig.AMBIENT.groundMult);
    palLinear(rig.WEAVER_RIM_SPOT.token, this.rimSpot.diffuse);
    this.rimSpot.specular.copyFrom(this.rimSpot.diffuse);
    palLinear(rig.PLAYER_CANDLE.token, this.candle.diffuse);
    this.candle.specular.copyFrom(this.candle.diffuse);
  }

  private subscribe(): void {
    const broker = this.context.broker;
    this._tracker.add(
      broker.subscribe(GameEvent.WEAVER_VISUAL_STATE_CHANGED, () => {
        this.readoutLive = true;
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.PLAYER_STATE_CHANGE, (p) => {
        this.legacyWallStick = p.state === "WALL_STICKING";
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.GAME_RESET, () => {
        this.fxIntensity = 0;
        this.rimThrust = 0;
        this.rimPhaseScale = 1;
        this.dyingT = 0;
        this.legacyWallStick = false;
      })
    );
    if (!this.legacyFlashes) return;
    // Legacy flashes (no FeedbackDirector yet). Routed through the same
    // photosensitivity gate as `services.fxLight`.
    this._tracker.add(
      broker.subscribe(GameEvent.WEAVER_DAMAGED, (payload) => {
        if (!payload || payload.amount < 25) return;
        const node = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
        if (node) this.flash("PEARL_RIM", 24, 10, 0.15, node.position.x, node.position.y);
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.PLAYER_DAMAGED, (payload) => {
        if (!payload || payload.amount <= 0 || payload.blocked) return;
        const node = this.context.visualQuery.getTransformNode(this.context.refs.player);
        if (node) this.flash("DANGER", 16, 8, 0.2, node.position.x, node.position.y);
      })
    );
    this._tracker.add(
      broker.subscribe(GameEvent.WEAVER_SHOOT, (p) => {
        if (p.isRelease) this.flash("CAUTION", 8, 8, 0.12, p.x, p.y);
      })
    );
  }

  /** `services.fxLight.flash`: a brighter flash wins over a fading one. */
  private flash(token: PaletteToken, intensity: number, range: number, dur: number, x: number, y: number): void {
    const light = this.fxLight;
    if (!light || intensity < this.fxIntensity * 0.6) return;
    let i = Math.min(intensity, LIGHTING_RIG_V2.FX_FLASH.maxIntensity);
    if (i > PHOTOSENSITIVITY.COUNTED_FX_INTENSITY) {
      const grant = this.context.services.flash.request("FX_LIGHT", 0.1, i);
      if (grant === "DENIED") return;
      if (grant === "DOWNGRADED") i = Math.min(i, FLASH_LIMITER.DOWNGRADE_FX_INTENSITY);
    }
    light.range = Math.min(range, PHOTOSENSITIVITY.FX_LIGHT_MAX_RANGE);
    light.position.set(x, y, -3);
    palLinear(token, this.fxColor);
    this.fxIntensity = i;
    this.fxRate = i / Math.max(0.03, dur);
  }

  public update(dt: number): void {
    if (this.fxIntensity > 0) this.fxIntensity = Math.max(0, this.fxIntensity - this.fxRate * dt);
    if (this.rimThrust > 0) this.rimThrust = Math.max(0, this.rimThrust - dt * 4);

    const sticking = this.context.runtime.attackReadout.wallDir !== 0 || this.legacyWallStick;
    const ramp = dt / LIGHTING_RIG_V2.PLAYER_CANDLE.wallStickRamp;
    this.candleStick = sticking ? Math.min(1, this.candleStick + ramp) : Math.max(0, this.candleStick - ramp);

    this.updateTether(dt);
    this.updateWeaver(dt);
  }

  private updateTether(dt: number): void {
    if (!this.highTier) {
      this.tetherIntensity = 0;
      return;
    }
    const row = POWER_VISUALS[this.context.runtime.attackReadout.power] ?? POWER_VISUALS.SWING;
    palLinear(row.coreToken, this.tmp);
    const k = Math.min(1, dt * 12);
    this.tetherColor.r += (this.tmp.r - this.tetherColor.r) * k;
    this.tetherColor.g += (this.tmp.g - this.tetherColor.g) * k;
    this.tetherColor.b += (this.tmp.b - this.tetherColor.b) * k;
    this.tetherIntensity += (row.tetherLight - this.tetherIntensity) * k;
  }

  /** The Weaver's visual state: WP2's readout when live, else today's AI state (legacy bridge). */
  private weaverVisual(): WeaverVisualState {
    const wr = this.context.runtime.weaverReadout;
    if (this.readoutLive || wr.maxHp > 0) return wr.visualState;
    const ai = this.context.stores.get<WeaverAIComponent>("weaverAI").get(this.context.refs.weaver);
    if (!ai) return WeaverVisualState.IDLE;
    switch (ai.state) {
      case "STRIKING":
        return ai.isThrusting ? WeaverVisualState.ACTIVE : WeaverVisualState.WINDUP;
      case "SHOCKWAVE":
        return WeaverVisualState.WINDUP;
      case "DEFEATED":
        return WeaverVisualState.DYING;
      default:
        return WeaverVisualState.IDLE;
    }
  }

  private updateWeaver(dt: number): void {
    const vs = this.weaverVisual();
    if (vs !== this.lastVisual) {
      if (vs === WeaverVisualState.WINDUP) this.windupT = 0;
      if (vs === WeaverVisualState.ACTIVE) this.rimThrust = 1;
      if (vs === WeaverVisualState.DYING) this.dyingT = 0;
      this.lastVisual = vs;
    }
    const by = LIGHTING_RIG_V2.WEAVER_LIGHT.intensityByState;
    let token: PaletteToken = "BROOD";
    let target: number = by.IDLE;
    switch (vs) {
      case WeaverVisualState.WINDUP:
        this.windupT = Math.min(1, this.windupT + dt / 0.6);
        token = "CAUTION";
        target = by.IDLE + (by.WINDUP - by.IDLE) * this.windupT;
        break;
      case WeaverVisualState.ACTIVE:
        token = "DANGER";
        target = by.ACTIVE;
        break;
      case WeaverVisualState.EXPOSED:
        target = 0;
        break;
      case WeaverVisualState.PHASE_SHIFT:
        target = by.WINDUP;
        break;
      case WeaverVisualState.DYING:
        this.dyingT = Math.min(1, this.dyingT + dt / 1.5);
        target = by.IDLE * (1 - this.dyingT);
        break;
      case WeaverVisualState.DEAD:
        target = by.DEAD;
        break;
      default:
        break;
    }
    palLinear(token, this.weaverTarget);
    const k = Math.min(1, dt * 10);
    BABYLON.Color3.LerpToRef(this.weaverColor, this.weaverTarget, k, this.weaverColor);
    this.weaverIntensity += (target - this.weaverIntensity) * k;
  }

  /** P3: the rim spot carries the inverted silhouette (02 §9, D22). */
  public setPhase(phase: 1 | 2 | 3): void {
    this.rimPhaseScale = phase === 3 ? LIGHTING_RIG_V2.WEAVER_RIM_SPOT.p3Mult : 1;
  }

  private syncRimTargets(): void {
    const spot = this.rimSpot;
    if (!spot) return;
    const node = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (!node || node === this.rimNode || node.isDisposed()) return;
    this.rimNode = node;
    const meshes = node.getChildMeshes(false);
    if (node instanceof BABYLON.AbstractMesh) meshes.push(node);
    spot.includedOnlyMeshes = meshes;
  }

  /** Positions follow interpolated nodes, so this runs at display rate. */
  public render(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene || !this.key) return;
    if (this.paletteSeen !== paletteVersion()) this.applyPaletteColors();
    const rig = LIGHTING_RIG_V2;

    const cam = scene.activeCamera;
    const camY = cam ? cam.position.y : POST_PROCESSING_PRESETS.CAMERA.DEFAULT_POS.y;
    // Keep the shadow frustum centred on what the camera sees.
    const d = this.key.direction;
    this.key.position.set(-d.x * 60, camY - d.y * 60, -d.z * 60);

    const weaverNode = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (weaverNode && this.weaverLight && this.rimSpot) {
      if (weaverNode !== this.rimNode) this.syncRimTargets();
      const p = weaverNode.position;
      this.weaverLight.position.set(p.x, p.y - 1.2, p.z - 4.5);
      this.weaverLight.intensity = this.weaverIntensity;
      const o = rig.WEAVER_RIM_SPOT.offset;
      this.rimSpot.position.set(p.x + o[0], p.y + o[1], p.z + o[2]);
      this.rimSpot.direction.set(-o[0], -o[1], -o[2]);
      const thrust = 1 + (rig.WEAVER_RIM_SPOT.thrustMult - 1) * this.rimThrust;
      this.rimSpot.intensity = rig.WEAVER_RIM_SPOT.intensity * thrust * this.rimPhaseScale;
    }

    const playerNode = this.context.visualQuery.getTransformNode(this.context.refs.player);
    if (playerNode && this.candle) {
      const p = playerNode.position;
      this.candle.position.set(p.x, p.y, p.z - 0.6);
      this.candle.intensity = rig.PLAYER_CANDLE.intensity + rig.PLAYER_CANDLE.wallStickAdd * this.candleStick;
      if (this.tetherLight) {
        const tether = this.context.stores.get<TetherComponent>("tether").get(this.context.refs.player);
        if (tether && tether.isAttached) {
          this.tetherLight.position.set((p.x + tether.anchorX) * 0.5, (p.y + tether.anchorY) * 0.5, -1.2);
          this.tetherLight.intensity = this.tetherIntensity;
        } else {
          this.tetherLight.intensity = 0;
        }
      }
    }

    if (this.fxLight) this.fxLight.intensity = this.fxIntensity;
  }

  public dispose(): void {
    this._tracker.clear();
    this.shadowGen?.dispose();
    this.shadowGen = null;
    for (const l of this.lights) l.dispose();
    this.lights = [];
    this.rimNode = null;
  }
}
