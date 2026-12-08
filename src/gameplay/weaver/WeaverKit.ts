/**
 * WeaverKit: the shared body, memory and vocabulary of the Weaver's brain
 * (owner WP2). States receive it instead of the raw SystemContext so every
 * attack speaks the same contract language:
 *
 * - vulnerability (`setVuln`, 03 §4.1) → WEAVER_VULN_CHANGED, WEAVER_EXPOSED_*;
 * - visual state (`setVisual`, 02 §3.2) → cosmetic.visualState/telegraph/signal (WP7 draws);
 * - attacks (`beginAttack` / `endAttack`) → WEAVER_ATTACK_STARTED / RESOLVED (WP3 ledger);
 * - telegraphs (`telegraph`, `trackTelegraph`, `revealTelegraph`, `resolveTelegraph`) → TELEGRAPH_* (WP7 decals, WP5 cues);
 * - harm (`hurtPlayer`) → DAMAGE_REQUEST with the attack's DamageSource;
 * - callouts (`callout`, TD8).
 *
 * It never writes shake, flash, lights, sound or particles, and never builds
 * telegraph meshes. Per-frame paths are allocation-free; event payloads that
 * fire every tick (TELEGRAPH_UPDATED) are preallocated.
 */
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import {
  TransformComponent,
  KinematicVelocityComponent,
  WeaverAIComponent,
  ActorCosmeticComponent,
  HealthComponent,
  TraversalStateComponent,
  AttackStateComponent,
  TetherComponent,
  KinematicTargetComponent
} from "../../core/ecs/Components";
import { WEAVER_ENCOUNTER, WEAVER_PHASES, WEAVER_CRESCENDO, ENCOUNTER_DIFFICULTY } from "../../core/config/encounter";
import { WEAVER_MOTION } from "../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState, type VulnState } from "../../contracts/Readouts";
import type { WeaverAttackKind } from "../../contracts/IServices";
import { SignalRole, type CalloutId, type DamageSource, type ShotVariant } from "../../contracts/GameplayTypes";
import type { Difficulty } from "../../core/config/settings";
import { getWeaverAbdomenTip } from "../../core/utils/EngineUtils";
import { isGripping } from "../player/attack/AttackTuning";
import type { ProjectileSystem } from "../combat/ProjectileSystem";

export type AttackTrigger = "SLOT" | "GLANCE" | "PROXIMITY" | "TAIL" | "PUNISH" | "COUNTER" | "DEMO";

/** What the brain asks the next attack state to do (preallocated, mutated in place). */
export interface AttackPlan {
  kind: WeaverAttackKind;
  trigger: AttackTrigger;
  demo: boolean;
}

/** What EXPOSED (and the climb that follows it) should do (preallocated). */
export interface ExposedPlan {
  /** Window length in sim seconds (difficulty and crescendo already applied). 0 = climb only. */
  duration: number;
  /** Climb speed back to the ceiling once the window ends (u/s). */
  returnSpeed: number;
  /** P3 DROP_LINE: a SHOCKWAVE tail follows the hang instead of the climb. */
  thenShockwaveTail: boolean;
  /** Clinging to a shaft wall (lunge impact): a wall pose. */
  onWall: boolean;
  /** Return height (the Halo after WEB_RAIN is above the ceiling). */
  returnY: number;
}

interface LiveTelegraph {
  id: number;
  kind: TelegraphKind;
}

const LOG_SIZE = 16;
const MAX_TELEGRAPHS = 8;
const MAX_PENDING_SHOT_ATTACKS = 8;

export class WeaverKit {
  // ---- injected -------------------------------------------------------------
  public shots: ProjectileSystem | null = null;

  // ---- plans ----------------------------------------------------------------
  public readonly plan: AttackPlan = { kind: "AIMED_SHOT", trigger: "SLOT", demo: false };
  public readonly exposed: ExposedPlan = {
    duration: 0, returnSpeed: WEAVER_MOTION.RETURN_SPEED, thenShockwaveTail: false, onWall: false, returnY: WEAVER_MOTION.CEILING_Y
  };
  /** STAGGER inside an EXPOSED window: the window's remaining time resumes afterwards (03 §4.1). */
  public staggerResumeExposed = 0;

  // ---- phase and difficulty -------------------------------------------------
  public phase: 1 | 2 | 3 = 1;
  public crescendo = false;
  public hp = 0;
  public maxHp = 1;
  public hpFrac = 1;
  public difficulty: Difficulty = "NORMAL";

