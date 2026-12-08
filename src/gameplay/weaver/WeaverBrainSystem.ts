/**
 * WeaverBrainSystem (owner WP2; 03 §3–6, 01 §10). Intents phase, sim time.
 *
 * Hosts the states, asks WeaverAttackSelector for the next phrase slot while
 * patrolling, and routes every reaction:
 *
 * | Trigger                               | Reaction (03 §4.1, §5.8)                                          |
 * |---------------------------------------|-------------------------------------------------------------------|
 * | ATTACK_RESOLVED CRIT in WINDUP        | INTERRUPT: attack cancelled → STAGGER (not GATHER / WEB_RAIN)     |
 * | ATTACK_RESOLVED CRIT in ACTIVE        | PARRY (lunge thrust, drop descent) → STAGGER                      |
 * | ATTACK_RESOLVED CRIT in EXPOSED       | STAGGER on top of the remaining window                            |
 * | ATTACK_RESOLVED CRIT otherwise        | STAGGER 0.6                                                        |
 * | ATTACK_RESOLVED BODY while patrolling | P1 FLINCH; from P2 counter-LUNGE (cooldown 6 / 5 s), else FLINCH  |
 * | any BODY / CRIT                       | hit lull 1.0 s; 0.35 s REBOUND immunity if the attack was ACTIVE  |
 * | PLAYER_WHIFFED (after the first hit)  | punish shot 0.80 s THORNWEB (cooldown 3.0), not during ONBOARD    |
 * | WEAVER_BOUNCED (glance)               | SHOCKWAVE (cooldown 4.0); BRACED callout while INVULNERABLE       |
 * | PLAYER_DAMAGED > 0                    | hurt lull 2.0 s before the next telegraph                          |
 * | WEAVER_PHASE_CHANGED (WP3, TD9)       | PHASE_SHIFT (fallback: crossed by damage, no event after 0.3 s)   |
 * | WEAVER_DIED / PLAYER_DIED             | DYING / WRAP (everything cancels)                                  |
 * | ENCOUNTER_STATE_CHANGED / _BEAT       | INTRO, DEFEAT, RESULTS, set-piece beats                            |
 * | HAZARD_PURGED (PHASE/DEATH/DEFEAT)    | live telegraphs cancelled (shots dissolve in ProjectileSystem)     |
 *
 * Sole writer of `runtime.weaverReadout` and of the Weaver's
 * `cosmetic.visualState / telegraph / signal`. Before WP1 lands, a legacy
 * WEAVER_DAMAGED from a player source stands in for ATTACK_RESOLVED BODY.
 */
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { WeaverAIComponent } from "../../core/ecs/Components";
import { GameEvent } from "../../core/events/GameEvents";
import { IWeaverState, WeaverStateType } from "./IWeaverState";
import { SystemContext } from "../../core/engine/SystemContext";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { WeaverKit } from "./WeaverKit";
import { WeaverAttackSelector } from "./WeaverAttackSelector";
import { WEAVER_ENCOUNTER, ENCOUNTER_DIFFICULTY } from "../../core/config/encounter";
import { WEAVER_MOTION } from "../../core/config/weaverAttacks";
import { WeaverVisualState, type EncounterState } from "../../contracts/Readouts";
import type { WeaverAttackKind } from "../../contracts/IServices";
import { palHex, type PaletteToken } from "../../core/engine/Palette";
import type { ProjectileSystem } from "../combat/ProjectileSystem";
import type { WeaverPhaseShiftState } from "./states/WeaverPhaseShiftState";
import type { WeaverStaggerState } from "./states/WeaverStaggerState";
import type { WeaverExposedState } from "./states/WeaverExposedState";

type StrikeKind = "NONE" | "BODY" | "CRIT";

