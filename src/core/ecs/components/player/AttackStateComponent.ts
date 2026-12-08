/**
 * The player attack state (01 §2.3, verbatim, plus `severMode` for the SEVER
 * finisher, 03 §6.4). Store key "attackState", attached to the player by
 * EntityAssembler. Owner: WP1 (AttackStateSystem is its single writer).
 *
 * TraversalState mapping (01 §2.3):
 *   WALL_STICKING ⇔ DRAW / READY / STRAINED
 *   LAUNCHING     ⇔ LOOSE / STRIKE / HIT / MISS
 *   AIRBORNE      ⇔ everything else
 * All timers count sim time (they stop during hit-stop and pause).
 */
import type { AttackPhase } from "../../../../contracts/Readouts";

export interface AttackStateComponent {
  phase: AttackPhase;
  phaseTime: number;           // sim seconds in phase
  charge01: number;
  readyAge: number;
  strain01: number;
  perfectOpen: boolean;
  releasedPerfect: boolean;
  releasedFrom: "READY" | "STRAINED" | null;
  chain: number;
  chainTimer: number;
  aimX: number;
  aimY: number;
  dirX: number;
  dirY: number;
  speed: number;
  wallDir: -1 | 0 | 1;
  clingLockWall: -1 | 0 | 1;
  clingLockTimer: number;
  firstStrikeOfRun: boolean;
  prevX: number;
  prevY: number;
  /** SEVER finisher armed (03 §6.4): the next release severs instead of striking. */
  severMode: boolean;
  /** STRAINED crack index 0..3 (05 STRAIN_CRACK). */
  crack: 0 | 1 | 2 | 3;
  /** Rope rest length frozen at the grip (01 §3 DRAW). */
  restLength: number;
  /** True while the rope tows the gripping cocoon along the wall (05 TOW_SCRAPE). */
  towing: boolean;
  /** Gripping a perch bug rather than the shaft wall. */
  onBug: boolean;
}

export function createAttackState(): AttackStateComponent {
  return {
    phase: "FREE",
    phaseTime: 0,
    charge01: 0,
    readyAge: 0,
    strain01: 0,
    perfectOpen: false,
    releasedPerfect: false,
    releasedFrom: null,
    chain: 0,
    chainTimer: 0,
    aimX: 0,
    aimY: 0,
    dirX: 0,
    dirY: 0,
    speed: 0,
    wallDir: 0,
    clingLockWall: 0,
    clingLockTimer: 0,
    firstStrikeOfRun: true,
    prevX: 0,
    prevY: 0,
    severMode: false,
    crack: 0,
    restLength: 0,
    towing: false,
    onBug: false
  };
}
