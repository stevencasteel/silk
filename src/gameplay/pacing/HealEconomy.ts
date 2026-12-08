/**
 * Heal economy (03 §8). Decides when a lantern mite may enter and which
 * kind; HealthBugSystem executes (movement, strike pops, orbs).
 *
 * - Max alive 1; never at full HP; first lantern ≥ FIRST_AFTER s after CONTROL.
 * - Base interval per phase after the last lantern resolved; none in P3b.
 * - Heal cap per phase (HP from lanterns) + difficulty HEAL_CAP_ADD.
 * - Caged share per phase.
 * - Mercy: HP ≤ 2, none alive, none spawned for NO_LANTERN_FOR s → spawn
 *   when the current breather ends (≤ MAX_DELAY s), plain, in the free lane
 *   nearest the player's wall; ignores the interval; counts toward the cap,
 *   and may exceed it by 1 at HP 1 (once per phase).
 * - Transition gifts: one plain lantern at the GIFT beat if HP < max, outside
 *   every cap (Story heals STORY_GIFT_HP).
 */
import { ENCOUNTER_DIFFICULTY, HEAL_ECONOMY } from "../../core/engine/ArenaConfig";
import type { Difficulty } from "../../core/config/settings";
import type { LanternKind } from "../../core/ecs/components/hazards/HazardComponents";
import type { LanternListener } from "../player/HealthBugSystem";
import { rng } from "../../core/utils/SeededRng";

const RNG = rng("pacing.heal");

export interface HealRequest {
  kind: LanternKind;
  caged: boolean;
  /** Extra HP on a strike pop (Story gift). */
  bonus: number;
  /** Prefer the lane nearest the player's wall (mercy, gift). */
  nearPlayerWall: boolean;
}

export class HealEconomy implements LanternListener {
  /** Sim time before which no NORMAL lantern may spawn (CONTROL + FIRST_AFTER). */
  private firstAt = Infinity;
  private lastResolvedAt = -Infinity;
  private lastSpawnAt = -Infinity;
  private healedThisPhase = 0;
  private mercyOverflowUsed = false;
  private mercyPendingSince = Number.NaN;
  private phase: 1 | 2 | 3 = 1;
  private alive = 0;
  private aliveGift = 0;
  private now = 0;
  /** Diagnostics for `?pacingdebug`. */
  public lastReason = "";
  public readonly request: HealRequest = { kind: "NORMAL", caged: false, bonus: 0, nearPlayerWall: false };

  public reset(): void {
    this.firstAt = Infinity;
    this.lastResolvedAt = -Infinity;
    this.lastSpawnAt = -Infinity;
    this.healedThisPhase = 0;
    this.mercyOverflowUsed = false;
    this.mercyPendingSince = Number.NaN;
    this.phase = 1;
    this.alive = 0;
    this.aliveGift = 0;
  }

  /** CONTROL beat (or checkpoint control). */
  public onControl(now: number): void {
    this.firstAt = now + HEAL_ECONOMY.FIRST_AFTER;
  }

  public onPhase(phase: 1 | 2 | 3): void {
    if (phase !== this.phase) {
      this.phase = phase;
      this.healedThisPhase = 0;
      this.mercyOverflowUsed = false;
    }
  }

  public setNow(now: number): void {
    this.now = now;
  }

  public get aliveCount(): number {
    return this.alive;
  }

  private cap(difficulty: Difficulty): number {
    return Math.max(0, HEAL_ECONOMY.CAP_PER_PHASE[this.phase - 1] + ENCOUNTER_DIFFICULTY[difficulty].HEAL_CAP_ADD);
  }

