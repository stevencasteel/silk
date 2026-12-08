/**
 * WeaverAttackSelector (03 §5.10; owner WP2).
 *
 * The Weaver plays authored phrases (short slot patterns) drawn from a
 * per-phase deck with a seeded bag, so players learn rhythms instead of
 * dodging dice rolls:
 *
 * - slots start `gap` seconds after the previous attack *and its punish
 *   window* ended; REST waits 2 × gap; attacks never overlap;
 * - no phrase twice in a row, each at most once per bag (refilled when empty);
 * - minimum spacings (DROP 16/12/10 s, RAIN 18 s, GATHER 20 s) override the bag;
 * - unlocks by phase progress (P1-b at 0.25, P2-d at 0.5); first phrase of P2/P3 is forced (just demoed);
 * - overdue: no damaging attack for MAX_IDLE 8/6/5 s → the next slot starts now, whatever the gap or the gate;
 * - lulls: a boss hit adds 1.0 s, a player hurt 2.0 s before the next telegraph;
 * - reactions (punish shot, glance/proximity shockwave) pre-empt the next slot; the phrase resumes after.
 *
 * Fairness the selector enforces itself (03 §7.8): never aim at a TRAPPED
 * player, in FRAY stagger, or (GATHER) within 1.5 s of a web escape; shots
 * need 12 u of range. The PacingDirector's gate (WP3) answers budget questions.
 *
 * Allocation-free per tick: bags are preallocated arrays of phrase ids.
 */
import { rng } from "../../core/utils/SeededRng";
import { WEAVER_ATTACKS, WEAVER_DECKS, WEAVER_ATTACK_FLAGS, WEAVER_MOTION } from "../../core/config/weaverAttacks";
import { WEAVER_ENCOUNTER, WEAVER_PHASES } from "../../core/config/encounter";
import type { AttackGateAnswer, WeaverAttackKind } from "../../contracts/IServices";
import type { WeaverKit, AttackTrigger } from "./WeaverKit";

export type DeckSlot = "SHOT" | "FAN3" | "FAN5" | "DROP" | "LUNGE" | "LUNGE2" | "RAIN" | "GATHER" | "REST";
type DeckId = "P1" | "P2" | "P3" | "P3B";

const RNG = rng("weaver.decks");

/** Threat cost (TP) charged to the PacingDirector (03 §7.3). */
export function attackCost(kind: WeaverAttackKind, phase: 1 | 2 | 3): number {
  const A = WEAVER_ATTACKS;
  switch (kind) {
    case "AIMED_SHOT": return A.AIMED_SHOT.COST.THORNWEB;
    case "WHIFF_PUNISH": return A.AIMED_SHOT.COST.THORNWEB;
    case "FAN3": return A.FAN3.COST;
    case "FAN5": return A.FAN5.COST;
    case "DROP_LINE": return A.DROP_LINE.COST[phase - 1];
    case "SHOCKWAVE": return A.SHOCKWAVE.COST;
    case "LUNGE": return A.LUNGE.COST.SINGLE;
    case "LUNGE2": return A.LUNGE.COST.DOUBLE;
    case "COUNTER_LUNGE": return A.LUNGE.COST.COUNTER;
    case "WEB_RAIN": return A.WEB_RAIN.COST;
    case "GATHER": return A.GATHER.COST;
    default: return 0;
  }
}

function slotKind(slot: DeckSlot): WeaverAttackKind | null {
  switch (slot) {
    case "SHOT": return "AIMED_SHOT";
    case "FAN3": return "FAN3";
    case "FAN5": return WEAVER_ATTACK_FLAGS.FAN5 ? "FAN5" : "FAN3";
    case "DROP": return "DROP_LINE";
    case "LUNGE": return "LUNGE";
    case "LUNGE2": return "LUNGE2";
    case "RAIN": return WEAVER_ATTACK_FLAGS.WEB_RAIN ? "WEB_RAIN" : "AIMED_SHOT";
    case "GATHER": return "GATHER";
    default: return null;
  }
}

function deckTable(deck: DeckId): Readonly<Record<string, readonly string[]>> {
  return WEAVER_DECKS[deck] as unknown as Readonly<Record<string, readonly string[]>>;
}