  // ---- vulnerability and visuals ---------------------------------------------
  public vuln: VulnState = "OPEN";
  /** What the current state asked for (the effective state may be INVULNERABLE). */
  public wantedVuln: VulnState = "OPEN";
  public vulnRemaining = 0;
  public vulnDuration = 0;
  public visual: WeaverVisualState = WeaverVisualState.IDLE;
  public telegraphKind: TelegraphKind | null = null;
  /** Sim time until which the Weaver is INVULNERABLE (set pieces). */
  public invulnerableUntil = 0;
  /** Permanently invulnerable (dying / defeat / intro). */
  public invulnerableHold = false;

  // ---- the current attack -----------------------------------------------------
  public attackId = -1;
  public attackKind: WeaverAttackKind | null = null;
  public attackDemo = false;
  public attackHitDealt = false;
  /** Sim time the current attack's first telegraph started (fairness log). */
  public attackTelegraphAt = 0;
  /** REBOUND immunity: a strike hit on the attacking body protects the player for 0.35 s (03 §4.1 ACTIVE). */
  public playerImmune = 0;
  private nextAttackId = 1;
  private nextTelegraphId = 1;
  private readonly live: LiveTelegraph[] = [];
  private readonly pendingShotIds: number[] = [];
  private readonly pendingShotTimers: number[] = [];

  // ---- run memory -------------------------------------------------------------
  public firstHitLanded = false;
  public exposedShown = 0;
  public gatherDemoDone = false;
  private bracedCooldown = 0;
  private readonly variantIndex = [0, 0, 0];
  private thornCount = 0;

  // ---- per-tick snapshot (filled by refresh) --------------------------------
  public wx = 0;
  public wy = 0;
  public wvx = 0;
  public wvy = 0;
  public spinX = 0;
  public spinY = 0;
  public px = 0;
  public py = 0;
  public playerAlive = true;
  public playerTrapped = false;
  public playerGripping = false;
  public playerStriking = false;
  public playerWallDir = 0;
  public camY: number = WEAVER_MOTION.CAMERA_Y_FALLBACK;
  public camHalfH: number = WEAVER_MOTION.CAMERA_HALF_H_FALLBACK;
  public simTime = 0;

  // ---- debug log (ring buffer; ?weaverdebug) ----------------------------------
  public readonly log: string[] = [];
  private logHead = 0;

  private readonly updatedPayload = { id: 0, targetX: 0, targetY: 0, progress01: 0 };

  constructor(public readonly ctx: SystemContext) {}

  // ===========================================================================
  // Snapshot
  // ===========================================================================

  /** Reads positions, player state and camera once per tick (allocation-free). */
  public refresh(): void {
    const ctx = this.ctx;
    this.simTime = ctx.runtime.clock.simTime;
    const transforms = ctx.stores.get<TransformComponent>("transform");
    const w = transforms.get(ctx.refs.weaver);
    if (w) {
      this.wx = w.x;
      this.wy = w.y;
      const tip = getWeaverAbdomenTip(w.x, w.y, w.z, w.qx, w.qy, w.qz, w.qw, WEAVER_MOTION.BODY_RADIUS, 1.0);
      this.spinX = tip.x;
      this.spinY = tip.y;
    }
    const wv = ctx.stores.get<KinematicVelocityComponent>("velocity").get(ctx.refs.weaver);
    if (wv) {
      this.wvx = wv.x;
      this.wvy = wv.y;
    }
    const p = transforms.get(ctx.refs.player);
    if (p) {
      this.px = p.x;
      this.py = p.y;
    }
    const ph = ctx.stores.get<HealthComponent>("health").get(ctx.refs.player);
    this.playerAlive = !ph || ph.current > 0;
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(ctx.refs.player);
    const atk = ctx.stores.get<AttackStateComponent>("attackState").get(ctx.refs.player);
    const readout = ctx.runtime.attackReadout;
    this.playerTrapped = readout.trapped || !!(trav && trav.isWebTrapped) || (atk ? atk.phase === "TRAPPED" : false);
    // Gripping = DRAW / READY / STRAINED (01 §2.3); before WP1 lands the
    // attack state stays FREE, so WALL_STICKING (its traversal twin) counts.
    this.playerGripping = (atk ? isGripping(atk) : false) || (!!trav && trav.state === "WALL_STICKING" && !trav.isWebTrapped);
    this.playerStriking =
      (atk ? atk.phase === "LOOSE" || atk.phase === "STRIKE" || atk.phase === "HIT" || atk.phase === "REBOUND" : false) ||
      (!!trav && trav.state === "LAUNCHING");
    this.playerWallDir = trav ? trav.wallDir : 0;

    const cam = ctx.runtime.cameraReadout;
    this.camHalfH = cam.visibleHalfHeight > 1 ? cam.visibleHalfHeight : WEAVER_MOTION.CAMERA_HALF_H_FALLBACK;
    this.camY = cam.visibleHalfHeight > 1 ? cam.y : WEAVER_MOTION.CAMERA_Y_FALLBACK;

    const wh = ctx.stores.get<HealthComponent>("health").get(ctx.refs.weaver);
    if (wh) {
      this.hp = wh.current;
      this.maxHp = Math.max(1, wh.max);
      this.hpFrac = this.hp / this.maxHp;
    }

    const enc = ctx.runtime.encounterReadout;
    this.difficulty = enc.state === "TITLE" ? ctx.runtime.settings.difficulty : enc.difficulty;
    this.crescendo = this.phase === 3 && (enc.crescendo || this.hpFrac <= WEAVER_ENCOUNTER.CRESCENDO_HP_FRAC) && this.hp > 0;
  }

