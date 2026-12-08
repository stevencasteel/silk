/**
 * Telegraph decals (02 §3.3, 03 §5). Owner: WP7. Slot TELEGRAPH_VFX
 * (RenderSync, sim time: decals freeze in a hit-stop).
 *
 * Driven by `TELEGRAPH_STARTED / UPDATED / REVEALED / RESOLVED` (WP2 boss,
 * WP3 spawn warnings). A pool of TELEGRAPH_VFX.POOL (24) unlit quads at
 * z = −0.5 in rendering group 2, on every quality tier:
 *   AIMED_SHOT / FAN_SHOT  charge ball on a VOID backing disc at the spinneret
 *                          (CAUTION hatch → THORNWEB barbs / GAUZE fuzz at 50%)
 *                          + 4-tick bracket reticle(s) closing 3.0 → 1.2 with
 *                          fire-order pips; thornweb snaps to a DANGER cross
 *   LUNGE                  dashed lane at the TRUE hit width (9.6), hatch fill,
 *                          chevrons crawling at 2 Hz until aim lock; solid DANGER live
 *   SHOCKWAVE              hatched ring at exactly the gameplay radius (6.8),
 *                          filling radially; live: DANGER ring 4.4 → 6.8
 *   WEB_RAIN / drop line   columns with down-chevrons (filled thorn / outline gauze)
 *   SPAWN_WARNING          edge chevrons, CAUTION filled (hazard) / PEARL outline (perch)
 *   EXPOSED (Weaver state) CYAN silk-star in a 4-tick bracket on the sigil,
 *                          0.5 rev/s, depleting arc
 * GATHER is drawn on the tether (TetherVisualizerSystem).
 * Reduced motion: nothing rotates, closes in or crawls; every fill stays.
 *
 * LEGACY BRIDGE (until WP2 publishes telegraphs): synthesises the same decals
 * from the old FSM / WEAVER_SHOOT charge events. Never publishes. INT deletes.
 */
import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { TelegraphKind, WeaverVisualState } from "../../contracts/Readouts";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { TransformComponent } from "../../core/ecs/Components";
import type { WeaverAIComponent } from "../../core/ecs/components/weaver/WeaverComponents";
import { GameEvent } from "../../core/events/GameEvents";
import { getWeaverAbdomenTip, SubscriptionTracker } from "../../core/utils/EngineUtils";
import { ARENA_CONFIG, WEAVER_AI_TUNING } from "../../core/engine/ArenaConfig";
import { TELEGRAPH_DRAW, TELEGRAPH_VFX, WEAVER_SHAPE } from "../../core/config/actors";
import { WEAVER_ATTACKS } from "../../core/config/weaverAttacks";
import { SIGNAL_EMISSIVE, palLinear } from "../../core/engine/Palette";
import { markGlow, markSignal, SignalRole } from "../meshMeta";
import { weaverVisual } from "../weaver/WeaverVisualStateSystem";
import { weaverPartsOf } from "../mesh/WeaverVisualFactory";
import { createTelegraphMaterial, TELEGRAPH_MODE, type TelegraphMaterial } from "./telegraphShaders";

const V = TELEGRAPH_VFX;
const D = TELEGRAPH_DRAW;
const SHOCK = WEAVER_ATTACKS.SHOCKWAVE;
const LUNGE = WEAVER_ATTACKS.LUNGE;
const DASH = WEAVER_AI_TUNING.DASH;
const BODY_R = ARENA_CONFIG.ENTITY.WEAVER_RADIUS;
const DEG = Math.PI / 180;

const enum Follow {
  NONE,
  WEAVER,
  SPINNERET
}

interface Slot {
  mesh: BABYLON.Mesh;
  tm: TelegraphMaterial;
  active: boolean;
  id: number;
  kind: TelegraphKind;
  mode: number;
  t: number;
  dur: number;
  lockAt: number;
  liveT: number;
  liveMax: number;
  fadeT: number;
  ox: number;
  oy: number;
  tx: number;
  ty: number;
  /** Fan offset (rad) from the aim direction for this reticle. */
  angle: number;
  variant: number;
  order: number;
  width: number;
  follow: Follow;
}

function variantId(v: string | undefined): number {
  return v === "THORNWEB" ? 1 : v === "GAUZE" ? 2 : 0;
}