export class WeaverAttackSelector {
  // ---- deck state -------------------------------------------------------------
  private deck: DeckId = "P1";
  private readonly bag: string[] = [];
  private phrase: readonly string[] = [];
  private phraseId = "";
  private slotIndex = 0;
  private lastPhraseId = "";
  private forcedFirst: string | null = null;

  // ---- timing -------------------------------------------------------------------
  /** Seconds before the next slot may start (gap / REST). */
  public gapTimer = 0;
  public hitLull = 0;
  public hurtLull = 0;
  /** Sim time before which no telegraph may start (set-piece RELAX, 03 §6.2/6.3). */
  public holdUntil = 0;
  /** Seconds since the last damaging attack started (overdue rule). */
  public idle = 0;
  private rangeWait = 0;
  private lastDropAt = -1e9;
  private lastRainAt = -1e9;
  private lastGatherAt = -1e9;

  // ---- reactions ----------------------------------------------------------------
  public reaction: WeaverAttackKind | null = null;
  public reactionTrigger: AttackTrigger = "SLOT";
  private reactionExpire = 0;
  public punishCooldown = 0;
  public glanceCooldown = 0;
  public proximityCooldown = 0;
  public counterCooldown = 0;
  private proximityTime = 0;

  // ---- debug ----------------------------------------------------------------------
  public lastVerdict: AttackGateAnswer["verdict"] | "-" = "-";
  private readonly gateAnswer: AttackGateAnswer = { verdict: "GO", wait: 0 };

  public get currentPhrase(): string {
    return this.phraseId;
  }

  public get nextSlotName(): string {
    return this.slotIndex < this.phrase.length ? this.phrase[this.slotIndex] : "(draw)";
  }

  // ===========================================================================

  public reset(): void {
    this.deck = "P1";
    this.bag.length = 0;
    this.phrase = [];
    this.phraseId = "";
    this.slotIndex = 0;
    this.lastPhraseId = "";
    this.forcedFirst = null;
    this.gapTimer = WEAVER_PHASES[0].slotGap;
    this.hitLull = 0;
    this.hurtLull = 0;
    this.holdUntil = 0;
    this.idle = 0;
    this.rangeWait = 0;
    this.lastDropAt = -1e9;
    this.lastRainAt = -1e9;
    this.lastGatherAt = -1e9;
    this.reaction = null;
    this.punishCooldown = 0;
    this.glanceCooldown = 0;
    this.proximityCooldown = 0;
    this.counterCooldown = 0;
    this.proximityTime = 0;
    RNG.reset();
  }

  /** New phase (or crescendo): new deck, forced first phrase for P2/P3. */
  public enterPhase(phase: 1 | 2 | 3, crescendo: boolean, announced: boolean): void {
    const deck: DeckId = crescendo ? "P3B" : phase === 1 ? "P1" : phase === 2 ? "P2" : "P3";
    if (deck === this.deck && this.phrase.length > 0) return;
    this.deck = deck;
    this.bag.length = 0;
    this.phrase = [];
    this.phraseId = "";
    this.slotIndex = 0;
    this.forcedFirst = announced && !crescendo ? (phase === 2 ? WEAVER_DECKS.FIRST.P2 : phase === 3 ? WEAVER_DECKS.FIRST.P3 : null) : null;
    this.idle = 0;
  }

  public tick(dt: number, kit: WeaverKit, inCombat: boolean): void {
    if (this.gapTimer > 0) this.gapTimer -= dt;
    if (this.hitLull > 0) this.hitLull -= dt;
    if (this.hurtLull > 0) this.hurtLull -= dt;
    if (this.punishCooldown > 0) this.punishCooldown -= dt;
    if (this.glanceCooldown > 0) this.glanceCooldown -= dt;
    if (this.proximityCooldown > 0) this.proximityCooldown -= dt;
    if (this.counterCooldown > 0) this.counterCooldown -= dt;
    if (this.reaction && kit.simTime > this.reactionExpire) this.reaction = null;
    if (inCombat) this.idle += dt;

    // Time the player has camped inside the minimum shot range. Counted in
    // parallel with the slot gap so a camper is answered on the gap, not gap + wait.
    if (inCombat && Math.hypot(kit.px - kit.spinX, kit.py - kit.spinY) < WEAVER_ENCOUNTER.MIN_SHOT_RANGE) this.rangeWait += dt;
    else this.rangeWait = 0;

    // Proximity shockwave (03 E5): from P2, the player within 9 u of the body
    // for 1.0 s, outside any strike phase.
    const S = WEAVER_ATTACKS.SHOCKWAVE;
    const near = Math.hypot(kit.px - kit.wx, kit.py - kit.wy) <= S.PROX_RADIUS;
    if (inCombat && kit.phase >= S.PROX_FROM_PHASE && near && !kit.playerStriking && kit.playerAlive) {
      this.proximityTime += dt;
      if (this.proximityTime >= S.PROX_TIME && this.proximityCooldown <= 0) {
        this.queueReaction(kit, "SHOCKWAVE", "PROXIMITY", WEAVER_MOTION.REACTION_EXPIRY.PROXIMITY);
        this.proximityCooldown = S.PROX_COOLDOWN;
        this.proximityTime = 0;
      }
    } else {
      this.proximityTime = 0;
    }
  }

