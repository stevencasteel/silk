/**
 * Run statistics (04 §11.1). Accumulates from gameplay events and publishes
 * RUN_SUMMARY just before the results screen (on GAME_WIN / GAME_OVER).
 * Time is sim time while the run is live (excludes pause and hit-stop).
 */
import type { ISystem, IUpdateable, IInitializable, IDisposable } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { RunStats, TopFailure } from "../../contracts/GameplayTypes";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";

function blank(): RunStats {
  return {
    victory: false, difficulty: "NORMAL", timeS: 0, strikesLanded: 0, strikesLoosed: 0, crits: 0, perfects: 0,
    bestChain: 0, damageDealt: 0, hitsTaken: 0, frays: 0, websShredded: 0, misses: 0, drops: 0, webbed: 0,
    phaseReached: 1, bossHpFrac: 1, topFailure: "NONE"
  };
}

export class RunStatsSystem implements ISystem, IInitializable, IUpdateable, IDisposable {
  readonly phase = SystemPhase.Gameplay;
  private readonly tracker = new SubscriptionTracker();
  private stats: RunStats = blank();
  private live = false;

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const b = this.context.broker;
    const s = (): RunStats => this.stats;
    const reset = (): void => {
      this.stats = blank();
      this.stats.difficulty = this.context.runtime.settings.difficulty;
      this.live = true;
    };
    this.tracker.add(b.subscribe(GameEvent.UI_START_RUN_REQUESTED, reset));
    this.tracker.add(b.subscribe(GameEvent.GAME_RESTART_REQUESTED, reset));
    this.tracker.add(b.subscribe(GameEvent.GAME_STARTED, () => {
      if (!this.live) reset();
    }));
    this.tracker.add(b.subscribe(GameEvent.QUIT_TO_TITLE_REQUESTED, () => (this.live = false)));
    this.tracker.add(b.subscribe(GameEvent.ATTACK_LOOSED, ({ perfect }) => {
      s().strikesLoosed++;
      if (perfect) s().perfects++;
    }));
    this.tracker.add(b.subscribe(GameEvent.ATTACK_RESOLVED, ({ outcome, damage }) => {
      if (outcome === "MISS") {
        s().misses++;
        return;
      }
      s().strikesLanded++;
      s().damageDealt += damage;
      if (outcome === "CRIT") s().crits++;
    }));
    this.tracker.add(b.subscribe(GameEvent.CHAIN_CHANGED, ({ chain }) => {
      if (chain > s().bestChain) s().bestChain = chain;
    }));
    this.tracker.add(b.subscribe(GameEvent.PLAYER_DAMAGED, ({ amount, blocked }) => {
      if (amount > 0 && !blocked) s().hitsTaken++;
    }));
    this.tracker.add(b.subscribe(GameEvent.TETHER_FRAYED, () => s().frays++));
    this.tracker.add(b.subscribe(GameEvent.WEB_SHREDDED, () => s().websShredded++));
    this.tracker.add(b.subscribe(GameEvent.PLAYER_WEBBED, () => s().webbed++));
    this.tracker.add(b.subscribe(GameEvent.ATTACK_CANCELLED, ({ kind }) => {
      if (kind === "DROP") s().drops++;
    }));
    this.tracker.add(b.subscribe(GameEvent.WEAVER_PHASE_CHANGED, ({ phase }) => {
      if (phase > s().phaseReached) s().phaseReached = phase;
    }));
    this.tracker.add(b.subscribe(GameEvent.WEAVER_HEALTH_CHANGED, ({ hp, maxHp }) => {
      s().bossHpFrac = maxHp > 0 ? Math.max(0, hp / maxHp) : 0;
    }));
    this.tracker.add(b.subscribe(GameEvent.GAME_WIN, () => this.finish(true)));
    this.tracker.add(b.subscribe(GameEvent.GAME_OVER, () => this.finish(false)));
  }

  private finish(victory: boolean): void {
    if (!this.live) return;
    this.live = false;
    const st = this.stats;
    st.victory = victory;
    if (victory) st.bossHpFrac = 0;
    st.topFailure = this.topFailure(st);
    this.context.broker.publish(GameEvent.RUN_SUMMARY, { ...st });
  }

  private topFailure(st: RunStats): TopFailure {
    const w: [TopFailure, number][] = [
      ["FRAYS", st.frays * 3],
      ["WEBBED", st.webbed * 2],
      ["MISSES", st.misses * 1.5],
      ["DROPS", st.drops]
    ];
    let best: TopFailure = "NONE";
    let max = 1.5;
    for (const [k, v] of w) if (v > max) [best, max] = [k, v];
    return best;
  }

  public update(dt: number): void {
    const rt = this.context.runtime;
    if (this.live && rt.gameStarted && !rt.gameFinished) this.stats.timeS += dt;
  }

  public dispose(): void {
    this.tracker.clear();
  }
}
