/**
 * The time spine's public shape (05 §4.1, 07 §4.1).
 *
 * `runtime.clock` is preallocated once and filled in place by
 * HitStopDirector.tick() at the start of every fixed tick. Every system reads
 * it; only the director writes it.
 *
 * - simDt   = frozen ? 0 : realDt * timeScale
 * - simScale = simDt / realDt (0 during a freeze)
 * - simTime / realTime are accumulated and double as shader clocks: world
 *   effects read simTime, UI and post grain read realTime (T10).
 */
export type HitStopReason =
  | "GRIP"
  | "LOOSE"
  | "HIT_BODY"
  | "HIT_CRIT"
  | "FRAY"
  | "KILL"
  | "PHASE"
  | "PLAYER_HURT"
  | "SEVER"
  | "DEBUG";

export type SlowMoId = "KILL" | "DEATH" | "PHASE" | "LAST_THREAD" | "ONBOARD_STRAIN";

export const SLOW_MO_IDS: readonly SlowMoId[] = ["KILL", "DEATH", "PHASE", "LAST_THREAD", "ONBOARD_STRAIN"];

export type TimeDomain = "sim" | "real";

export interface SimClock {
  realDt: number;
  simDt: number;
  /** Slow-mo product (1 when none). A freeze does not change it. */
  timeScale: number;
  /** simDt / realDt: 0 while frozen (or while the legacy end-of-game halt is on). */
  simScale: number;
  realTime: number;
  simTime: number;
  /** clamp(timeScale^0.5, 0.5, 1) (05 §4.6). */
  audioRate: number;
  frozen: boolean;
  freezeReason: HitStopReason | null;
  /** Real seconds of freeze left (mirror of IHitStop.remaining, for readers that only hold the runtime). */
  freezeRemaining: number;
  /** Fixed ticks run since boot (monotonic, includes frozen ticks). */
  tick: number;
  /**
   * Legacy end-of-run halt (`runtime.gameFinished`, deprecated): sim-domain
   * systems are skipped entirely (as the old loop did), real-domain systems
   * keep running. INT removes it when EncounterFlow owns the end of a run.
   */
  halted: boolean;
}

export function createSimClock(): SimClock {
  return {
    realDt: 0,
    simDt: 0,
    timeScale: 1,
    simScale: 1,
    realTime: 0,
    simTime: 0,
    audioRate: 1,
    frozen: false,
    freezeReason: null,
    freezeRemaining: 0,
    tick: 0,
    halted: false
  };
}
