/**
 * Authored wave cards (03 §7.5, `PACING.WAVES`). The director draws the next
 * card from a shuffled per-phase bag (never the same card twice in a row,
 * per-card cooldowns, unlock by phaseProgress) and expands it into spawn
 * orders: one per entity, each with its own delay. Orders resolve their wall
 * and lane when their warning starts (so they track the player's side).
 * Preallocated; draws use the seeded stream "pacing.waves" (T9).
 */
import { PACING, PACING_RUNTIME } from "../../core/engine/ArenaConfig";
import { rng } from "../../core/utils/SeededRng";

export type WaveCardId = keyof typeof PACING.WAVES;

/** How an order picks its wall (climbers) or side (grubs). */
export type SideRule = "PLAYER" | "OTHER" | "LEFT" | "RIGHT" | "PLAYER_60" | "ANY" | "BOSS_OPPOSITE" | "SAME_AS_PREV" | "OPPOSITE_PREV";
/** Grub spike rule. */
export type SpikeRule = "NONE" | "TOWARD_CENTRE_OR_WALL" | "TOWARD_CENTRE" | "TOWARD_WALL";
/** Grub lane rule. */
export type LaneRule = "OUTER_6_9" | "CENTRE" | "ANY" | "SAME_AS_PREV" | "FAR_FROM_PREV";

export interface SpawnOrder {
  active: boolean;
  card: WaveCardId;
  kind: "CLIMBER" | "GRUB";
  /** Sim time at which the order's warning may start. */
  at: number;
  side: SideRule;
  spike: SpikeRule;
  lane: LaneRule;
  /** Extra spawn depth below the edge (pincer offset), u. */
  yOffset: number;
  /** Group id: orders of one card share it (SAME_AS_PREV / OPPOSITE_PREV refer to the previous order of the group). */
  group: number;
  /** Index within the group. */
  index: number;
  /** Resolved at warning start. */
  wall: -1 | 0 | 1;
  laneX: number;
  spikedSide: "NONE" | "LEFT" | "RIGHT";
  /** Warning state. */
  warningId: number;
  warningAt: number;
  /** Ledger entry key (= warningId) once charged. */
  charged: boolean;
  /** First-ever climber of the profile/run: opposite wall + tip. */
  firstClimber: boolean;
}

const RNG = rng("pacing.waves");

export class WaveCatalog {
  private readonly bag: WaveCardId[] = [];
  private last: WaveCardId | null = null;
  private bagPhase = 0;
  private readonly lastUsed = new Map<WaveCardId, number>();
  private readonly cards = Object.keys(PACING.WAVES) as WaveCardId[];

  public reset(): void {
    this.bag.length = 0;
    this.last = null;
    this.bagPhase = 0;
    this.lastUsed.clear();
  }

  private refill(phase: number): void {
    this.bag.length = 0;
    for (let i = 0; i < this.cards.length; i++) {
      const id = this.cards[i];
      if (PACING.WAVES[id].phase === phase) this.bag.push(id);
    }
    RNG.shuffle(this.bag);
    if (this.bag.length > 1 && this.bag[this.bag.length - 1] === this.last) {
      const tmp = this.bag[0];
      this.bag[0] = this.bag[this.bag.length - 1];
      this.bag[this.bag.length - 1] = tmp;
    }
    this.bagPhase = phase;
  }

