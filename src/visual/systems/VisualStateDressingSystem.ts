/**
 * Actor dressing: puts the readouts on the cocoon and the Weaver every tick.
 * Owner: WP7. Slot VISUAL_STATE_DRESSING (RenderSync, sim time: rims and
 * flashes hold through a hit-stop, 05 §4.3).
 *
 * Cocoon (02 §3.1, §7.1, §11.2):
 *   - stage rim from `POWER_VISUALS[attackReadout.power]` (rim token, PEARL_RIM
 *     mix, intensity), eased, never a whole-body recolour;
 *   - hurt rim DANGER from `rimFlash*` (WP4) or the legacy `hitFlashTimer`;
 *   - web-trap darkening, defeat greying to ASH (02 §11.5);
 *   - ARC strike trail on in LOOSE/STRIKE/HIT, stopped during hit-stop (05 §4.3).
 * Weaver (02 §3.2, §3.4, §7.3):
 *   - EXPOSED: albedo 40% toward CHITIN_EXPOSED, iridescence ×0.3, sigil 1.4,
 *     cracks ×1.3 (+1 Hz breathe, off under reduced motion);
 *   - crack network opening per phase over ART_PHASES.CRACK_OPEN_TIME;
 *   - eyes per state (BROOD → CAUTION ramp, DANGER step, shutter, blink, fade);
 *   - PEARL_RIM hit rim (replaces the emissive (4,4,4) whole-body white),
 *     MERCURY thrust rim ×1.8;
 *   - body springs, ≤ 2.5 Hz shockwave shudder, slow idle breathing.
 * Allocation-free: cached parts and scratch colours, no closures per frame.
 */
import * as BABYLON from "@babylonjs/core";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import {
  ActorCosmeticComponent,
  WeaverAIComponent,
  TransformComponent,
  TraversalStateComponent
} from "../../core/ecs/Components";
import { TelegraphKind, WeaverVisualState } from "../../contracts/Readouts";
import type { RimPlugin } from "../materials/RimPlugin";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { POWER_VISUALS } from "../../core/config/power";
import {
  ACTOR_MATERIALS,
  ACTOR_TEXTURE,
  ART_PHASES,
  COCOON_SHAPE,
  TETHER_BAND,
  WEAVER_BODY,
  WEAVER_EYES
} from "../../core/config/actors";
import { WEAVER_ENCOUNTER } from "../../core/config/encounter";
import { palLinear, type PaletteToken } from "../../core/engine/Palette";
import { cocoonPartsOf, type CocoonParts } from "../mesh/PlayerSilkVisualFactory";
import { weaverPartsOf, type WeaverParts } from "../mesh/WeaverVisualFactory";
import { WeaverEyesController } from "../weaver/WeaverEyes";
import { weaverVisual } from "../weaver/WeaverVisualStateSystem";
import { attackReadoutOf } from "../player/PowerReadout";
import { approach, clamp01, springStep, type SpringState } from "../player/Spring";
import { bindTintedAlbedo } from "../textures/bindTintedAlbedo";

const SILK = ACTOR_MATERIALS.PLAYER_SILK;
const CHITIN = ACTOR_MATERIALS.WEAVER_CHITIN;
const TAU = Math.PI * 2;
const DEFEAT_GREY_TIME = 1.0;

function lerpTokens(a: PaletteToken, ia: number, b: PaletteToken, ib: number, t: number, s0: BABYLON.Color3, s1: BABYLON.Color3, out: BABYLON.Color3): void {
  palLinear(a, s0).scaleInPlace(ia);
  palLinear(b, s1).scaleInPlace(ib);
  BABYLON.Color3.LerpToRef(s0, s1, t, out);
}