  public queueReaction(kit: WeaverKit, kind: WeaverAttackKind, trigger: AttackTrigger, expiry: number): void {
    this.reaction = kind;
    this.reactionTrigger = trigger;
    this.reactionExpire = kit.simTime + expiry;
  }

  /** The brain finished an attack and its punish window: the gap starts now. */
  public attackFinished(kit: WeaverKit): void {
    this.gapTimer = Math.max(this.gapTimer, kit.slotGap());
  }

  public attackStarted(kind: WeaverAttackKind, kit: WeaverKit, damaging: boolean): void {
    if (damaging) this.idle = 0;
    if (kind === "DROP_LINE") this.lastDropAt = kit.simTime;
    else if (kind === "WEB_RAIN") this.lastRainAt = kit.simTime;
    else if (kind === "GATHER") this.lastGatherAt = kit.simTime;
  }

  public overdue(kit: WeaverKit): boolean {
    return this.idle >= kit.row().maxIdle;
  }

  /**
   * Called every PATROL tick. Fills `kit.plan` and returns true when an attack
   * should start now; false to keep patrolling.
   */
  public decide(kit: WeaverKit): boolean {
    // Fairness blockers that even the overdue rule respects.
    if (!kit.playerAlive || kit.playerTrapped) return false;
    if (kit.ctx.runtime.attackReadout.phase === "FRAY") return false;
    if (this.hurtLull > 0 || this.hitLull > 0) return false;
    if (kit.simTime < this.holdUntil) return false;
    if (kit.liveTelegraphCount() > 0) return false;

    // Reactions pre-empt the next slot (03 §5.8) and skip the budget check.
    if (this.reaction) {
      kit.plan.kind = this.reaction;
      kit.plan.trigger = this.reactionTrigger;
      kit.plan.demo = false;
      this.reaction = null;
      return true;
    }

    const overdue = this.overdue(kit);
    if (this.gapTimer > 0 && !overdue) return false;

    const slot = this.peekSlot(kit);
    if (slot === "REST") {
      this.advance();
      this.gapTimer = overdue ? 0 : kit.restGap();
      return false;
    }
    let kind = slotKind(slot as DeckSlot);
    if (!kind) {
      this.advance();
      return false;
    }

    // Minimum spacings can have been broken by time spent waiting: substitute a shot.
    kind = this.respectSpacing(kind, kit);

    if (kind === "GATHER" && kit.shots && kit.shots.isWebImmune()) return false;

    // Shots need 12 u of range; the sweep repositions first (03 §5.1).
    if (kind === "AIMED_SHOT" || kind === "FAN3" || kind === "FAN5") {
      const d = Math.hypot(kit.px - kit.spinX, kit.py - kit.spinY);
      if (d < WEAVER_ENCOUNTER.MIN_SHOT_RANGE) {
        if (this.rangeWait < WEAVER_MOTION.SHOT_RANGE_WAIT && !overdue) return false;
        this.rangeWait = 0;
        // Camping under the boss: the close-range answers are the plumb line,
        // else (WP2: so a dangling player is never ignored) the shudder.
        if (this.spacingOk("DROP_LINE", kit)) kind = "DROP_LINE";
        else if (d <= WEAVER_ATTACKS.SHOCKWAVE.PROX_RADIUS + 3 && this.glanceCooldown <= 0) kind = "SHOCKWAVE";
        else {
          this.advance();
          return false;
        }
      }
    }

    const cost = attackCost(kind, kit.phase);
    const answer = kit.ctx.services.attackGate.canStartAttack(kind, cost, this.gateAnswer);
    this.lastVerdict = answer.verdict;
    if (answer.verdict === "WAIT" && !overdue) return false;

    this.advance();
    kit.plan.kind = kind;
    kit.plan.trigger = "SLOT";
    kit.plan.demo = false;
    return true;
  }