  public tickTimers(dt: number): void {
    if (this.playerImmune > 0) this.playerImmune = Math.max(0, this.playerImmune - dt);
    if (this.bracedCooldown > 0) this.bracedCooldown = Math.max(0, this.bracedCooldown - dt);
    // Resolve shot attacks once their projectiles are gone (ledger: "→ shot resolved").
    for (let i = this.pendingShotIds.length - 1; i >= 0; i--) {
      this.pendingShotTimers[i] -= dt;
      const id = this.pendingShotIds[i];
      const live = this.shots ? this.shots.liveCount(id) : 0;
      if (live === 0 || this.pendingShotTimers[i] <= 0) {
        this.publishAttackResolved(id, "DONE");
        this.pendingShotIds.splice(i, 1);
        this.pendingShotTimers.splice(i, 1);
      }
    }
  }

  // ===========================================================================
  // Phase table, difficulty
  // ===========================================================================

  public row(): (typeof WEAVER_PHASES)[number] {
    return WEAVER_PHASES[this.phase - 1];
  }

  public diff(): (typeof ENCOUNTER_DIFFICULTY)[Difficulty] {
    return ENCOUNTER_DIFFICULTY[this.difficulty];
  }

  /** Telegraph duration with the difficulty multiplier; damaging telegraphs never drop below 0.70 s (03 E4, §11.2). */
  public tele(t: number): number {
    const scaled = t * this.diff().TELEGRAPH;
    return t >= WEAVER_ENCOUNTER.MIN_TELEGRAPH ? Math.max(WEAVER_ENCOUNTER.MIN_TELEGRAPH, scaled) : scaled;
  }

  /** EXPOSED duration with difficulty and the crescendo bonus (03 §4.4, §11.2). */
  public exposedTime(t: number): number {
    return t * this.diff().EXPOSED + (this.crescendo ? WEAVER_ENCOUNTER.CRESCENDO.EXPOSED_ADD : 0);
  }

  public slotGap(): number {
    const base = this.crescendo ? WEAVER_CRESCENDO.slotGap : this.row().slotGap;
    return base * this.diff().SLOT_GAP;
  }

  public restGap(): number {
    return this.slotGap() * (this.crescendo ? WEAVER_CRESCENDO.restMult : this.row().restMult);
  }

  public wallHold(): number {
    return this.crescendo ? WEAVER_CRESCENDO.hold : this.row().hold;
  }

  /** Next shot variant from the phase cycle (G G T / G T / T T G); Story halves the thorns (03 §11.2). */
  public nextVariant(): ShotVariant {
    const cycle = this.row().variants;
    const i = this.variantIndex[this.phase - 1]++ % cycle.length;
    let v: ShotVariant = cycle.charAt(i) === "T" ? "THORNWEB" : "GAUZE";
    if (v === "THORNWEB" && this.diff().HALVE_THORNS) {
      this.thornCount++;
      if (this.thornCount % 2 === 0) v = "GAUZE";
    }
    return v;
  }