const ATTACK_STATE: Readonly<Record<WeaverAttackKind, WeaverStateType>> = {
  AIMED_SHOT: "AIMED_SHOT",
  WHIFF_PUNISH: "AIMED_SHOT",
  FAN3: "FAN_SHOT",
  FAN5: "FAN_SHOT",
  DROP_LINE: "DROP_LINE",
  SHOCKWAVE: "SHOCKWAVE",
  LUNGE: "LUNGE",
  LUNGE2: "LUNGE",
  COUNTER_LUNGE: "LUNGE",
  WEB_RAIN: "WEB_RAIN",
  GATHER: "GATHER"
};

/** Legacy WEAVER_STATE_CHANGE names (HUD text until WP8) — 03 §5 attack names. */
const DISPLAY: Readonly<Record<WeaverStateType, string>> = {
  INTRO: "AWAKENING",
  PATROL: "PATROLLING",
  AIMED_SHOT: "SPIT",
  FAN_SHOT: "SHEAF",
  DROP_LINE: "PLUMB LINE",
  LUNGE: "POUNCE",
  SHOCKWAVE: "SHUDDER",
  WEB_RAIN: "DOWNPOUR",
  GATHER: "REEL",
  EXPOSED: "EXPOSED",
  STAGGER: "STAGGERED",
  FLINCH: "FLINCH",
  PHASE_SHIFT: "PHASE SHIFT",
  DYING: "DYING",
  WRAP: "WRAPPING",
  IDLE: "IDLE"
};

function hueToken(v: WeaverVisualState): PaletteToken {
  switch (v) {
    case WeaverVisualState.WINDUP: return "CAUTION";
    case WeaverVisualState.ACTIVE: return "DANGER";
    case WeaverVisualState.EXPOSED: return "CYAN";
    case WeaverVisualState.DYING:
    case WeaverVisualState.DEAD: return "ASH";
    default: return "BROOD";
  }
}

export class WeaverBrainSystem implements ISystem {
  readonly phase = SystemPhase.Intents;
  private readonly states = new Map<WeaverStateType, IWeaverState>();
  private active: IWeaverState | null = null;
  private readonly tracker = new SubscriptionTracker();
  public readonly kit: WeaverKit;
  public readonly selector = new WeaverAttackSelector();

  // ---- event inbox (handled in update, in a fixed order) ---------------------
  private strike: StrikeKind = "NONE";
  private strikeResolved = false;
  private legacyDamage = false;
  private legacyCrit = false;
  private glance = false;
  private whiff = false;
  private hurt = false;
  private weaverDied = false;
  private playerDied = false;
  private resetPending = true;
  private phaseEvent: 0 | 2 | 3 = 0;
  private damageWindow = 0;
  private phaseGrace = 0;
  private lastEnc: EncounterState = "TITLE";
  private lastVisual: WeaverVisualState | -1 = -1;
  private lastCrescendo = false;
  private dead = false;

  constructor(private context: SystemContext, shots: ProjectileSystem | null) {
    this.kit = new WeaverKit(context);
    this.kit.shots = shots;
  }

  public registerState(state: IWeaverState): void {
    this.states.set(state.type, state);
    if (state.type === "PHASE_SHIFT") {
      (state as WeaverPhaseShiftState).onRelax = (until) => {
        this.selector.holdUntil = Math.max(this.selector.holdUntil, until);
      };
    }
  }

