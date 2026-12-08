import type { ISystem, IInitializable, IDisposable } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import type { CalloutId, CoachId } from "../../contracts/GameplayTypes";
import { TelegraphKind } from "../../contracts/Readouts";
import { ATTACK, ATTACK_TUTORIAL } from "../../core/config/attack";
import type { HealthBugComponent, HealthComponent, InputIntentComponent, TransformComponent } from "../../core/ecs/Components";
import type { AttackStateSystem } from "./attack/AttackStateSystem";

type FtStep = 0 | 1 | 2 | 3;

/**
 * "First Thread" onboarding and the just-in-time lessons (01 §11, 04 §7).
 * Gameplay owns the logic; the UI renders COACH_* (headline/body copy lives
 * in WP8's strings, keyed by CoachId) and the callout queue renders
 * CALLOUT_REQUESTED (TD18).
 *
 *   0 Reveal  1.0 s (not counted during the INTRO)            → 1
 *   1 GRIP    COACH FT_GRIP (blocking), repeats once after 8 s → ATTACK_GRIPPED → 2
 *   2 DRAW    COACH FT_DRAW (blocking)                         → READY → 3 (DROP: TOO_EARLY, stays 2)
 *   3 LOOSE   COACH FT_LOOSE (blocking) + callout READY         → ATTACK_LOOSED; the first
 *             strike is guaranteed (+1.0 body radius, full lead) → FIRST_HIT, DONE
 *
 * First STRAINED of the profile: ONBOARD_STRAIN slow-mo (0.4×, 0.6 s real)
 * + COACH FT_STRAIN. Teaching callouts (READY, LET_GO, AIM_TIP, HOP_TIP) are
 * published every time; retirement is the UI's (TD8). "Tutorial tips: Off"
 * silences coach cards, never the First Thread logic. Owner: WP1.
 */
export class TutorialSystem implements ISystem, IInitializable, IDisposable {
  readonly phase = SystemPhase.Gameplay;

  private ftActive = false;
  private step: FtStep = 0;
  private stepTime = 0;
  private gripRepeatDone = false;
  private sessionFtDone = false;
  private forceFirstThread = false;
  private runStarted = false;

  private coach: CoachId | null = null;
  private coachBlocking = false;
  private coachTime = 0;
  private readonly coachQueue: CoachId[] = [];
  private readonly sessionSeen = new Set<string>();

  private hits = 0;
  private strainedSeenSession = false;
  private chainTipShown = false;
  private reboundEndedAt = -1;
  private verbTime = 0;
  private lowHpTipShown = false;
  private readonly unsubscribes: Array<() => void> = [];

  constructor(
    private readonly context: SystemContext,
    private readonly controller: AttackStateSystem
  ) {}