  // ===========================================================================

  private respectSpacing(kind: WeaverAttackKind, kit: WeaverKit): WeaverAttackKind {
    return this.spacingOk(kind, kit) ? kind : "AIMED_SHOT";
  }

  private spacingOk(kind: WeaverAttackKind, kit: WeaverKit): boolean {
    const t = kit.simTime;
    if (kind === "DROP_LINE") return t - this.lastDropAt >= kit.row().dropMinGap;
    if (kind === "WEB_RAIN") return t - this.lastRainAt >= WEAVER_ATTACKS.WEB_RAIN.MIN_GAP_S;
    if (kind === "GATHER") return t - this.lastGatherAt >= WEAVER_ATTACKS.GATHER.MIN_GAP_S;
    return true;
  }

  private peekSlot(kit: WeaverKit): string {
    if (this.slotIndex >= this.phrase.length) this.drawPhrase(kit);
    return this.slotIndex < this.phrase.length ? this.phrase[this.slotIndex] : "SHOT";
  }

  private advance(): void {
    this.slotIndex++;
  }

  private drawPhrase(kit: WeaverKit): void {
    const table = deckTable(this.deck);
    if (this.forcedFirst && table[this.forcedFirst]) {
      this.setPhrase(this.forcedFirst, table);
      this.forcedFirst = null;
      return;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.bag.length === 0) this.refill(table);
      for (let i = 0; i < this.bag.length; i++) {
        const id = this.bag[i];
        if (this.phraseAllowed(id, table[id], kit)) {
          this.bag.splice(i, 1);
          this.setPhrase(id, table);
          return;
        }
      }
      this.bag.length = 0;
    }
    // Nothing fits (all spacings blocked): any phrase except the last; spacing substitutes shots.
    for (const id in table) {
      if (id !== this.lastPhraseId && this.unlocked(id, kit)) {
        this.setPhrase(id, table);
        return;
      }
    }
    for (const id in table) {
      this.setPhrase(id, table);
      return;
    }
  }

  private refill(table: Readonly<Record<string, readonly string[]>>): void {
    this.bag.length = 0;
    for (const id in table) {
      if (!WEAVER_ATTACK_FLAGS.WEB_RAIN && table[id].indexOf("RAIN") >= 0) continue;
      if (!WEAVER_ATTACK_FLAGS.FAN5 && table[id].indexOf("FAN5") >= 0) continue;
      this.bag.push(id);
    }
    RNG.shuffle(this.bag);
  }

  private phraseAllowed(id: string, slots: readonly string[], kit: WeaverKit): boolean {
    if (WEAVER_DECKS.BAG_NO_REPEAT && id === this.lastPhraseId) return false;
    if (!this.unlocked(id, kit)) return false;
    for (let i = 0; i < slots.length; i++) {
      const k = slotKind(slots[i] as DeckSlot);
      if (k && !this.spacingOk(k, kit)) return false;
    }
    return true;
  }

  private unlocked(id: string, kit: WeaverKit): boolean {
    const unlock = (WEAVER_DECKS.UNLOCK as Readonly<Record<string, number>>)[id];
    if (unlock === undefined) return true;
    return this.phaseProgress(kit) >= unlock;
  }

  private setPhrase(id: string, table: Readonly<Record<string, readonly string[]>>): void {
    this.phraseId = id;
    this.phrase = table[id];
    this.slotIndex = 0;
    this.lastPhraseId = id;
  }

  /** 03 §7.2; the PacingDirector's value when it runs, else derived from HP. */
  public phaseProgress(kit: WeaverKit): number {
    const enc = kit.ctx.runtime.encounterReadout;
    if (enc.state !== "TITLE") return enc.phaseProgress;
    const f: readonly number[] = WEAVER_ENCOUNTER.PHASE_HP_FRAC;
    const entry = f[kit.phase - 1];
    const exit = kit.phase < 3 ? f[kit.phase] : 0;
    return Math.max(0, Math.min(1, (entry - kit.hpFrac) / Math.max(1e-6, entry - exit)));
  }
}