  public init(): void {
    const b = this.context.broker;
    const t = this.tracker;
    t.add(b.subscribe(GameEvent.GAME_RESET, () => {
      this.resetPending = true;
    }));
    t.add(b.subscribe(GameEvent.ATTACK_RESOLVED, (e) => {
      if (e.outcome === "MISS") return;
      this.strikeResolved = true;
      this.strike = e.outcome === "CRIT" || this.strike === "CRIT" ? "CRIT" : "BODY";
    }));
    t.add(b.subscribe(GameEvent.WEAVER_DAMAGED, (e) => {
      if (e.amount <= 0) return;
      this.damageWindow = 0.5;
      const ai = this.ai();
      if (ai) {
        ai.damageShearIntensity = 1.0;
        ai.damageShearTime = 0.0;
      }
      const src = e.source;
      if (src === "PLAYER_STRIKE" || src === "PLAYER_FLING" || src === "PLAYER_WHIP" || src === "DEBUG") {
        this.legacyDamage = true;
        if (e.zone === "SPINNERET") this.legacyCrit = true;
      }
    }));
    t.add(b.subscribe(GameEvent.WEAVER_HEALTH_CHANGED, () => {
      // HP set without damage (checkpoint retry, restart): sync the phase silently.
      if (this.damageWindow <= 0) this.syncPhaseSilently();
    }));
    t.add(b.subscribe(GameEvent.PLAYER_WHIFFED, () => {
      this.whiff = true;
    }));
    t.add(b.subscribe(GameEvent.WEAVER_BOUNCED, () => {
      this.glance = true;
    }));
    t.add(b.subscribe(GameEvent.PLAYER_DAMAGED, (e) => {
      if (e.amount > 0 && !e.blocked) this.hurt = true;
    }));
    t.add(b.subscribe(GameEvent.WEAVER_PHASE_CHANGED, (e) => {
      this.phaseEvent = e.phase;
    }));
    t.add(b.subscribe(GameEvent.WEAVER_DIED, () => {
      this.weaverDied = true;
    }));
    t.add(b.subscribe(GameEvent.PLAYER_DIED, () => {
      this.playerDied = true;
    }));
    t.add(b.subscribe(GameEvent.ENCOUNTER_BEAT, (e) => {
      const beats = this.kit.beats as Record<string, boolean>;
      if (e.id in beats) beats[e.id] = true;
    }));
    t.add(b.subscribe(GameEvent.HAZARD_PURGED, (e) => {
      if (e.reason === "PHASE" || e.reason === "DEATH" || e.reason === "DEFEAT") this.kit.resolveAllTelegraphs("CANCELLED");
    }));
  }

  // ===========================================================================

  public update(dt: number): void {
    const kit = this.kit;
    kit.refresh();
    if (this.resetPending) this.resetRun();
    kit.tickTimers(dt);
    if (this.damageWindow > 0) this.damageWindow -= dt;
    const ai = this.ai();
    if (ai) ai.floorY = kit.floorY();

    this.followEncounter();
    if (this.weaverDied && !this.dead) {
      this.weaverDied = false;
      this.dead = true;
      this.abort("CANCELLED");
      this.go("DYING");
    }
    if (this.playerDied) {
      this.playerDied = false;
      if (!this.dead && this.active?.type !== "WRAP") {
        this.abort("CANCELLED");
        this.go("WRAP");
      }
    }

    if (!this.dead) {
      this.handlePhase(dt);
      this.handleReactions();
    }
    this.clearInbox();

    const inCombat = this.inCombat();
    this.selector.tick(dt, kit, inCombat);

    if (this.active?.type === "PATROL" && inCombat && !kit.ctx.runtime.encounterReadout.bossPassive) {
      if (this.selector.decide(kit, dt)) this.startAttack();
    }

    if (this.active) {
      const next = this.active.update(kit, dt);
      if (next && next !== this.active.type) this.go(next);
    }

    kit.reapplyVuln();
    this.writeReadout(dt);
  }

  // ===========================================================================
  // Transitions
  // ===========================================================================

  private go(type: WeaverStateType): void {
    const next = this.states.get(type);
    if (!next) return;
    const prev = this.active;
    prev?.exit(this.kit);
    this.active = next;
    const ai = this.ai();
    if (ai) {
      ai.state = next.legacyName;
      ai.timeInState = 0;
    }
    if (type === "PATROL" && prev && prev.type !== "INTRO") this.selector.attackFinished(this.kit);
    next.enter(this.kit);
    this.publishLegacyState();
    this.kit.pushLog(`${this.kit.simTime.toFixed(2)} → ${type}`);
  }