  public init(): void {
    const b = this.context.broker;
    this.unsubscribes.push(
      b.subscribe(GameEvent.UI_START_RUN_REQUESTED, ({ forceFirstThread }) => {
        this.forceFirstThread = forceFirstThread;
      }),
      b.subscribe(GameEvent.GAME_STARTED, () => this.startRun()),
      b.subscribe(GameEvent.GAME_RESET, () => this.startRun()),
      b.subscribe(GameEvent.ATTACK_GRIPPED, () => this.onGrip()),
      b.subscribe(GameEvent.TENSION_STATE_CHANGED, ({ state, prev }) => this.onTension(state, prev)),
      b.subscribe(GameEvent.ATTACK_CANCELLED, ({ kind }) => this.onCancel(kind)),
      b.subscribe(GameEvent.ATTACK_LOOSED, () => this.onLoose()),
      b.subscribe(GameEvent.ATTACK_RESOLVED, ({ outcome }) => this.onResolved(outcome)),
      b.subscribe(GameEvent.TETHER_FRAYED, () => this.completeCoach("FT_STRAIN", "DONE")),
      b.subscribe(GameEvent.CHAIN_CHANGED, ({ chain, prev, reason }) => {
        if (reason !== "HIT" || chain <= prev) return;
        if (!this.chainTipShown) {
          this.chainTipShown = true;
          if (chain >= 1) this.requestTip("CHAIN_TIP");
        } else {
          this.completeCoach("CHAIN_TIP", "DONE");
        }
      }),
      b.subscribe(GameEvent.WEB_SHREDDED, () => this.completeCoach("SHRED_TIP", "DONE")),
      b.subscribe(GameEvent.PLAYER_HEALED, () => this.completeCoach("HEAL_TIP", "DONE")),
      b.subscribe(GameEvent.PLAYER_WEBBED, ({ x, y }) => this.onWebNear(x, y, true)),
      b.subscribe(GameEvent.PROJECTILE_IMPACT, ({ x, y, hitPlayer }) => this.onWebNear(x, y, !!hitPlayer)),
      b.subscribe(GameEvent.TELEGRAPH_STARTED, ({ kind }) => {
        if (kind !== TelegraphKind.AIMED_SHOT || this.ftActive) return;
        this.requestTip("THREAT_TIP");
        const p = this.context.runtime.attackReadout.phase;
        if (p === "DRAW" || p === "READY") this.requestTip("SHRED_TIP");
      }),
      b.subscribe(GameEvent.WEAVER_HEALTH_CHANGED, ({ hp, maxHp }) => {
        if (this.lowHpTipShown || maxHp <= 0 || hp <= 0) return;
        if (hp / maxHp <= ATTACK.WEAVER_LUNGE_ON_BODY_HIT_BELOW_HP) {
          this.lowHpTipShown = true;
          this.requestTip("LUNGE_TIP");
        }
      })
    );
  }

  public dispose(): void {
    for (const u of this.unsubscribes) u();
    this.unsubscribes.length = 0;
  }

  // ---------------------------------------------------------------------------
  // Run lifecycle
  // ---------------------------------------------------------------------------

  private startRun(): void {
    const profile = this.context.runtime.profile;
    if (this.coach) this.completeCoach(this.coach, "SKIPPED");
    this.coachQueue.length = 0;
    this.hits = 0;
    this.chainTipShown = false;
    this.reboundEndedAt = -1;
    this.verbTime = 0;
    this.lowHpTipShown = false;
    this.runStarted = true;
    this.ftActive = this.forceFirstThread || (!profile.firstThreadDone && !this.sessionFtDone);
    this.forceFirstThread = false;
    this.controller.firstThreadActive = this.ftActive;
    this.gripRepeatDone = false;
    this.setStep(0);
    // Legacy HUD calibration card (@deprecated: INT removes with UI_CALIBRATION_STEP_CHANGED).
    this.context.broker.publish(GameEvent.UI_CALIBRATION_STEP_CHANGED, { step: 0 });
  }

  private setStep(step: FtStep): void {
    this.step = step;
    this.stepTime = 0;
    this.context.broker.publish(GameEvent.TUTORIAL_STATE, { firstThread: this.ftActive ? "ACTIVE" : "DONE", step });
  }

  private finishFirstThread(): void {
    if (!this.ftActive) return;
    this.ftActive = false;
    this.sessionFtDone = true;
    this.controller.firstThreadActive = false;
    this.context.broker.publish(GameEvent.TUTORIAL_STATE, { firstThread: "DONE", step: 3 });
  }

  // ---------------------------------------------------------------------------
  // Event hooks
  // ---------------------------------------------------------------------------

  private onGrip(): void {
    if (this.ftActive && this.step === 1) {
      this.completeCoach("FT_GRIP", "DONE");
      this.setStep(2);
      this.requestCoach("FT_DRAW", true);
    }
    const n = this.controller.gripCount;
    if (!this.ftActive && n === ATTACK_TUTORIAL.CLIMB_TIP_GRIP) this.requestTip("CLIMB_TIP");
    if (n === ATTACK_TUTORIAL.BRACE_TIP_GRIP && this.controller.holdSet.lastDevice === "touch") this.requestTip("BRACE_TIP");
  }

