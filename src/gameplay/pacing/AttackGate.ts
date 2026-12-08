/**
 * The attack gate (03 §7.1 item 8, §7.3, §7.8). WP2's selector asks before
 * every boss attack: `canStartAttack(kind, cost, out)`.
 *
 * Order of rules:
 * 1. Only in combat (PHASE / CRESCENDO). Intro, passive onboarding and set
 *    pieces answer WAIT (demos run from ENCOUNTER_BEAT, not through here).
 * 2. Safety, never overridden: player TRAPPED (until escape + 1.5 s), FRAY
 *    stagger, the first 1.0 s of hurt i-frames, the 2.0 s hurt lull, the
 *    1.2 s hit lull, the post-transition first-telegraph time.
 * 3. One boss telegraph live at a time (a FAN is one telegraph).
 * 4. A lunge / drop line may not target a wall where a climber entered less
 *    than CLIMBER_PRESEEN s ago.
 * 5. Reactions (whiff punish, counter-lunge, shockwave) skip the budget.
 * 6. 0.8 s between any two threat starts.
 * 7. Budget: GO if ledger + cost ≤ budget; else WAIT (freezing new spawn
 *    warnings) up to ATTACK_WAIT_MAX, then GO_AND_CLEAR; the overdue rule
 *    (no damaging attack for MAX_IDLE) also answers GO_AND_CLEAR.
 * Zero allocation: writes into `out`.
 */
import type { AttackGateAnswer, IAttackGate, WeaverAttackKind } from "../../contracts/IServices";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { AttackStateComponent } from "../../core/ecs/components/player/AttackStateComponent";
import { PACING, PACING_RUNTIME } from "../../core/engine/ArenaConfig";
import type { SpikeBugSystem } from "../player/SpikeBugSystem";
import { isReaction, type PacingDirector } from "./PacingDirector";

export class AttackGate implements IAttackGate {
  /** Last verdict (debug overlay). */
  public lastVerdict: AttackGateAnswer["verdict"] = "GO";
  public lastReason = "";
  public lastKind: WeaverAttackKind | null = null;

  constructor(
    private readonly context: SystemContext,
    private readonly director: PacingDirector,
    private readonly climbers: SpikeBugSystem
  ) {}

  private answer(out: AttackGateAnswer, verdict: AttackGateAnswer["verdict"], wait: number, reason: string, kind: WeaverAttackKind): AttackGateAnswer {
    out.verdict = verdict;
    out.wait = verdict === "WAIT" ? Math.max(PACING_RUNTIME.BLOCKED_WAIT * 0.2, wait) : 0;
    this.lastVerdict = verdict;
    this.lastReason = reason;
    this.lastKind = kind;
    return out;
  }

  public canStartAttack(kind: WeaverAttackKind, cost: number, out: AttackGateAnswer): AttackGateAnswer {
    const d = this.director;
    const er = this.context.runtime.encounterReadout;
    const now = this.context.runtime.clock.simTime;
    const BW = PACING_RUNTIME.BLOCKED_WAIT;

    if (er.state !== "PHASE" && er.state !== "CRESCENDO") return this.answer(out, "WAIT", BW, er.state, kind);

    // Safety rules (never overridden by overdue or a long wait).
    if (d.playerTrapped || now < d.trapUntil) return this.answer(out, "WAIT", Math.max(BW, d.trapUntil - now), "trapped", kind);
    const attack = this.context.stores.get<AttackStateComponent>("attackState")?.get(this.context.refs.player);
    if (attack && attack.phase === "FRAY") return this.answer(out, "WAIT", BW, "fray", kind);
    if (now < d.iframeGraceUntil) return this.answer(out, "WAIT", d.iframeGraceUntil - now, "i-frames", kind);
    if (now < d.hurtNoTelegraphUntil) return this.answer(out, "WAIT", d.hurtNoTelegraphUntil - now, "hurt lull", kind);
    if (now < d.hitLullUntil) return this.answer(out, "WAIT", d.hitLullUntil - now, "hit lull", kind);
    if (now < d.firstTelegraphAt) return this.answer(out, "WAIT", d.firstTelegraphAt - now, "relax", kind);
    if (d.ledger.bossLive()) return this.answer(out, "WAIT", BW, "telegraph live", kind);

    if (kind === "DROP_LINE" || kind === "LUNGE" || kind === "LUNGE2" || kind === "COUNTER_LUNGE") {
      if (this.climbers.countFreshOnWall(d.playerSide, PACING.CLIMBER_PRESEEN) > 0) {
        return this.answer(out, "WAIT", BW, "fresh climber", kind);
      }
    }

    if (isReaction(kind)) return this.answer(out, "GO", 0, "reaction", kind);

    const sinceThreat = now - d.lastThreatStartAt;
    if (sinceThreat < PACING.MIN_THREAT_GAP) return this.answer(out, "WAIT", PACING.MIN_THREAT_GAP - sinceThreat, "threat gap", kind);

    if (d.ledger.total + cost <= d.budget) {
      d.gateWaitingSince = Number.NaN;
      return this.answer(out, "GO", 0, "budget", kind);
    }

    // Over budget: wait (spawn warnings freeze meanwhile), then force it through.
    if (Number.isNaN(d.gateWaitingSince) || now - d.gateLastAskAt > 0.5) d.gateWaitingSince = now;
    d.gateLastAskAt = now;
    d.spawnFreezeUntil = now + 0.1;
    const waited = now - d.gateWaitingSince;
    const overdue = now - d.lastDamagingAttackAt >= d.maxIdle();
    if (overdue || waited >= PACING.ATTACK_WAIT_MAX) {
      d.gateWaitingSince = Number.NaN;
      d.clearRoom(cost);
      return this.answer(out, "GO_AND_CLEAR", 0, overdue ? "overdue" : "waited", kind);
    }
    return this.answer(out, "WAIT", Math.min(PACING.ATTACK_WAIT_MAX - waited, PACING.ATTACK_WAIT_MAX), "over budget", kind);
  }
}