export class VisualStateDressingSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private readonly subs = new SubscriptionTracker();
  private readonly _s0 = new BABYLON.Color3();
  private readonly _s1 = new BABYLON.Color3();
  private readonly _c = new BABYLON.Color3();
  private readonly _quat = new BABYLON.Quaternion();

  // ---- cocoon state -----------------------------------------------------------
  private cocoon: CocoonParts | null = null;
  private cocoonNode: BABYLON.Node | null = null;
  private readonly rimNow = new BABYLON.Color3();
  private rimINow = SILK.rim.intensity;
  private readonly silkTint = new BABYLON.Color3();
  private playerFlash = 0;
  private playerFlashI = 0;
  private playerFlashToken: PaletteToken = "DANGER";
  private lastPlayerHitTimer = 0;
  private defeatGrey = 0;
  private defeated = false;
  private frozen = false;
  private texturesRequested = false;

  // ---- weaver state -----------------------------------------------------------
  private weaver: WeaverParts | null = null;
  private weaverNode: BABYLON.Node | null = null;
  private eyes: WeaverEyesController | null = null;
  private exposedMix = 0;
  private crackOpen = 0;
  private weaverFlash = 0;
  private weaverFlashI = 0;
  private lastWeaverHitTimer = 0;
  private blinkSeen = 0;
  private introSeen = 0;
  private convulseSeen = false;
  private clock = 0;
  private readonly roll: SpringState = { x: 0, v: 0 };
  private readonly wobble: SpringState = { x: 0, v: 0 };
  private readonly wsx: SpringState = { x: 1, v: 0 };
  private readonly wsy: SpringState = { x: 1, v: 0 };
  private readonly wsz: SpringState = { x: 1, v: 0 };
  private readonly baseY = { abd: 0, ceph: 0, head: 0 };

  constructor(private context: SystemContext) {}

  public init(): void {
    const b = this.context.broker;
    this.subs.add(
      b.subscribe(GameEvent.HITSTOP_STARTED, () => {
        this.frozen = true;
        this.cocoon?.trail.stop();
      })
    );
    this.subs.add(
      b.subscribe(GameEvent.HITSTOP_ENDED, () => {
        this.frozen = false;
        this.cocoon?.trail.start();
      })
    );
    this.subs.add(b.subscribe(GameEvent.PLAYER_DIED, () => (this.defeated = true)));
    this.subs.add(
      b.subscribe(GameEvent.GAME_RESET, () => {
        this.defeated = false;
        this.defeatGrey = 0;
        this.crackOpen = 0;
        this.exposedMix = 0;
        this.convulseSeen = false;
      })
    );
  }

  public dispose(): void {
    this.subs.clear();
  }

  public update(dt: number): void {
    this.clock += dt;
    this.dressCocoon(dt);
    this.dressWeaver(dt);
  }

  public render(): void {}

  // =============================================================================
  // Cocoon
  // =============================================================================

  private ensureCocoon(): CocoonParts | null {
    const node = this.context.visualQuery.getTransformNode(this.context.refs.player);
    if (node !== this.cocoonNode) {
      this.cocoonNode = node;
      this.cocoon = cocoonPartsOf(node);
      if (this.cocoon) {
        this.silkTint.copyFrom(this.cocoon.shellMat.albedoColor);
        palLinear(POWER_VISUALS.SWING.rimToken, this.rimNow);
        this.requestAuthoredTextures();
      }
    }
    return this.cocoon;
  }

  /** Authored T09 (silk weave) / T06 (chitin) when present; procedural stays otherwise. */
  private requestAuthoredTextures(): void {
    if (this.texturesRequested) return;
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    this.texturesRequested = true;
    const lib = this.context.services.textures;
    void lib.get("T09", scene).then((h) => {
      const c = this.cocoon;
      if (!h || !c || h.source !== "authored") return;
      bindTintedAlbedo(c.shellMat, h, SILK.albedo);
      this.silkTint.copyFrom(c.shellMat.albedoColor);
    });
    void lib.get("T06", scene).then((h) => {
      const w = this.weaver;
      if (!h || !w || h.source !== "authored") return;
      for (let i = 0; i < w.iridMats.length; i++) bindTintedAlbedo(w.iridMats[i], h, CHITIN.albedo);
    });
  }

  private applyCocoonRim(rim: RimPlugin, flashI: number): void {
    rim.baseColor.copyFrom(this.rimNow);
    rim.baseIntensity = this.rimINow;
    palLinear(this.playerFlashToken, rim.flashColor);
    rim.flashIntensity = flashI;
  }

  private dressCocoon(dt: number): void {
    const parts = this.ensureCocoon();
    const { stores, refs } = this.context;
    const cosmetic = stores.get<ActorCosmeticComponent>("cosmetic").get(refs.player);
    if (!parts || !cosmetic) return;
    const attack = attackReadoutOf(this.context.runtime);
    const row = POWER_VISUALS[attack.power];

    // ---- stage rim (eased toward the power row) --------------------------------
    palLinear(row.rimToken, this._s0);
    if (row.rimMix) {
      palLinear("PEARL_RIM", this._s1);
      BABYLON.Color3.LerpToRef(this._s0, this._s1, row.rimMix, this._s0);
    }
    const k = approach(TETHER_BAND.COLOUR_RATE, dt);
    BABYLON.Color3.LerpToRef(this.rimNow, this._s0, k, this.rimNow);
    this.rimINow += (row.rimI - this.rimINow) * k;

    // ---- hurt rim: WP4 rimFlash* first, else the legacy hit timer ---------------
    if ((cosmetic.rimFlashTimer ?? 0) > 0) {
      this.playerFlash = cosmetic.rimFlashTimer ?? 0;
      this.playerFlashI = cosmetic.rimFlashIntensity ?? SILK.hurt.intensity;
      this.playerFlashToken = cosmetic.rimFlashToken ?? SILK.hurt.token;
      cosmetic.rimFlashTimer = Math.max(0, (cosmetic.rimFlashTimer ?? 0) - dt);
    } else {
      const ht = cosmetic.hitFlashTimer ?? 0;
      if (ht > 0 && ht > this.lastPlayerHitTimer) {
        this.playerFlash = SILK.hurt.dur;
        this.playerFlashI = cosmetic.rimFlashIntensity ?? SILK.hurt.intensity;
        this.playerFlashToken = SILK.hurt.token;
      }
      cosmetic.hitFlashTimer = Math.max(0, ht - dt);
      this.lastPlayerHitTimer = cosmetic.hitFlashTimer;
      this.playerFlash = Math.max(0, this.playerFlash - dt);
    }
    const flashI = this.playerFlash > 0 ? this.playerFlashI : 0;

    this.applyCocoonRim(parts.shellRim, flashI);
    this.applyCocoonRim(parts.bandRim, flashI);

    // ---- albedo: web darkening, defeat ASH ---------------------------------------
    if (this.defeated) this.defeatGrey = Math.min(1, this.defeatGrey + dt / DEFEAT_GREY_TIME);
    const trav = stores.get<TraversalStateComponent>("traversal").get(refs.player);
    const web = trav && trav.isWebTrapped && trav.webFlashTimer !== undefined ? clamp01(trav.webFlashTimer / 0.35) : 0;
    this._c.copyFrom(this.silkTint);
    if (this.defeatGrey > 0) {
      palLinear("ASH", this._s1).scaleInPlace(1 / ACTOR_TEXTURE.PROC_NEUTRAL_LUMA);
      BABYLON.Color3.LerpToRef(this._c, this._s1, this.defeatGrey, this._c);
    }
    if (web > 0) {
      palLinear(COCOON_SHAPE.WEB_DARKEN_TOKEN, this._s1);
      BABYLON.Color3.LerpToRef(this._c, this._s1, web, this._c);
    }
    parts.shellMat.albedoColor.copyFrom(this._c);

    // ---- strike trail --------------------------------------------------------------
    const striking = attack.phase === "LOOSE" || attack.phase === "STRIKE" || attack.phase === "HIT";
    const target = striking ? COCOON_SHAPE.TRAIL.ALPHA : 0;
    if (!this.frozen) parts.trailMat.alpha += (target - parts.trailMat.alpha) * approach(COCOON_SHAPE.TRAIL.FADE_RATE, dt);
    parts.trail.isVisible = parts.trailMat.alpha > 0.01;
  }

  // =============================================================================
  // Weaver
  // =============================================================================

  private ensureWeaver(): WeaverParts | null {
    const node = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (node !== this.weaverNode) {
      this.weaverNode = node;
      this.weaver = weaverPartsOf(node);
      this.eyes = this.weaver ? new WeaverEyesController(this.weaver.eyes) : null;
      if (this.weaver) {
        this.baseY.abd = this.weaver.abdomen.position.y;
        this.baseY.ceph = this.weaver.cephalothorax.position.y;
        this.baseY.head = this.weaver.head.position.y;
        for (let i = 0; i < this.weaver.chitinFx.length; i++) palLinear("BROOD", this.weaver.chitinFx[i].brood);
        this.requestAuthoredTextures();
      }
    }
    return this.weaver;
  }

  private dressWeaver(dt: number): void {
    const { stores, refs } = this.context;
    const cosmetic = stores.get<ActorCosmeticComponent>("cosmetic").get(refs.weaver);
    const wTrans = stores.get<TransformComponent>("transform").get(refs.weaver);
    const ai = stores.get<WeaverAIComponent>("weaverAI").get(refs.weaver);
    const rm = this.context.runtime.settings.reducedMotionEffective;
    const v = weaverVisual;

    if (ai && ai.damageShearIntensity > 0) ai.damageShearIntensity = Math.max(0, ai.damageShearIntensity - dt * 1.75);

    // ---- body springs (transform) -------------------------------------------------
    if (cosmetic && wTrans) {
      wTrans.prevScaleX = wTrans.scaleX ?? 1;
      wTrans.prevScaleY = wTrans.scaleY ?? 1;
      wTrans.prevScaleZ = wTrans.scaleZ ?? 1;
      springStep(this.wsx, cosmetic.targetScaleX, dt, cosmetic.springStiffness, cosmetic.springDamping);
      springStep(this.wsy, cosmetic.targetScaleY, dt, cosmetic.springStiffness, cosmetic.springDamping);
      springStep(this.wsz, cosmetic.targetScaleZ, dt, cosmetic.springStiffness, cosmetic.springDamping);
      wTrans.scaleX = this.wsx.x;
      wTrans.scaleY = this.wsy.x;
      wTrans.scaleZ = this.wsz.x;
      springStep(this.roll, cosmetic.rotationAngle, dt, cosmetic.springStiffness * 0.6, cosmetic.springDamping);
      springStep(this.wobble, cosmetic.wobbleAngle ?? 0, dt, cosmetic.springStiffness * WEAVER_BODY.WOBBLE_K, cosmetic.springDamping);
      cosmetic.currentRoll = this.roll.x;
      cosmetic.rollVel = this.roll.v;
      cosmetic.currentWobble = this.wobble.x;
      cosmetic.wobbleVel = this.wobble.v;
      let shudder = 0;
      if (v.state === WeaverVisualState.WINDUP && v.kind === TelegraphKind.SHOCKWAVE && !rm) {
        shudder = Math.sin(this.clock * TAU * WEAVER_BODY.SHUDDER.hz) * WEAVER_BODY.SHUDDER.amp;
      }
      BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, this.roll.x + this.wobble.x + shudder, this._quat);
      wTrans.qx = this._quat.x;
      wTrans.qy = this._quat.y;
      wTrans.qz = this._quat.z;
      wTrans.qw = this._quat.w;
    }

    const parts = this.ensureWeaver();
    if (!parts || !cosmetic) return;

    // ---- slow idle breathing on the body parts (≤ 0.5 Hz) ----------------------------
    const sway = rm ? 0 : Math.sin(this.clock * TAU * WEAVER_BODY.SWAY_HZ) * WEAVER_BODY.SWAY_AMP;
    const bob = rm ? 0 : Math.sin(this.clock * TAU * WEAVER_BODY.BOB_HZ) * WEAVER_BODY.BOB_AMP;
    parts.abdomen.rotation.z = sway * 2.2;
    parts.abdomen.position.y = this.baseY.abd + bob * 1.4;
    parts.cephalothorax.position.y = this.baseY.ceph + bob * 0.6;
    parts.head.rotation.z = -sway * 1.4;
    parts.head.position.y = this.baseY.head + bob * 0.75;

    // ---- EXPOSED mix -----------------------------------------------------------------
    const exposed = v.state === WeaverVisualState.EXPOSED;
    const ramp = dt / Math.max(0.001, WEAVER_BODY.EXPOSED_RAMP);
    this.exposedMix = clamp01(this.exposedMix + (exposed ? ramp : -ramp));
    const mix = this.exposedMix;
    lerpTokens(CHITIN.albedo, 1, CHITIN.exposedDesat.token, 1, CHITIN.exposedDesat.mix * mix, this._s0, this._s1, this._c);
    this._c.scaleInPlace(1 / ACTOR_TEXTURE.PROC_NEUTRAL_LUMA);
    for (let i = 0; i < parts.chitinMats.length; i++) parts.chitinMats[i].albedoColor.copyFrom(this._c);
    const irid = CHITIN.iridescence.intensity * (1 - (1 - CHITIN.iridescence.exposedScale) * mix);
    for (let i = 0; i < parts.iridMats.length; i++) parts.iridMats[i].iridescence.intensity = irid;

    // ---- cracks (open per phase over CRACK_OPEN_TIME per level) ------------------------
    const step = dt / ART_PHASES.CRACK_OPEN_TIME;
    if (this.crackOpen < v.crackTarget) this.crackOpen = Math.min(v.crackTarget, this.crackOpen + step);
    else if (this.crackOpen > v.crackTarget) this.crackOpen = v.crackTarget;
    const level = Math.min(3, Math.ceil(this.crackOpen - 1e-4));
    let crackI = ART_PHASES.CRACK_EMISSIVE[level];
    if (exposed || mix > 0) {
      const breathe = rm ? 0 : Math.sin(this.clock * TAU * WEAVER_BODY.CRACK_BREATHE.hz) * WEAVER_BODY.CRACK_BREATHE.amp;
      crackI *= 1 + (WEAVER_BODY.EXPOSED_CRACK_MULT - 1 + breathe) * mix;
    }
    let sigilI = WEAVER_BODY.SIGIL.i + (WEAVER_BODY.SIGIL.exposedI - WEAVER_BODY.SIGIL.i) * mix;
    if (v.state === WeaverVisualState.PHASE_SHIFT) sigilI = Math.max(sigilI, WEAVER_BODY.SIGIL.phaseI);
    if (v.state === WeaverVisualState.DEAD) sigilI = 0;
    for (let i = 0; i < parts.chitinFx.length; i++) {
      const fx = parts.chitinFx[i];
      fx.open = this.crackOpen;
      fx.crackIntensity = crackI;
      fx.sigilIntensity = sigilI;
    }

    // ---- rims: PEARL_RIM hit flash (sim time), MERCURY thrust rim -------------------------
    if ((cosmetic.rimFlashTimer ?? 0) > 0) {
      this.weaverFlash = cosmetic.rimFlashTimer ?? 0;
      this.weaverFlashI = cosmetic.rimFlashIntensity ?? CHITIN.hitRim.intensity;
      cosmetic.rimFlashTimer = Math.max(0, (cosmetic.rimFlashTimer ?? 0) - dt);
    } else {
      const ht = cosmetic.hitFlashTimer ?? 0;
      if (ht > 0 && ht > this.lastWeaverHitTimer) {
        this.weaverFlash = WEAVER_BODY.HIT_RIM_TIME;
        this.weaverFlashI = cosmetic.rimFlashIntensity ?? CHITIN.hitRim.intensity;
      }
      cosmetic.hitFlashTimer = Math.max(0, ht - dt);
      this.lastWeaverHitTimer = cosmetic.hitFlashTimer;
      this.weaverFlash = Math.max(0, this.weaverFlash - dt);
    }
    const thrust = v.state === WeaverVisualState.ACTIVE && v.kind === TelegraphKind.LUNGE;
    const flashToken: PaletteToken = cosmetic.rimFlashToken ?? CHITIN.hitRim.token;
    for (let i = 0; i < parts.rims.length; i++) {
      const rim = parts.rims[i];
      rim.power = WEAVER_BODY.RIM_POWER;
      palLinear(WEAVER_BODY.THRUST_RIM.token, rim.baseColor);
      rim.baseIntensity = thrust ? WEAVER_BODY.THRUST_RIM.i : 0;
      palLinear(flashToken, rim.flashColor);
      rim.flashIntensity = this.weaverFlash > 0 ? this.weaverFlashI : 0;
    }

    // ---- eyes -------------------------------------------------------------------------
    this.dressEyes(dt, parts, rm);
  }

  private dressEyes(dt: number, parts: WeaverParts, rm: boolean): void {
    const v = weaverVisual;
    const eyes = this.eyes;
    if (!eyes) return;
    const E = WEAVER_EYES;
    if (v.blinkSerial !== this.blinkSeen) {
      this.blinkSeen = v.blinkSerial;
      eyes.blink();
    }
    if (v.introSerial !== this.introSeen) {
      this.introSeen = v.introSerial;
      if (v.introEyes === 1) eyes.closeAll();
      else if (v.introEyes === 2) eyes.stagger(true, E.OPEN_PAIR_STAGGER, true);
    }
    if (v.convulse && !this.convulseSeen) {
      this.convulseSeen = true;
      eyes.stagger(false, E.CONVULSE_STAGGER, false);
    } else if (!v.convulse) {
      this.convulseSeen = false;
      if (v.introEyes !== 1) eyes.setShut(v.state === WeaverVisualState.EXPOSED || v.state === WeaverVisualState.DEAD);
    }
    eyes.update(dt);

    const out = parts.eyeMat.emissiveColor;
    const idleI = v.crescendo ? WEAVER_ENCOUNTER.CRESCENDO.EYE_EMISSIVE : E.IDLE.i;
    switch (v.state) {
      case WeaverVisualState.WINDUP: {
        const t = clamp01(v.stateTime / Math.max(0.05, v.windupDur));
        lerpTokens(E.WINDUP_FROM.token, idleI, E.WINDUP_TO.token, E.WINDUP_TO.i, t, this._s0, this._s1, out);
        const left = v.windupDur - v.stateTime;
        if (left < E.WINDUP_TREMOLO.last) {
          const trem = rm ? E.WINDUP_TREMOLO.amp : Math.sin(v.stateTime * TAU * E.WINDUP_TREMOLO.hz) * E.WINDUP_TREMOLO.amp;
          out.scaleInPlace(1 + trem);
        }
        break;
      }
      case WeaverVisualState.ACTIVE:
        palLinear(E.ACTIVE.token, out).scaleInPlace(E.ACTIVE.i);
        break;
      case WeaverVisualState.EXPOSED:
        palLinear(E.IDLE.token, out).scaleInPlace(E.EXPOSED.i);
        break;
      case WeaverVisualState.PHASE_SHIFT:
        palLinear(E.PHASE_SHIFT.token, out).scaleInPlace(E.PHASE_SHIFT.i);
        break;
      case WeaverVisualState.DYING:
        palLinear(E.IDLE.token, out).scaleInPlace(idleI * Math.max(0, 1 - v.stateTime / E.DYING_FADE));
        break;
      case WeaverVisualState.DEAD:
        out.set(0, 0, 0);
        break;
      default:
        palLinear(E.IDLE.token, out).scaleInPlace(idleI);
        break;
    }
    out.scaleInPlace(0.15 + 0.85 * eyes.openness());
  }
}