  /** Fan/rain pattern letters with Story's thorn halving. */
  public variantOf(letter: string, index: number): ShotVariant {
    if (letter !== "T") return "GAUZE";
    return this.diff().HALVE_THORNS && index % 2 === 1 ? "GAUZE" : "THORNWEB";
  }

  public resetVariantCycle(phase: 1 | 2 | 3): void {
    this.variantIndex[phase - 1] = 0;
  }

  // ===========================================================================
  // Vulnerability and visuals
  // ===========================================================================

  public isInvulnerable(): boolean {
    return this.invulnerableHold || this.simTime < this.invulnerableUntil;
  }

  /** Sets the VulnState (03 §4.1). Set pieces force INVULNERABLE whatever the state asks for. */
  public setVuln(state: VulnState, duration: number): void {
    this.wantedVuln = state;
    const effective: VulnState = this.isInvulnerable() ? "INVULNERABLE" : state;
    if (effective === this.vuln && Math.abs(duration - this.vulnDuration) < 1e-3) return;
    const prev = this.vuln;
    this.vuln = effective;
    this.vulnDuration = duration;
    this.vulnRemaining = duration;
    const broker = this.ctx.broker;
    if (prev === "EXPOSED" && effective !== "EXPOSED") broker.publish(GameEvent.WEAVER_EXPOSED_ENDED, undefined);
    broker.publish(GameEvent.WEAVER_VULN_CHANGED, { state: effective, duration });
    if (effective === "EXPOSED" && prev !== "EXPOSED") {
      broker.publish(GameEvent.WEAVER_EXPOSED_STARTED, { duration });
      if (this.exposedShown < WEAVER_MOTION.EXPOSED_TIP_RUNS) this.callout("EXPOSED_TIP");
      this.exposedShown++;
    }
  }

  public setVulnRemaining(remaining: number): void {
    this.vulnRemaining = Math.max(0, remaining);
  }

  /** Called every tick: a set piece's invulnerability ending inside a state restores the state's own VulnState. */
  public reapplyVuln(): void {
    const effective: VulnState = this.isInvulnerable() ? "INVULNERABLE" : this.wantedVuln;
    if (effective !== this.vuln) this.setVuln(this.wantedVuln, this.vulnRemaining);
  }

  public setVisual(state: WeaverVisualState, kind: TelegraphKind | null): void {
    this.visual = state;
    this.telegraphKind = kind;
    const c = this.cosmetic();
    if (!c) return;
    c.visualState = state;
    c.telegraph = kind;
    c.signal =
      state === WeaverVisualState.WINDUP
        ? SignalRole.CAUTION
        : state === WeaverVisualState.ACTIVE
          ? SignalRole.DANGER
          : state === WeaverVisualState.EXPOSED
            ? SignalRole.EXPOSED
            : SignalRole.BROOD;
  }

  // ===========================================================================
  // Attacks and telegraphs
  // ===========================================================================

  public beginAttack(kind: WeaverAttackKind, cost: number, demo: boolean): number {
    const id = this.nextAttackId++;
    this.attackId = id;
    this.attackKind = kind;
    this.attackDemo = demo;
    this.attackHitDealt = false;
    this.attackTelegraphAt = this.simTime;
    this.ctx.broker.publish(GameEvent.WEAVER_ATTACK_STARTED, { id, kind, phase: this.phase, demo, cost });
    this.pushLog(`${this.simTime.toFixed(2)} START ${kind}${demo ? " demo" : ""} #${id}`);
    return id;
  }

  /** Ends the current attack now. */
  public endAttack(outcome: "DONE" | "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    if (this.attackId < 0) return;
    this.publishAttackResolved(this.attackId, outcome);
    this.attackId = -1;
    this.attackKind = null;
    this.attackDemo = false;
  }

  /** Shots: the attack resolves when its projectiles do (or after SHOT_RESOLVE_MAX). */
  public endAttackWhenShotsResolve(): void {
    if (this.attackId < 0) return;
    if (this.pendingShotIds.length >= MAX_PENDING_SHOT_ATTACKS) {
      this.publishAttackResolved(this.pendingShotIds[0], "DONE");
      this.pendingShotIds.shift();
      this.pendingShotTimers.shift();
    }
    this.pendingShotIds.push(this.attackId);
    this.pendingShotTimers.push(WEAVER_MOTION.SHOT_RESOLVE_MAX);
    this.attackId = -1;
    this.attackKind = null;
    this.attackDemo = false;
  }