  private startAttack(): void {
    const kind = this.kit.plan.kind;
    this.selector.attackStarted(kind, this.kit, true);
    if (kind === "SHOCKWAVE" && this.kit.plan.trigger === "GLANCE") this.selector.glanceCooldown = 4.0;
    this.go(ATTACK_STATE[kind]);
  }

  /** Cancel whatever the current state is doing (death, defeat, interrupt, purge). */
  private abort(outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    const kit = this.kit;
    this.active?.cancel?.(kit, outcome);
    if (kit.attackId >= 0) kit.endAttack(outcome);
    kit.resolveAllTelegraphs("CANCELLED");
    kit.releaseLanes();
    kit.reel(false, 0, 0, null);
  }

  // ===========================================================================
  // Encounter flow (WP3) and phases
  // ===========================================================================

  private followEncounter(): void {
    const enc = this.context.runtime.encounterReadout.state;
    if (enc === this.lastEnc) return;
    this.lastEnc = enc;
    if (this.dead && enc !== "INTRO") return;
    switch (enc) {
      case "INTRO":
        this.dead = false;
        this.abort("CANCELLED");
        this.go("INTRO");
        break;
      case "DEFEAT":
        if (this.active?.type !== "WRAP" && !this.dead) {
          this.abort("CANCELLED");
          this.go("WRAP");
        }
        break;
      case "DYING":
      case "SEVER":
      case "OUTRO":
        if (!this.dead) {
          this.dead = true;
          this.abort("CANCELLED");
          this.go("DYING");
        }
        break;
      case "RESULTS":
        if (this.active?.type !== "DYING" && this.active?.type !== "WRAP") {
          this.abort("CANCELLED");
          this.go("IDLE");
        }
        break;
      default:
        break;
    }
  }

  private derivedPhase(): 1 | 2 | 3 {
    const f = WEAVER_ENCOUNTER.PHASE_HP_FRAC;
    const h = this.kit.hpFrac;
    return h > f[1] ? 1 : h > f[2] ? 2 : 3;
  }

  private handlePhase(dt: number): void {
    const kit = this.kit;
    let target: 0 | 2 | 3 = 0;
    if (this.phaseEvent > kit.phase) target = this.phaseEvent;
    this.phaseEvent = 0;

    const derived = this.derivedPhase();
    if (!target && derived > kit.phase) {
      if (this.damageWindow > 0 || this.phaseGrace > 0) {
        // Crossed by damage: EncounterFlow (TD9) announces it; start it ourselves if it doesn't.
        this.phaseGrace += dt;
        if (this.phaseGrace >= WEAVER_MOTION.PHASE_EVENT_GRACE) target = derived as 2 | 3;
      } else {
        this.syncPhaseSilently();
      }
    }
    if (target) {
      this.phaseGrace = 0;
      this.enterPhaseShift(target);
    }

    if (kit.crescendo !== this.lastCrescendo) {
      this.lastCrescendo = kit.crescendo;
      this.selector.enterPhase(kit.phase, kit.crescendo, false);
    }
  }

  private syncPhaseSilently(): void {
    const kit = this.kit;
    kit.refresh();
    const d = this.derivedPhase();
    this.phaseGrace = 0;
    if (d === kit.phase) return;
    kit.phase = d;
    kit.resetVariantCycle(d);
    this.selector.enterPhase(d, kit.crescendo, false);
  }

  private enterPhaseShift(to: 2 | 3): void {
    const kit = this.kit;
    this.abort("CANCELLED");
    kit.phase = to;
    kit.resetVariantCycle(to);
    this.selector.enterPhase(to, false, true);
    this.selector.reaction = null;
    const ps = this.states.get("PHASE_SHIFT") as WeaverPhaseShiftState | undefined;
    if (ps) ps.target = to;
    this.go("PHASE_SHIFT");
  }

  // ===========================================================================
  // Reactions (03 §5.8)
  // ===========================================================================