  /**
   * The next card that is unlocked, off cooldown, not a repeat and passes
   * `fits(card)` (budget, caps). Draws from the end of the bag; a card that
   * does not fit stays in the bag for a later draw.
   */
  public draw(phase: number, progress: number, now: number, fits: (card: WaveCardId) => boolean): WaveCardId | null {
    if (this.bagPhase !== phase || this.bag.length === 0) this.refill(phase);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = this.bag.length - 1; i >= 0; i--) {
        const id = this.bag[i];
        const w = PACING.WAVES[id];
        // No card twice in a row, unless it is the only one that can play (pass 1).
        if (pass === 0 && id === this.last) continue;
        if (progress < w.unlock) continue;
        const used = this.lastUsed.get(id);
        if (used !== undefined && now - used < w.cooldown) continue;
        if (!fits(id)) continue;
        this.bag.splice(i, 1);
        this.last = id;
        this.lastUsed.set(id, now);
        return id;
      }
      // Everything left in the bag is blocked: refill once and try again.
      if (pass === 0 && this.bag.length !== this.countPhase(phase)) this.refill(phase);
    }
    return null;
  }

  private countPhase(phase: number): number {
    let n = 0;
    for (let i = 0; i < this.cards.length; i++) if (PACING.WAVES[this.cards[i]].phase === phase) n++;
    return n;
  }

  /** Total threat cost of a card (03 §7.5). */
  public static cost(card: WaveCardId): number {
    return PACING.WAVES[card].cost;
  }

  /** Armed (damaging) entities a card adds. */
  public static armedCount(card: WaveCardId): number {
    switch (card) {
      case "P1-PERCH":
      case "P1-PERCH2":
        return 0;
      case "P2-STAGGER":
      case "P3-PINCER":
      case "P3-SPIKEPAIR":
      case "P3-GAUNTLET":
        return 2;
      default:
        return 1;
    }
  }

  /** Expands a card into orders written into free slots of `orders`. Returns the number written. */
  public static expand(card: WaveCardId, now: number, group: number, orders: SpawnOrder[], firstClimberPending: boolean): number {
    let n = 0;
    const put = (
      kind: "CLIMBER" | "GRUB",
      delay: number,
      side: SideRule,
      spike: SpikeRule,
      lane: LaneRule,
      yOffset = 0
    ): void => {
      for (let i = 0; i < orders.length; i++) {
        const o = orders[i];
        if (o.active) continue;
        o.active = true;
        o.card = card;
        o.kind = kind;
        o.at = now + delay;
        o.side = side;
        o.spike = spike;
        o.lane = lane;
        o.yOffset = yOffset;
        o.group = group;
        o.index = n;
        o.wall = 0;
        o.laneX = Number.NaN;
        o.spikedSide = "NONE";
        o.warningId = -1;
        o.warningAt = 0;
        o.charged = false;
        o.firstClimber = false;
        n++;
        return;
      }
    };
    const W = PACING.WAVES;
    switch (card) {
      case "P1-PERCH":
        put("GRUB", 0, "BOSS_OPPOSITE", "NONE", "OUTER_6_9");
        break;
      case "P1-PERCH2":
        put("GRUB", 0, "ANY", "NONE", "ANY");
        put("GRUB", 2.0, "OPPOSITE_PREV", "NONE", "ANY");
        break;
      case "P1-CLIMB":
        put("CLIMBER", 0, firstClimberPending ? "OTHER" : "PLAYER_60", "NONE", "ANY");
        if (firstClimberPending) {
          for (let i = orders.length - 1; i >= 0; i--) {
            if (orders[i].active && orders[i].group === group) {
              orders[i].firstClimber = true;
              break;
            }
          }
        }
        break;
      case "P2-CLIMB":
      case "P3-CLIMB":
        put("CLIMBER", 0, card === "P2-CLIMB" ? "PLAYER" : "PLAYER_60", "NONE", "ANY");
        break;
      case "P2-STAGGER":
        put("CLIMBER", 0, "LEFT", "NONE", "ANY");
        put("CLIMBER", W["P2-STAGGER"].delay, "RIGHT", "NONE", "ANY");
        break;
      case "P2-SPIKEGRUB":
        put("GRUB", 0, "ANY", "TOWARD_CENTRE_OR_WALL", "ANY");
        break;
      case "P2-ESCAPE":
        put("GRUB", 0, "ANY", "NONE", "CENTRE");
        put("CLIMBER", W["P2-ESCAPE"].delay, "PLAYER", "NONE", "ANY");
        break;
      case "P3-PINCER":
        put("CLIMBER", 0, "LEFT", "NONE", "ANY");
        put("CLIMBER", 0, "RIGHT", "NONE", "ANY", W["P3-PINCER"].yOffset);
        break;
      case "P3-SPIKEPAIR":
        put("GRUB", 0, "ANY", "TOWARD_CENTRE_OR_WALL", "ANY");
        put("GRUB", 0.4, "ANY", "TOWARD_CENTRE_OR_WALL", "FAR_FROM_PREV");
        break;
      case "P3-GAUNTLET": {
        const iv = W["P3-GAUNTLET"].interval;
        put("GRUB", 0, "ANY", "TOWARD_CENTRE_OR_WALL", "ANY");
        put("GRUB", iv, "ANY", "NONE", "SAME_AS_PREV");
        put("GRUB", iv * 2, "ANY", "TOWARD_CENTRE_OR_WALL", "SAME_AS_PREV");
        break;
      }
    }
    return n;
  }

  /** Seeded coin for side / spike choices. */
  public static chance(p: number): boolean {
    return RNG.chance(p);
  }

  public static pickIndex(n: number): number {
    return Math.min(n - 1, Math.floor(RNG.next() * n));
  }

  /** Preallocates the order pool. */
  public static createOrders(): SpawnOrder[] {
    const out: SpawnOrder[] = [];
    for (let i = 0; i < PACING_RUNTIME.POOL.ORDERS; i++) {
      out.push({
        active: false,
        card: "P1-PERCH",
        kind: "GRUB",
        at: 0,
        side: "ANY",
        spike: "NONE",
        lane: "ANY",
        yOffset: 0,
        group: 0,
        index: 0,
        wall: 0,
        laneX: Number.NaN,
        spikedSide: "NONE",
        warningId: -1,
        warningAt: 0,
        charged: false,
        firstClimber: false
      });
    }
    return out;
  }
}