  private publishAttackResolved(id: number, outcome: "DONE" | "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    this.ctx.broker.publish(GameEvent.WEAVER_ATTACK_RESOLVED, { id, outcome });
    this.pushLog(`${this.simTime.toFixed(2)} END #${id} ${outcome}`);
  }

  public telegraph(
    kind: TelegraphKind,
    originX: number,
    originY: number,
    targetX: number,
    targetY: number,
    duration: number,
    lockAt: number,
    extra?: { variant?: ShotVariant; count?: number; width?: number; demo?: boolean }
  ): number {
    const id = this.nextTelegraphId++;
    if (this.live.length >= MAX_TELEGRAPHS) this.resolveTelegraph(this.live[0].id, "CANCELLED");
    this.live.push({ id, kind });
    this.ctx.broker.publish(GameEvent.TELEGRAPH_STARTED, {
      id,
      kind,
      originX,
      originY,
      targetX,
      targetY,
      duration,
      variant: extra?.variant,
      count: extra?.count,
      width: extra?.width,
      demo: extra?.demo ?? this.attackDemo,
      lockAt
    });
    return id;
  }

  /** Tracking reticles and lanes until lock (preallocated payload; every tick). */
  public trackTelegraph(id: number, targetX: number, targetY: number, progress01: number): void {
    const p = this.updatedPayload;
    p.id = id;
    p.targetX = targetX;
    p.targetY = targetY;
    p.progress01 = progress01;
    this.ctx.broker.publish(GameEvent.TELEGRAPH_UPDATED, p);
  }

  public revealTelegraph(id: number, variant: ShotVariant): void {
    this.ctx.broker.publish(GameEvent.TELEGRAPH_REVEALED, { id, variant });
  }

  /** LIVE = turned DANGER (not terminal); FIRED / CANCELLED / HIT are terminal. */
  public resolveTelegraph(id: number, outcome: "FIRED" | "CANCELLED" | "HIT" | "LIVE"): void {
    let found = -1;
    for (let i = 0; i < this.live.length; i++) if (this.live[i].id === id) found = i;
    if (found < 0) return;
    this.ctx.broker.publish(GameEvent.TELEGRAPH_RESOLVED, { id, outcome });
    if (outcome !== "LIVE") this.live.splice(found, 1);
  }

  public resolveAllTelegraphs(outcome: "FIRED" | "CANCELLED"): void {
    while (this.live.length > 0) this.resolveTelegraph(this.live[this.live.length - 1].id, outcome);
  }

  public liveTelegraphCount(): number {
    return this.live.length;
  }

  // ===========================================================================
  // Harm
  // ===========================================================================

  /** Contact test against the player (body circle + cocoon), skipping demos and REBOUND immunity. */
  public bodyTouchesPlayer(extra: number = 0): boolean {
    const r = WEAVER_MOTION.BODY_RADIUS + WEAVER_MOTION.PLAYER_RADIUS + extra;
    const dx = this.px - this.wx;
    const dy = this.py - this.wy;
    return dx * dx + dy * dy <= r * r;
  }

  /** 1 HP to the player from the current attack, at most once per attack (03 §3.1: all boss damage is 1 HP). */
  public hurtPlayer(source: DamageSource, knockX: number, knockY: number): boolean {
    if (this.attackDemo || this.attackHitDealt || this.playerImmune > 0 || !this.playerAlive) return false;
    this.attackHitDealt = true;
    this.ctx.commands.dispatch({
      type: "DAMAGE_REQUEST",
      targetId: this.ctx.refs.player,
      amount: 1,
      source,
      knockbackX: knockX,
      knockbackY: knockY
    });
    this.pushLog(`${this.simTime.toFixed(2)} HIT ${source} +${(this.simTime - this.attackTelegraphAt).toFixed(2)}s`);
    return true;
  }

  // ===========================================================================
  // Callouts
  // ===========================================================================

  public callout(id: CalloutId): void {
    this.ctx.broker.publish(GameEvent.CALLOUT_REQUESTED, { id, worldX: this.wx, worldY: this.wy, anchor: "WORLD" });
  }

  public calloutBraced(): void {
    if (this.bracedCooldown > 0) return;
    this.bracedCooldown = WEAVER_MOTION.BRACED_COOLDOWN;
    this.callout("BRACED");
  }