  private handleReactions(): void {
    const kit = this.kit;
    const enc = kit.ctx.runtime.encounterReadout;
    const passive = enc.bossPassive || enc.state === "ONBOARD";
    const type = this.active?.type ?? "IDLE";

    let strike = this.strike;
    if (!this.strikeResolved && this.legacyDamage) strike = this.legacyCrit ? "CRIT" : "BODY";

    if (strike !== "NONE") {
      kit.firstHitLanded = true;
      if (kit.vuln === "INVULNERABLE") {
        kit.calloutBraced();
      } else {
        this.selector.hitLull = Math.max(this.selector.hitLull, WEAVER_ENCOUNTER.HIT_LULL_BOSS);
        if (kit.vuln === "ACTIVE") kit.playerImmune = WEAVER_MOTION.REBOUND_IMMUNITY;
        if (strike === "CRIT") this.onCrit(type);
        else this.onBody(type, passive);
      }
    }

    if (this.hurt) {
      this.selector.hurtLull = Math.max(this.selector.hurtLull, WEAVER_ENCOUNTER.HURT_LULL_BOSS);
    }

    if (this.whiff && kit.firstHitLanded && !passive && this.selector.punishCooldown <= 0 && kit.vuln !== "INVULNERABLE") {
      this.selector.punishCooldown = 3.0;
      this.selector.queueReaction(kit, "WHIFF_PUNISH", "PUNISH", WEAVER_MOTION.REACTION_EXPIRY.PUNISH);
    }

    if (this.glance) {
      if (kit.vuln === "INVULNERABLE") kit.calloutBraced();
      else if (!passive && type === "PATROL" && this.selector.glanceCooldown <= 0) {
        this.selector.queueReaction(kit, "SHOCKWAVE", "GLANCE", WEAVER_MOTION.REACTION_EXPIRY.GLANCE);
      }
    }
  }

  private onCrit(type: WeaverStateType): void {
    const kit = this.kit;
    const state = this.active;
    if (type === "STAGGER") {
      (state as WeaverStaggerState).refresh();
      return;
    }
    if (type === "EXPOSED") {
      const left = (state as WeaverExposedState).windowRemaining;
      kit.staggerResumeExposed = left;
      if (left <= 0 && kit.attackId >= 0) kit.endAttack("DONE");
      if (left <= 0) kit.releaseLanes();
      this.go("STAGGER");
      return;
    }
    if (kit.vuln === "WINDUP" && state?.interruptible) {
      this.abort("INTERRUPTED");
      kit.callout("INTERRUPT");
      kit.staggerResumeExposed = 0;
      this.go("STAGGER");
      return;
    }
    if (kit.vuln === "ACTIVE" && (type === "LUNGE" || type === "DROP_LINE")) {
      this.abort("PARRIED");
      kit.callout("PARRY");
      kit.staggerResumeExposed = 0;
      this.go("STAGGER");
      return;
    }
    if (type === "PATROL" || type === "FLINCH" || ((type === "AIMED_SHOT" || type === "FAN_SHOT" || type === "LUNGE") && kit.vuln === "OPEN")) {
      // Recoil / recover / patrol: the attack (if any) already did its job.
      if (kit.attackId >= 0) {
        kit.endAttack("DONE");
        kit.releaseLanes();
      }
      kit.staggerResumeExposed = 0;
      this.go("STAGGER");
    }
    // GATHER / WEB_RAIN / SHOCKWAVE wind-ups and active phases are not interrupted (damage still lands).
  }

  private onBody(type: WeaverStateType, passive: boolean): void {
    const kit = this.kit;
    if (type !== "PATROL") {
      this.squash();
      return;
    }
    const from = ENCOUNTER_DIFFICULTY[kit.difficulty].COUNTER_LUNGE_FROM;
    const canCounter =
      !passive &&
      from !== null &&
      kit.phase >= from &&
      this.selector.counterCooldown <= 0 &&
      kit.liveTelegraphCount() === 0 &&
      !kit.playerTrapped;
    if (canCounter) {
      const counter = kit.row().counterLunge;
      this.selector.counterCooldown = counter ? counter.cooldown : 6.0;
      kit.plan.kind = "COUNTER_LUNGE";
      kit.plan.trigger = "COUNTER";
      kit.plan.demo = false;
      this.startAttack();
      return;
    }
    this.go("FLINCH");
  }