  /**
   * The next lantern to spawn now, or null. `breatherEnds` is the sim time the
   * current breather ends (≤ now when none). `hueBusy` is governor rule 8.
   */
  public next(
    now: number,
    hp: number,
    maxHp: number,
    difficulty: Difficulty,
    crescendo: boolean,
    breatherEnds: number,
    hueBusy: boolean,
    spawnsAllowed: boolean
  ): HealRequest | null {
    this.now = now;
    if (hp <= 0 || hp >= maxHp || crescendo || !spawnsAllowed) {
      this.mercyPendingSince = Number.NaN;
      this.lastReason = hp >= maxHp ? "full HP" : crescendo ? "P3b" : "blocked";
      return null;
    }
    if (this.alive >= HEAL_ECONOMY.MAX_ALIVE) {
      this.lastReason = "one alive";
      return null;
    }
    const cap = this.cap(difficulty);
    const M = HEAL_ECONOMY.MERCY;

    // Mercy (03 §8.2).
    if (hp <= M.HP_AT_OR_BELOW && this.alive === 0 && now - this.lastSpawnAt >= M.NO_LANTERN_FOR) {
      if (Number.isNaN(this.mercyPendingSince)) this.mercyPendingSince = now;
      const overflow = hp === 1 && !this.mercyOverflowUsed ? M.CAP_OVERFLOW_AT_1HP : 0;
      const waited = now - this.mercyPendingSince;
      if (this.healedThisPhase < cap + overflow && (now >= breatherEnds || waited >= M.MAX_DELAY)) {
        if (this.healedThisPhase >= cap) this.mercyOverflowUsed = true;
        this.mercyPendingSince = Number.NaN;
        this.lastReason = "mercy";
        return this.fill("MERCY", false, 0, true);
      }
      this.lastReason = "mercy pending";
      return null;
    }
    this.mercyPendingSince = Number.NaN;

    if (now < this.firstAt) {
      this.lastReason = "before first";
      return null;
    }
    if (now - this.lastResolvedAt < HEAL_ECONOMY.INTERVAL[this.phase - 1]) {
      this.lastReason = "interval";
      return null;
    }
    if (this.healedThisPhase >= cap) {
      this.lastReason = "phase cap";
      return null;
    }
    if (hueBusy || now < breatherEnds) {
      this.lastReason = hueBusy ? "hue budget" : "breather";
      return null;
    }
    const caged = RNG.chance(HEAL_ECONOMY.CAGED_CHANCE[this.phase - 1]);
    this.lastReason = caged ? "caged" : "normal";
    return this.fill("NORMAL", caged, 0, false);
  }

  /** Transition gift (03 §8.3): only if HP < max; outside every cap. */
  public gift(hp: number, maxHp: number, difficulty: Difficulty): HealRequest | null {
    if (!HEAL_ECONOMY.TRANSITION_GIFT || hp <= 0 || hp >= maxHp) return null;
    // Never more than MAX_ALIVE (1) lanterns: a lantern already in play is the gift.
    if (this.alive >= HEAL_ECONOMY.MAX_ALIVE) return null;
    const bonus = difficulty === "STORY" ? HEAL_ECONOMY.STORY_GIFT_HP - HEAL_ECONOMY.PER_POP : 0;
    return this.fill("GIFT", false, bonus, true);
  }

  private fill(kind: LanternKind, caged: boolean, bonus: number, near: boolean): HealRequest {
    this.request.kind = kind;
    this.request.caged = caged;
    this.request.bonus = bonus;
    this.request.nearPlayerWall = near;
    return this.request;
  }

  /** The director confirms a spawn happened. */
  public spawned(kind: LanternKind): void {
    this.alive++;
    if (kind === "GIFT") this.aliveGift++;
    this.lastSpawnAt = this.now;
  }

  // LanternListener (HealthBugSystem)
  public lanternResolved(_id: number, kind: LanternKind, healAmount: number): void {
    this.alive = Math.max(0, this.alive - 1);
    if (kind === "GIFT") this.aliveGift = Math.max(0, this.aliveGift - 1);
    else this.healedThisPhase += healAmount;
    this.lastResolvedAt = this.now;
  }

  /** For `?pacingdebug`. */
  public describe(difficulty: Difficulty): string {
    return `heal ${this.healedThisPhase}/${this.cap(difficulty)} alive ${this.alive} · ${this.lastReason}`;
  }
}