  // ===========================================================================
  // Motion
  // ===========================================================================

  public ai(): WeaverAIComponent | undefined {
    return this.ctx.stores.get<WeaverAIComponent>("weaverAI").get(this.ctx.refs.weaver);
  }

  public cosmetic(): ActorCosmeticComponent | undefined {
    return this.ctx.stores.get<ActorCosmeticComponent>("cosmetic").get(this.ctx.refs.weaver);
  }

  /** The ceiling sweep owns vel.x (PATROL); attack states turn it off and own velocity (03 §3.2). */
  public sweep(on: boolean, speed: number = 0): void {
    const ai = this.ai();
    if (!ai) return;
    ai.sweepActive = on;
    ai.sweepSpeed = speed;
    ai.sweepHold = this.wallHold();
    if (on) {
      ai.desiredVelocityY = 0;
      ai.moveAccel = WEAVER_MOTION.ACCEL;
    }
  }

  /** Exact velocity from this tick on (no easing): attack motion. */
  public setVelocity(vx: number, vy: number): void {
    const ai = this.ai();
    const v = this.ctx.stores.get<KinematicVelocityComponent>("velocity").get(this.ctx.refs.weaver);
    if (ai) {
      ai.sweepActive = false;
      ai.desiredVelocityX = vx;
      ai.desiredVelocityY = vy;
      ai.moveAccel = 0;
    }
    if (v) {
      v.x = vx;
      v.y = vy;
    }
  }

  /** Eased velocity (WeaverActionSystem lerps toward it). */
  public easeVelocity(vx: number, vy: number): void {
    const ai = this.ai();
    if (!ai) return;
    ai.sweepActive = false;
    ai.desiredVelocityX = vx;
    ai.desiredVelocityY = vy;
    ai.moveAccel = WEAVER_MOTION.ACCEL;
  }

  public stop(): void {
    this.setVelocity(0, 0);
  }

  /**
   * Moves toward (x, y) at `speed`, landing exactly on the point. Returns true
   * once there (velocity zeroed).
   */
  public seek(x: number, y: number, speed: number, dt: number): boolean {
    const dx = x - this.wx;
    const dy = y - this.wy;
    const d = Math.hypot(dx, dy);
    if (d < 0.05 || dt <= 0) {
      if (d < 0.05) {
        this.setVelocity(0, 0);
        return true;
      }
      return false;
    }
    const s = Math.min(speed, d / dt);
    this.setVelocity((dx / d) * s, (dy / d) * s);
    return false;
  }

  /** The lowest the body may go: the visible bottom edge plus its radius. */
  public floorY(): number {
    return this.camY - this.camHalfH + WEAVER_MOTION.FLOOR_MARGIN;
  }

  /** Body language (squash, wobble, legs). Allocation-free. */
  public pose(sx: number, sy: number, sz: number, wobble: number, roll: number, gaitAmp: number, gaitFreq: number, tuck: number): void {
    const c = this.cosmetic();
    if (!c) return;
    c.targetScaleX = sx;
    c.targetScaleY = sy;
    c.targetScaleZ = sz;
    c.springStiffness = 120;
    c.springDamping = 22;
    c.wobbleAngle = wobble;
    c.rotationAngle = roll;
    c.rotationSpeed = 12;
    c.gaitAmplitude = gaitAmp;
    c.gaitFrequency = gaitFreq;
    c.gaitTuck = tuck;
  }

  /** Shudder ≤ 2.5 Hz (03 §5.4; replaces the random per-tick camera shakes). Reduced motion: a third of it. */
  public shudder(t: number, hz: number, amp: number): number {
    const rm = this.ctx.runtime.settings.reducedMotionEffective ? 0.3 : 1;
    return Math.sin(t * Math.PI * 2 * Math.min(2.5, hz)) * amp * rm;
  }

  // ===========================================================================
  // Tether (GATHER, defeat): the Weaver only ever writes externalReel (07 §4.6)
  // ===========================================================================

  public reel(active: boolean, speed: number, min: number, owner: "GATHER" | "DEFEAT" | null): void {
    const t = this.ctx.stores.get<TetherComponent>("tether").get(this.ctx.refs.player);
    if (!t || !t.externalReel) return;
    t.externalReel.active = active;
    t.externalReel.speed = speed;
    t.externalReel.min = min;
    t.externalReel.owner = active ? owner : null;
  }