  private onTension(state: string, prev: string): void {
    if (state === "READY" && prev !== "READY") {
      this.callout("READY");
      this.context.broker.publish(GameEvent.UI_CALIBRATION_STEP_CHANGED, { step: 1 });
      if (this.ftActive && this.step === 2) {
        this.completeCoach("FT_DRAW", "DONE");
        this.setStep(3);
        this.requestCoach("FT_LOOSE", true);
      }
    } else if (state === "STRAINED" && prev !== "STRAINED") {
      this.callout("LET_GO");
      const profile = this.context.runtime.profile;
      const seen = profile.seenFirstStrained || (profile.seenCoach["FT_STRAIN"] ?? 0) > 0 || this.strainedSeenSession;
      if (!seen) {
        this.strainedSeenSession = true;
        const s = ATTACK.ONBOARD_STRAIN_SLOWMO;
        this.context.services.hitStop.slowMo("ONBOARD_STRAIN", s.scale, s.realTime, ATTACK_TUTORIAL.ONBOARD_STRAIN_RAMP);
        this.requestCoach("FT_STRAIN", false);
      }
    } else if (state === "FREE" && prev === "REBOUND") {
      this.reboundEndedAt = this.context.runtime.clock.simTime;
    }
  }

  private onCancel(kind: "DROP" | "HOP" | "BLUR"): void {
    if (kind === "HOP") this.completeCoach("HOP_TIP", "DONE");
    if (kind === "DROP" && this.ftActive && this.step === 3) {
      // Released before the ring closed: back to "keep holding" (01 §11 step 2).
      this.completeCoach("FT_LOOSE", "SKIPPED");
      this.setStep(2);
      this.requestCoach("FT_DRAW", true);
    }
  }

  private onLoose(): void {
    this.completeCoach("FT_STRAIN", "DONE");
    this.completeCoach("RETICLE_TIP", "DONE");
    if (this.ftActive && this.step === 3) this.completeCoach("FT_LOOSE", "DONE");
  }

  private onResolved(outcome: "CRIT" | "BODY" | "MISS"): void {
    if (this.ftActive) {
      if (outcome !== "MISS") this.callout("FIRST_HIT");
      this.completeCoach("FT_LOOSE", "DONE");
      this.finishFirstThread();
    }
    if (outcome === "MISS") return;
    if (outcome === "CRIT") this.completeCoach("AIM_TIP", "DONE");
    this.hits++;
    if (this.hits === ATTACK_TUTORIAL.AIM_TIP_HITS) {
      this.callout("AIM_TIP");
      this.requestTip("AIM_TIP");
    }
  }