export class TelegraphVfxSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private readonly slots: Slot[] = [];
  private exposed: Slot | null = null;
  private exposedDur = 1;
  private exposedLeft = 0;
  private readonly subs = new SubscriptionTracker();
  private clock = 0;
  private legacyId = -1;
  private legacyPrevState = "";
  private legacyShotId = 0;
  private legacyLungeId = 0;
  private legacyShockId = 0;
  private readonly _q = new BABYLON.Quaternion();

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    for (let i = 0; i < V.POOL; i++) this.slots.push(this.makeSlot(scene, `telegraph_${i}`));
    this.exposed = this.makeSlot(scene, "telegraph_exposed");
    this.exposed.mode = TELEGRAPH_MODE.EXPOSED;
    markSignal(this.exposed.mesh, SignalRole.EXPOSED);

    const b = this.context.broker;
    this.subs.add(b.subscribe(GameEvent.TELEGRAPH_STARTED, (e) => this.start(e.id, e.kind, e.originX, e.originY, e.targetX, e.targetY, e.duration, e.lockAt, e.variant, e.count, e.width)));
    this.subs.add(
      b.subscribe(GameEvent.TELEGRAPH_UPDATED, (e) => {
        for (let i = 0; i < this.slots.length; i++) {
          const s = this.slots[i];
          if (s.active && s.id === e.id && s.t < s.lockAt) {
            s.tx = e.targetX;
            s.ty = e.targetY;
          }
        }
      })
    );
    this.subs.add(b.subscribe(GameEvent.TELEGRAPH_REVEALED, (e) => this.reveal(e.id, variantId(e.variant))));
    this.subs.add(b.subscribe(GameEvent.TELEGRAPH_RESOLVED, (e) => this.resolve(e.id, e.outcome)));
    this.subs.add(
      b.subscribe(GameEvent.WEAVER_EXPOSED_STARTED, (e) => {
        this.exposedDur = Math.max(0.1, e.duration);
        this.exposedLeft = this.exposedDur;
      })
    );
    this.subs.add(b.subscribe(GameEvent.WEAVER_EXPOSED_ENDED, () => (this.exposedLeft = 0)));
    this.subs.add(
      b.subscribe(GameEvent.WEAVER_SHOOT, (e) => {
        if (weaverVisual.wp2Live) return;
        if (!e.isRelease) {
          this.legacyShotId = this.legacyId--;
          const p = this.playerPos();
          this.start(this.legacyShotId, TelegraphKind.AIMED_SHOT, e.x, e.y, p.x, p.y, D.LEGACY_SHOT_T, D.LEGACY_SHOT_T - WEAVER_ATTACKS.AIMED_SHOT.LOCK_BEFORE, undefined, 1, undefined);
        } else if (this.legacyShotId !== 0) {
          this.resolve(this.legacyShotId, "FIRED");
          this.legacyShotId = 0;
        }
      })
    );
    this.subs.add(b.subscribe(GameEvent.GAME_RESET, () => this.clearAll()));
    this.subs.add(b.subscribe(GameEvent.HAZARD_PURGED, () => this.clearAll()));
  }

  public dispose(): void {
    this.subs.clear();
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].mesh.dispose();
      this.slots[i].tm.mat.dispose();
    }
    this.exposed?.mesh.dispose();
    this.exposed?.tm.mat.dispose();
  }

  private makeSlot(scene: BABYLON.Scene, name: string): Slot {
    const mesh = BABYLON.MeshBuilder.CreatePlane(name, { size: 1 }, scene);
    mesh.isPickable = false;
    mesh.renderingGroupId = D.GROUP;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.setEnabled(false);
    markGlow(mesh, 0.5);
    markSignal(mesh, SignalRole.CAUTION);
    const tm = createTelegraphMaterial(name + "Mat", scene);
    mesh.material = tm.mat;
    palLinear("CAUTION_INK", tm.ink);
    palLinear("DANGER", tm.danger).scaleInPlace(D.DANGER_I);
    palLinear("DANGER_EDGE", tm.dangerEdge).scaleInPlace(SIGNAL_EMISSIVE.DANGER_EDGE);
    palLinear("VOID", tm.voidC);
    palLinear("SPOILED_SILK", tm.spoiled);
    palLinear("CLIMBER_SHELL", tm.soot);
    return {
      mesh, tm, active: false, id: 0, kind: TelegraphKind.AIMED_SHOT, mode: 0, t: 0, dur: 1, lockAt: 1, liveT: -1, liveMax: 0,
      fadeT: -1, ox: 0, oy: 0, tx: 0, ty: 0, angle: 0, variant: 0, order: 0, width: 0, follow: Follow.NONE
    };
  }

  private alloc(): Slot | null {
    for (let i = 0; i < this.slots.length; i++) if (!this.slots[i].active) return this.slots[i];
    // Pool exhausted: recycle the slot that is furthest into its fade.
    let best: Slot | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.fadeT >= 0 && (!best || s.fadeT > best.fadeT)) best = s;
    }
    return best;
  }

  private open(id: number, kind: TelegraphKind, mode: number, ox: number, oy: number, tx: number, ty: number, dur: number, lockAt: number): Slot | null {
    const s = this.alloc();
    if (!s) return null;
    s.active = true;
    s.id = id;
    s.kind = kind;
    s.mode = mode;
    s.t = 0;
    s.dur = Math.max(0.05, dur);
    s.lockAt = lockAt > 0 ? lockAt : s.dur;
    s.liveT = -1;
    s.liveMax = 0;
    s.fadeT = -1;
    s.ox = ox;
    s.oy = oy;
    s.tx = tx;
    s.ty = ty;
    s.angle = 0;
    s.variant = 0;
    s.order = 0;
    s.width = 0;
    s.follow = Follow.NONE;
    s.mesh.setEnabled(true);
    markSignal(s.mesh, SignalRole.CAUTION);
    return s;
  }

  private start(
    id: number, kind: TelegraphKind, ox: number, oy: number, tx: number, ty: number, dur: number, lockAt: number,
    variant: string | undefined, count: number | undefined, width: number | undefined
  ): void {
    const vid = variantId(variant);
    switch (kind) {
      case TelegraphKind.AIMED_SHOT:
      case TelegraphKind.FAN_SHOT: {
        const charge = this.open(id, kind, TELEGRAPH_MODE.CHARGE, ox, oy, tx, ty, dur, lockAt);
        if (charge) {
          charge.follow = Follow.SPINNERET;
          charge.variant = vid;
        }
        const n = kind === TelegraphKind.FAN_SHOT ? Math.max(1, count ?? 3) : 1;
        const angles = n >= 5 ? WEAVER_ATTACKS.FAN5.ANGLES : n >= 3 ? WEAVER_ATTACKS.FAN3.ANGLES : null;
        for (let k = 0; k < n; k++) {
          const r = this.open(id, kind, TELEGRAPH_MODE.RETICLE, ox, oy, tx, ty, dur, lockAt);
          if (!r) break;
          r.variant = vid;
          r.order = n > 1 ? k + 1 : 0;
          r.angle = angles ? angles[Math.min(k, angles.length - 1)] * DEG : 0;
        }
        break;
      }
      case TelegraphKind.LUNGE: {
        const s = this.open(id, kind, TELEGRAPH_MODE.LANE, ox, oy, tx, ty, dur, lockAt > 0 ? lockAt : dur - V.LUNGE.LOCK_BEFORE);
        if (s) {
          s.width = width ?? LUNGE.LANE_WIDTH;
          s.follow = Follow.WEAVER;
          s.liveMax = LUNGE.THRUST_MAX;
          markSignal(s.mesh, SignalRole.DANGER);
        }
        break;
      }
      case TelegraphKind.SHOCKWAVE: {
        const s = this.open(id, kind, TELEGRAPH_MODE.SHOCK, ox, oy, tx, ty, dur, dur);
        if (s) {
          s.follow = Follow.WEAVER;
          s.liveMax = V.SHOCKWAVE.BLAST_TIME + V.SHOCKWAVE.HOLD + V.SHOCKWAVE.FADE;
        }
        break;
      }
      case TelegraphKind.WEB_RAIN: {
        const s = this.open(id, kind, TELEGRAPH_MODE.COLUMN, ox, oy, tx, ty, dur, dur);
        if (s) {
          s.variant = vid;
          s.width = width ?? WEAVER_ATTACKS.WEB_RAIN.COL_WIDTH; // = shot diameter + WEB_RAIN_PAD (02 §3.3)
          s.liveMax = 0.1;
        }
        break;
      }
      case TelegraphKind.SPAWN_WARNING: {
        const s = this.open(id, kind, TELEGRAPH_MODE.SPAWN, ox, oy, tx, ty, dur > 0 ? dur : V.SPAWN_LEAD, dur);
        if (s) s.variant = vid;
        break;
      }
      default:
        break; // GATHER: drawn on the tether
    }
  }

  private reveal(id: number, vid: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s.active && s.id === id) {
        s.variant = vid;
        if (vid === 1) markSignal(s.mesh, SignalRole.DANGER);
      }
    }
  }

  private resolve(id: number, outcome: "FIRED" | "CANCELLED" | "HIT" | "LIVE"): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active || s.id !== id || s.fadeT >= 0) continue;
      if (outcome === "LIVE") {
        if (s.liveT < 0) s.liveT = 0;
        markSignal(s.mesh, SignalRole.DANGER);
      } else if (outcome === "FIRED" && s.mode === TELEGRAPH_MODE.RETICLE && s.variant === 1) {
        s.liveT = 0; // thornweb: DANGER tick-cross, then fade
        s.liveMax = D.LIVE_CROSS_TIME;
      } else if (outcome === "FIRED" && s.mode === TELEGRAPH_MODE.SHOCK && s.liveT < 0) {
        s.liveT = 0;
      } else if (s.liveT >= 0 && s.liveT < s.liveMax && outcome !== "CANCELLED") {
        // let a live visual finish its hold, it fades on its own
      } else {
        s.fadeT = 0;
      }
    }
  }

  private clearAll(): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
      this.slots[i].mesh.setEnabled(false);
    }
    this.exposedLeft = 0;
  }

  // ===================================================================================
  // update (sim)
  // ===================================================================================

  public update(dt: number): void {
    this.clock += dt;
    if (!weaverVisual.wp2Live) this.legacyBridge();
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      s.t += dt;
      if (s.liveT >= 0) {
        s.liveT += dt;
        if (s.liveMax > 0 && s.liveT >= s.liveMax && s.fadeT < 0) s.fadeT = 0;
      }
      if (s.fadeT >= 0) {
        s.fadeT += dt;
        if (s.fadeT >= D.FADE_OUT) {
          s.active = false;
          s.mesh.setEnabled(false);
        }
      } else if (s.liveT < 0 && s.t > s.dur + 2.0) {
        s.fadeT = 0; // orphaned telegraph (no RESOLVED): fade out safely
      }
    }
    // EXPOSED reticle follows the visual state; duration from WEAVER_EXPOSED_STARTED when present.
    const exposedNow = weaverVisual.state === WeaverVisualState.EXPOSED;
    if (exposedNow && this.exposedLeft <= 0) {
      this.exposedDur = this.context.runtime.weaverReadout.vulnDuration > 0 ? this.context.runtime.weaverReadout.vulnDuration : DASH.RECOVER_TIME;
      this.exposedLeft = this.exposedDur;
    }
    if (this.exposedLeft > 0) this.exposedLeft = exposedNow ? Math.max(0.0001, this.exposedLeft - dt) : 0;
  }

  /** Synthesises decals from the old FSM until WP2 publishes TELEGRAPH_* (see header). */
  private legacyBridge(): void {
    const ai = this.context.stores.get<WeaverAIComponent>("weaverAI").get(this.context.refs.weaver);
    if (!ai) return;
    const state = ai.state;
    const w = this.weaverPos();
    if (state !== this.legacyPrevState) {
      if (this.legacyLungeId !== 0) {
        this.resolve(this.legacyLungeId, "CANCELLED");
        this.legacyLungeId = 0;
      }
      if (this.legacyShockId !== 0) {
        this.resolve(this.legacyShockId, "CANCELLED");
        this.legacyShockId = 0;
      }
      if (state === "STRIKING") {
        this.legacyLungeId = this.legacyId--;
        const p = this.playerPos();
        this.start(this.legacyLungeId, TelegraphKind.LUNGE, w.x, w.y, p.x, p.y, DASH.PREP_TIME, DASH.PREP_TIME - V.LUNGE.LOCK_BEFORE, undefined, undefined, undefined);
      } else if (state === "SHOCKWAVE") {
        this.legacyShockId = this.legacyId--;
        this.start(this.legacyShockId, TelegraphKind.SHOCKWAVE, w.x, w.y, w.x, w.y, SHOCK.DELAY + SHOCK.TELEGRAPH, 0, undefined, undefined, undefined);
      }
      this.legacyPrevState = state;
    }
    if (this.legacyLungeId !== 0) {
      if (ai.isThrusting) this.resolve(this.legacyLungeId, "LIVE");
      else {
        // track the player until lock
        const p = this.playerPos();
        for (let i = 0; i < this.slots.length; i++) {
          const s = this.slots[i];
          if (s.active && s.id === this.legacyLungeId && s.t < s.lockAt) {
            s.tx = p.x;
            s.ty = p.y;
          }
        }
      }
    }
    if (this.legacyShockId !== 0 && ai.timeInState >= SHOCK.DELAY + SHOCK.TELEGRAPH) this.resolve(this.legacyShockId, "LIVE");
    if (this.legacyShotId !== 0) {
      const p = this.playerPos();
      for (let i = 0; i < this.slots.length; i++) {
        const s = this.slots[i];
        if (s.active && s.id === this.legacyShotId && s.t < s.lockAt) {
          s.tx = p.x;
          s.ty = p.y;
        }
      }
    }
  }

  private readonly _p = { x: 0, y: 0 };
  private readonly _w = { x: 0, y: 0 };

  private playerPos(): { x: number; y: number } {
    const t = this.context.stores.get<TransformComponent>("transform").get(this.context.refs.player);
    this._p.x = t ? t.x : 0;
    this._p.y = t ? t.y : 0;
    return this._p;
  }

  private weaverPos(): { x: number; y: number } {
    const n = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    if (n) {
      this._w.x = n.position.x;
      this._w.y = n.position.y;
    } else {
      const t = this.context.stores.get<TransformComponent>("transform").get(this.context.refs.weaver);
      this._w.x = t ? t.x : 0;
      this._w.y = t ? t.y : 0;
    }
    return this._w;
  }

  // ===================================================================================
  // render
  // ===================================================================================

  public render(): void {
    const settings = this.context.runtime.settings;
    const rm = settings.reducedMotionEffective;
    const assist = settings.signalAssist !== "OFF";
    const wNode = this.context.visualQuery.getTransformNode(this.context.refs.weaver);
    let spX = 0;
    let spY = 0;
    let wX = 0;
    let wY = 0;
    if (wNode) {
      wX = wNode.position.x;
      wY = wNode.position.y;
      const q = wNode.rotationQuaternion ?? BABYLON.Quaternion.FromEulerAnglesToRef(wNode.rotation.x, wNode.rotation.y, wNode.rotation.z, this._q);
      const tip = getWeaverAbdomenTip(wX, wY, wNode.position.z, q.x, q.y, q.z, q.w, BODY_R, 1);
      spX = tip.x;
      spY = tip.y;
    }
    const cam = this.context.runtime.cameraReadout;

    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      if (s.follow === Follow.SPINNERET && wNode) {
        s.ox = spX;
        s.oy = spY;
      } else if (s.follow === Follow.WEAVER && wNode && s.liveT < 0) {
        s.ox = wX;
        s.oy = wY;
      }
      this.drawSlot(s, rm, assist, cam.y - cam.visibleHalfHeight);
    }
    this.drawExposed(rm, assist);
  }

  private drawSlot(s: Slot, rm: boolean, assist: boolean, screenBottom: number): void {
    const tm = s.tm;
    const prog = Math.min(1, s.t / s.dur);
    const fadeIn = Math.min(1, s.t / D.FADE_IN);
    const fade = s.fadeT >= 0 ? 1 - s.fadeT / D.FADE_OUT : 1;
    const alpha = fadeIn * fade;
    const m = s.mesh;
    m.position.z = V.Z;
    m.rotation.z = 0;
    palLinear("CAUTION", tm.caution).scaleInPlace(D.CAUTION_I + (D.CAUTION_I_END - D.CAUTION_I) * prog);
    tm.d.set(assist ? D.ASSIST_EDGE_MULT : 1, assist ? D.ASSIST_HATCH_MULT : 1, s.t >= s.lockAt ? 1 : 0, 0);
    tm.c.set(s.order, s.variant, this.clock, rm ? 1 : 0);

    switch (s.mode) {
      case TELEGRAPH_MODE.RETICLE: {
        // target (fan reticles rotate the aim about the spinneret)
        let tx = s.tx;
        let ty = s.ty;
        if (s.angle !== 0) {
          const dx = s.tx - s.ox;
          const dy = s.ty - s.oy;
          const c = Math.cos(s.angle);
          const sn = Math.sin(s.angle);
          tx = s.ox + dx * c - dy * sn;
          ty = s.oy + dx * sn + dy * c;
        }
        const closeT = Math.min(1, s.t / Math.max(0.05, s.lockAt));
        const R = rm ? V.RETICLE_R1 : V.RETICLE_R0 + (V.RETICLE_R1 - V.RETICLE_R0) * closeT;
        const size = (Math.max(V.RETICLE_R0, R) + D.PIP_GAP + D.PIP_R) * 2 + 0.6;
        m.position.x = tx;
        m.position.y = ty;
        m.scaling.set(size, size, 1);
        tm.a.set(TELEGRAPH_MODE.RETICLE, prog, alpha, s.liveT);
        tm.b.set(size, size, R, 0);
        break;
      }
      case TELEGRAPH_MODE.CHARGE: {
        const ballR = D.BALL_R * Math.max(0.15, prog);
        const size = D.BALL_R * V.BACKING_DISC.RADIUS_MULT * 2 + D.BARB_LEN * 2 + 0.4;
        m.position.x = s.ox;
        m.position.y = s.oy;
        m.scaling.set(size, size, 1);
        tm.a.set(TELEGRAPH_MODE.CHARGE, prog, alpha, s.liveT);
        tm.b.set(size, size, ballR, 0);
        break;
      }
      case TELEGRAPH_MODE.LANE: {
        const dx = s.tx - s.ox;
        const dy = s.ty - s.oy;
        const len = Math.max(1, Math.sqrt(dx * dx + dy * dy) + s.width * 0.5);
        const ang = Math.atan2(dy, dx);
        m.position.x = s.ox + Math.cos(ang) * len * 0.5;
        m.position.y = s.oy + Math.sin(ang) * len * 0.5;
        m.rotation.z = ang;
        m.scaling.set(len, s.width, 1);
        const liveFade = s.liveT >= 0 && s.fadeT >= 0 ? 1 - s.fadeT / D.FADE_OUT : 1;
        tm.a.set(TELEGRAPH_MODE.LANE, prog, alpha * liveFade, s.liveT);
        tm.b.set(len, s.width, 0, 0);
        break;
      }
      case TELEGRAPH_MODE.SHOCK: {
        // Radius is the gameplay radius in world units (acceptance: visual = hitbox).
        const R = SHOCK.RADIUS;
        const size = (R + V.SHOCKWAVE.THICKNESS * 3) * 2;
        m.position.x = s.ox;
        m.position.y = s.oy;
        m.scaling.set(size, size, 1);
        tm.a.set(TELEGRAPH_MODE.SHOCK, prog, alpha, s.liveT);
        tm.b.set(size, size, R, BODY_R);
        break;
      }
      case TELEGRAPH_MODE.COLUMN: {
        const top = Math.max(s.oy, s.ty);
        const bottom = Math.min(screenBottom, s.ty) - 1;
        const h = Math.max(1, top - bottom);
        const w = s.width;
        m.position.x = s.tx;
        m.position.y = bottom + h * 0.5;
        m.scaling.set(w, h, 1);
        tm.a.set(TELEGRAPH_MODE.COLUMN, prog, alpha, s.liveT);
        tm.b.set(w, h, 0, 0);
        break;
      }
      case TELEGRAPH_MODE.SPAWN: {
        const size = D.SPAWN_CHEVRON * 2.6;
        m.position.x = s.ox;
        m.position.y = s.oy;
        // chevrons point from the edge toward the target (+y local)
        m.rotation.z = Math.atan2(s.ty - s.oy, s.tx - s.ox) - Math.PI / 2;
        m.scaling.set(size, size, 1);
        palLinear(s.variant === 2 ? "PEARL" : "CAUTION", tm.accent).scaleInPlace(D.CAUTION_I);
        tm.a.set(TELEGRAPH_MODE.SPAWN, prog, alpha, s.liveT);
        tm.b.set(size, size, 0, 0);
        break;
      }
      default:
        break;
    }
  }

  private drawExposed(rm: boolean, assist: boolean): void {
    const s = this.exposed;
    if (!s) return;
    const on = this.exposedLeft > 0;
    s.mesh.setEnabled(on);
    if (!on) return;
    const parts = weaverPartsOf(this.context.visualQuery.getTransformNode(this.context.refs.weaver));
    const tm = s.tm;
    if (parts) {
      const p = parts.abdomen.getAbsolutePosition();
      s.mesh.position.set(p.x, p.y + WEAVER_SHAPE.SIGIL_CENTER_Y * BODY_R, V.Z);
    }
    const R = D.EXPOSED_R;
    const size = R * 3.2;
    s.mesh.scaling.set(size, size, 1);
    palLinear("CYAN", tm.accent).scaleInPlace(SIGNAL_EMISSIVE.CYAN);
    tm.a.set(TELEGRAPH_MODE.EXPOSED, this.exposedLeft / this.exposedDur, 1, -1);
    tm.b.set(size, size, R, 0);
    tm.c.set(0, 0, this.clock, rm ? 1 : 0);
    tm.d.set(assist ? D.ASSIST_EDGE_MULT : 1, 1, 0, 0);
  }
}