  private squash(): void {
    const ai = this.ai();
    if (ai) {
      ai.damageShearIntensity = 1.0;
      ai.damageShearTime = 0.0;
    }
  }

  private clearInbox(): void {
    this.strike = "NONE";
    this.strikeResolved = false;
    this.legacyDamage = false;
    this.legacyCrit = false;
    this.glance = false;
    this.whiff = false;
    this.hurt = false;
  }

  private inCombat(): boolean {
    if (this.dead || !this.kit.playerAlive) return false;
    const s = this.context.runtime.encounterReadout.state;
    // TITLE: no EncounterFlow yet (pre-WP3) and the loop only ticks in a run.
    return s === "TITLE" || s === "PHASE" || s === "CRESCENDO" || s === "ONBOARD";
  }

  // ===========================================================================
  // Run reset
  // ===========================================================================

  private resetRun(): void {
    this.resetPending = false;
    const kit = this.kit;
    this.active?.exit(kit);
    this.active = null;
    kit.resetRun();
    this.selector.reset();
    this.dead = false;
    this.weaverDied = false;
    this.playerDied = false;
    this.phaseEvent = 0;
    this.phaseGrace = 0;
    this.damageWindow = 0;
    this.lastCrescendo = false;
    this.clearInbox();
    kit.refresh();
    kit.phase = this.derivedPhase();
    this.selector.enterPhase(kit.phase, false, false);
    const ai = this.ai();
    if (ai) {
      ai.allowFall = false;
      ai.isThrusting = false;
    }
    this.lastEnc = this.context.runtime.encounterReadout.state;
    if (this.lastEnc === "INTRO") this.go("INTRO");
    else {
      if (Math.abs(kit.wy - WEAVER_MOTION.CEILING_Y) > 3) kit.teleport(0, WEAVER_MOTION.CEILING_Y);
      this.go("PATROL");
    }
  }

  // ===========================================================================
  // Readout and legacy mirrors
  // ===========================================================================

  private writeReadout(dt: number): void {
    const kit = this.kit;
    const r = this.context.runtime.weaverReadout;
    r.hp = kit.hp;
    r.maxHp = kit.maxHp;
    r.hpFrac = kit.hpFrac;
    r.phase = kit.phase;
    r.crescendo = kit.crescendo;
    r.vuln = kit.vuln;
    r.vulnRemaining = kit.vulnRemaining;
    r.vulnDuration = kit.vulnDuration;
    r.visualState = kit.visual;
    r.telegraph = kit.telegraphKind;
    r.attack = kit.attackKind;
    r.x = kit.wx;
    r.y = kit.wy;
    r.vx = kit.wvx;
    r.vy = kit.wvy;
    r.spinneretX = kit.spinX;
    r.spinneretY = kit.spinY;
    const ai = this.ai();
    if (ai) ai.timeInState += dt;
    if (kit.visual !== this.lastVisual) this.publishLegacyState();
  }

  private publishLegacyState(): void {
    if (!this.active) return;
    this.lastVisual = this.kit.visual;
    this.context.broker.publish(GameEvent.WEAVER_STATE_CHANGE, {
      state: DISPLAY[this.active.type],
      hue: palHex(hueToken(this.kit.visual))
    });
  }

  private ai(): WeaverAIComponent | undefined {
    return this.context.stores.get<WeaverAIComponent>("weaverAI").get(this.context.refs.weaver);
  }

  /** Debug overlay accessor. */
  public get stateName(): string {
    return this.active?.type ?? "-";
  }

  public dispose(): void {
    this.tracker.clear();
  }
}