  public ropeLength(): number {
    const t = this.ctx.stores.get<TetherComponent>("tether").get(this.ctx.refs.player);
    return t ? t.currentLength : 0;
  }

  // ===========================================================================
  // Lanes (03 §7.6; the PacingDirector's lane map keeps spawns out of attack columns)
  // ===========================================================================

  private laneOwner = -1;

  public reserveLanes(x0: number, x1: number, forSeconds: number): void {
    if (this.attackId < 0) return;
    this.laneOwner = this.attackId;
    this.ctx.services.lanes.reserve(Math.min(x0, x1), Math.max(x0, x1), this.simTime + forSeconds, this.attackId);
  }

  public releaseLanes(): void {
    if (this.laneOwner < 0) return;
    this.ctx.services.lanes.release(this.laneOwner);
    this.laneOwner = -1;
  }

  // ===========================================================================
  // Encounter beats (WP3 EncounterFlow fan-out; states poll and consume them)
  // ===========================================================================

  public readonly beats = {
    INTRO_DESCEND: false,
    CONTROL: false,
    PURGE: false,
    SLAM: false,
    DEMO_LUNGE: false,
    DEMO_GATHER: false,
    INVULN_END: false,
    CONVULSE: false,
    LEGS_FAIL: false,
    FALL: false,
    DEFEAT_GATHER: false,
    DEFEAT_WRAP: false
  };

  public clearBeats(): void {
    const b = this.beats;
    b.INTRO_DESCEND = false;
    b.CONTROL = false;
    b.PURGE = false;
    b.SLAM = false;
    b.DEMO_LUNGE = false;
    b.DEMO_GATHER = false;
    b.INVULN_END = false;
    b.CONVULSE = false;
    b.LEGS_FAIL = false;
    b.FALL = false;
    b.DEFEAT_GATHER = false;
    b.DEFEAT_WRAP = false;
  }

  /** True while WP3's EncounterFlow drives the run (its beats then lead; our timers are the fallback). */
  public flowDriven(): boolean {
    return this.ctx.runtime.encounterReadout.state !== "TITLE";
  }

  /** Teleport the body (no interpolation streak). */
  public teleport(x: number, y: number): void {
    const ctx = this.ctx;
    const t = ctx.stores.get<TransformComponent>("transform").get(ctx.refs.weaver);
    if (t) {
      t.x = x;
      t.y = y;
      t.prevX = x;
      t.prevY = y;
    }
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(ctx.refs.weaver);
    if (target) {
      target.x = x;
      target.y = y;
    }
    this.wx = x;
    this.wy = y;
    this.stop();
  }

  // ===========================================================================
  // Debug log
  // ===========================================================================

  public pushLog(line: string): void {
    if (this.log.length < LOG_SIZE) this.log.push(line);
    else {
      this.log[this.logHead] = line;
      this.logHead = (this.logHead + 1) % LOG_SIZE;
    }
  }

  /** Oldest → newest. Allocates (debug overlay only). */
  public logLines(): string[] {
    if (this.log.length < LOG_SIZE) return this.log.slice();
    return this.log.slice(this.logHead).concat(this.log.slice(0, this.logHead));
  }

  // ===========================================================================
  // Run reset
  // ===========================================================================

  public resetRun(): void {
    this.resolveAllTelegraphs("CANCELLED");
    if (this.attackId >= 0) this.endAttack("CANCELLED");
    for (let i = 0; i < this.pendingShotIds.length; i++) this.publishAttackResolved(this.pendingShotIds[i], "CANCELLED");
    this.pendingShotIds.length = 0;
    this.pendingShotTimers.length = 0;
    this.reel(false, 0, 0, null);
    this.releaseLanes();
    this.clearBeats();
    this.firstHitLanded = false;
    this.exposedShown = 0;
    this.gatherDemoDone = false;
    this.invulnerableUntil = 0;
    this.invulnerableHold = false;
    this.playerImmune = 0;
    this.staggerResumeExposed = 0;
    this.variantIndex[0] = 0;
    this.variantIndex[1] = 0;
    this.variantIndex[2] = 0;
    this.thornCount = 0;
    this.vuln = "OPEN";
    this.wantedVuln = "OPEN";
    this.vulnDuration = 0;
    this.vulnRemaining = 0;
    this.setVisual(WeaverVisualState.IDLE, null);
  }
}