  private onWebNear(x: number, y: number, hitPlayer: boolean): void {
    if (this.ftActive) return;
    const r = this.context.runtime.attackReadout;
    const dx = x - r.cocoonX;
    const dy = y - r.cocoonY;
    if (!hitPlayer && dx * dx + dy * dy > ATTACK_TUTORIAL.HOP_TIP_NEAR * ATTACK_TUTORIAL.HOP_TIP_NEAR) return;
    if (this.seen("HOP_TIP")) return;
    this.callout("HOP_TIP");
    this.requestTip("HOP_TIP");
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

  public update(dt: number): void {
    if (!this.runStarted) return;
    const ctx = this.context;
    const intro = ctx.runtime.encounterReadout.state === "INTRO";

    if (this.ftActive) {
      if (!intro) this.stepTime += dt;
      if (this.step === 0 && this.stepTime >= ATTACK_TUTORIAL.REVEAL_TIME) {
        this.setStep(1);
        this.requestCoach("FT_GRIP", true);
      } else if (this.step === 1 && !this.gripRepeatDone && this.stepTime >= ATTACK_TUTORIAL.GRIP_IDLE_REPEAT) {
        this.gripRepeatDone = true;
        // The body repeats once, no nagging sound (04 §7.3): re-request the same card.
        this.publishCoach("FT_GRIP", true);
      }
    }

    // Coach timeouts (blocking First Thread cards never time out).
    if (this.coach) {
      this.coachTime += dt;
      const limit = ATTACK_TUTORIAL.COACH_TIMEOUT[this.coach];
      if (!this.coachBlocking && limit !== undefined && this.coachTime >= limit) this.completeCoach(this.coach, "TIMEOUT");
    }

    this.updateVerbTips(dt);
  }

  private updateVerbTips(dt: number): void {
    const ctx = this.context;
    const r = ctx.runtime.attackReadout;
    const input = ctx.stores.get<InputIntentComponent>("input").get(ctx.refs.player);
    const moving = !!input && Math.abs(input.y) > 0.1;

    if (this.coach === "CLIMB_TIP" || this.coach === "REEL_TIP") {
      const relevant = this.coach === "CLIMB_TIP" ? r.hud !== "NONE" : r.phase === "FREE";
      this.verbTime = relevant && moving ? this.verbTime + dt : this.verbTime;
      if (this.verbTime >= ATTACK_TUTORIAL.VERB_DONE_TIME) this.completeCoach(this.coach, "DONE");
    } else {
      this.verbTime = 0;
    }

    if (this.ftActive) return;

    // RETICLE_TIP: first READY whose prediction will land.
    if (r.phase === "READY" && (r.predicted === "BODY" || r.predicted === "CRIT")) this.requestTip("RETICLE_TIP");

    // REEL_TIP: FREE for 2 s after a REBOUND.
    if (this.reboundEndedAt >= 0) {
      if (r.phase !== "FREE") this.reboundEndedAt = -1;
      else if (ctx.runtime.clock.simTime - this.reboundEndedAt >= ATTACK_TUTORIAL.REEL_TIP_FREE_TIME) {
        this.reboundEndedAt = -1;
        this.requestTip("REEL_TIP");
      }
    }

    // HEAL_TIP: a lantern mite in the combat band while hurt.
    if (!this.seen("HEAL_TIP")) {
      const health = ctx.stores.get<HealthComponent>("health").get(ctx.refs.player);
      if (health && health.current < health.max) {
        const camY = this.controller.cameraY();
        const transforms = ctx.stores.get<TransformComponent>("transform");
        for (const [id] of ctx.stores.get<HealthBugComponent>("healthBug").entries()) {
          const t = transforms.get(id);
          if (t && Math.abs(t.y - camY) < ATTACK_TUTORIAL.HEAL_TIP_BAND) {
            this.requestTip("HEAL_TIP");
            break;
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Coach cards and callouts
  // ---------------------------------------------------------------------------

  private seen(id: CoachId): boolean {
    if (this.sessionSeen.has(id)) return true;
    return (this.context.runtime.profile.seenCoach[id] ?? 0) > 0;
  }

  /** A once-per-profile just-in-time lesson (queued behind the active card, cap 2). */
  private requestTip(id: CoachId): void {
    if (this.seen(id) || this.coach === id || this.coachQueue.includes(id)) return;
    this.sessionSeen.add(id);
    if (this.coach) {
      if (this.coachQueue.length >= ATTACK_TUTORIAL.COACH_QUEUE) this.coachQueue.shift();
      this.coachQueue.push(id);
      return;
    }
    this.requestCoach(id, false);
  }

  private requestCoach(id: CoachId, blocking: boolean): void {
    if (this.coach && this.coach !== id && blocking) {
      // First Thread cards preempt any tip.
      this.completeCoach(this.coach, "SKIPPED");
    }
    this.sessionSeen.add(id);
    this.coach = id;
    this.coachBlocking = blocking;
    this.coachTime = 0;
    this.verbTime = 0;
    this.publishCoach(id, blocking);
  }

  private publishCoach(id: CoachId, blocking: boolean): void {
    if (!this.context.runtime.settings.tutorialTips) return;
    this.context.broker.publish(GameEvent.COACH_REQUESTED, { id, blocking });
  }

  private completeCoach(id: CoachId, how: "DONE" | "TIMEOUT" | "SKIPPED"): void {
    if (this.coach !== id) {
      const i = this.coachQueue.indexOf(id);
      if (i >= 0 && how === "DONE") this.coachQueue.splice(i, 1);
      return;
    }
    this.coach = null;
    this.coachBlocking = false;
    if (this.context.runtime.settings.tutorialTips) {
      this.context.broker.publish(GameEvent.COACH_COMPLETED, { id, how });
    }
    const next = this.coachQueue.shift();
    if (next) this.requestCoach(next, false);
  }

  private callout(id: CalloutId): void {
    this.context.broker.publish(GameEvent.CALLOUT_REQUESTED, { id, anchor: "COCOON" });
  }
}
