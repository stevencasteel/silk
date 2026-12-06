/**
 * Per-tick readouts on RuntimeState (07 §4.3). Each is preallocated once,
 * mutated in place by a single writer, and read by everyone else
 * (systems at tick rate, React in rAF). Never replace the object: mutate it.
 *
 * | Readout            | Writer                              |
 * |--------------------|-------------------------------------|
 * | attackReadout      | WP1 AttackStateSystem               |
 * | weaverReadout      | WP2 WeaverBrainSystem               |
 * | encounterReadout   | WP3 PacingDirector / EncounterFlow  |
 * | cameraReadout      | WP4 CameraSystem (WP0 shim until)   |
 * | cameraDirective    | WP3 (PLAY) / WP8 (TITLE)            |
 * | hudReadout         | WP8 HudBridgeSystem                 |
 */
import type { Difficulty } from "../core/config/settings";
import type { WeaverAttackKind } from "./IServices";

// ---------------------------------------------------------------------------
// Player attack (01 §2.2 / §2.3, TD1)
// ---------------------------------------------------------------------------

export type AttackPhase =
  | "FREE"
  | "DRAW"
  | "READY"
  | "STRAINED"
  | "LOOSE"
  | "STRIKE"
  | "HIT"
  | "REBOUND"
  | "MISS"
  | "TUMBLE"
  | "DROP"
  | "HOP"
  | "FRAY"
  | "TRAPPED";
export type StrikeOutcome = "CRIT" | "BODY" | "MISS";
export type HudSegment = "NONE" | "DRAW" | "READY" | "STRAIN" | "FRAY";
/** TD1: the single power vocabulary every consumer reads (ring, tether, light, HUD, music). */
export type PowerVisual = "SWING" | "DRAW" | "READY" | "PERFECT" | "STRIKE" | "STRAINED" | "FRAY";
export type RingGlyph = "NONE" | "ARC_NOTCH" | "CLOSED_CHEVRON" | "STAR" | "SAWTOOTH" | "SHARDS";

export interface AttackReadout {
  phase: AttackPhase;
  phaseTime: number;
  hud: HudSegment;
  power: PowerVisual;
  ring: RingGlyph;
  charge01: number;
  readyAge: number;
  strain01: number;
  tension01: number;
  perfectOpen: boolean;
  perfectWindow: number;
  drawTime: number;
  readySafe: number;
  strainTime: number;
  chain: number;
  chainTimer: number;
  predicted: StrikeOutcome | "NONE";
  predictedMiss: number;
  impactX: number;
  impactY: number;
  aimX: number;
  aimY: number;
  dirX: number;
  dirY: number;
  speed: number;
  cocoonX: number;
  cocoonY: number;
  wallDir: -1 | 0 | 1;
  trapped: boolean;
  severMode: boolean;
}

// ---------------------------------------------------------------------------
// Weaver (03 §4, 02 §3.2 / §3.3)
// ---------------------------------------------------------------------------

export type VulnState = "OPEN" | "WINDUP" | "ACTIVE" | "EXPOSED" | "STAGGER" | "FLINCH" | "INVULNERABLE";

export enum WeaverVisualState {
  IDLE,
  WINDUP,
  ACTIVE,
  EXPOSED,
  PHASE_SHIFT,
  DYING,
  DEAD
}

/** 02 §16 + GATHER (03 E7). */
export enum TelegraphKind {
  AIMED_SHOT,
  FAN_SHOT,
  LUNGE,
  SHOCKWAVE,
  WEB_RAIN,
  SPAWN_WARNING,
  GATHER
}

export interface WeaverReadout {
  hp: number;
  maxHp: number;
  hpFrac: number;
  phase: 1 | 2 | 3;
  crescendo: boolean;
  vuln: VulnState;
  vulnRemaining: number;
  vulnDuration: number;
  visualState: WeaverVisualState;
  telegraph: TelegraphKind | null;
  attack: WeaverAttackKind | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spinneretX: number;
  spinneretY: number;
}

// ---------------------------------------------------------------------------
// Encounter (03 §6 / §7)
// ---------------------------------------------------------------------------

export type EncounterState =
  | "TITLE"
  | "INTRO"
  | "ONBOARD"
  | "PHASE"
  | "TRANSITION"
  | "CRESCENDO"
  | "DYING"
  | "SEVER"
  | "OUTRO"
  | "DEFEAT"
  | "RESULTS";
export type PacingBeat = "BUILD" | "PEAK" | "RELAX" | "BREATHER" | "HIT_LULL" | "TRANSITION";

export interface EncounterReadout {
  state: EncounterState;
  stateTime: number;
  phase: 1 | 2 | 3;
  phaseProgress: number;
  crescendo: boolean;
  beat: PacingBeat;
  budget: number;
  ledger: number;
  intensity: number;
  stress: number;
  checkpoint: 1 | 2 | 3;
  difficulty: Difficulty;
  runTimeS: number;
  bossPassive: boolean;
  spawnsAllowed: boolean;
}

// ---------------------------------------------------------------------------
// Camera and HUD
// ---------------------------------------------------------------------------

export interface CameraReadout {
  x: number;
  y: number;
  z: number;
  fovRad: number;
  visibleHalfHeight: number;
  visibleHalfWidth: number;
}

export interface CameraDirective {
  mode: "TITLE" | "PLAY" | "CINEMATIC";
  scrollOffsetY: number;
  fovPct: number;
  pushTargetX: number | null;
  pushZ: number | null;
}

export interface HudReadout {
  cocoonScreenX: number;
  cocoonScreenY: number;
  depthM: number;
  runTimeS: number;
}

// ---------------------------------------------------------------------------
// Factories (called once by RuntimeState; never per frame)
// ---------------------------------------------------------------------------

export function createAttackReadout(): AttackReadout {
  return {
    phase: "FREE",
    phaseTime: 0,
    hud: "NONE",
    power: "SWING",
    ring: "NONE",
    charge01: 0,
    readyAge: 0,
    strain01: 0,
    tension01: 0,
    perfectOpen: false,
    perfectWindow: 0,
    drawTime: 0,
    readySafe: 0,
    strainTime: 0,
    chain: 0,
    chainTimer: 0,
    predicted: "NONE",
    predictedMiss: 0,
    impactX: 0,
    impactY: 0,
    aimX: 0,
    aimY: 0,
    dirX: 0,
    dirY: 0,
    speed: 0,
    cocoonX: 0,
    cocoonY: 0,
    wallDir: 0,
    trapped: false,
    severMode: false
  };
}

export function createWeaverReadout(): WeaverReadout {
  return {
    hp: 0,
    maxHp: 0,
    hpFrac: 1,
    phase: 1,
    crescendo: false,
    vuln: "OPEN",
    vulnRemaining: 0,
    vulnDuration: 0,
    visualState: WeaverVisualState.IDLE,
    telegraph: null,
    attack: null,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    spinneretX: 0,
    spinneretY: 0
  };
}

export function createEncounterReadout(): EncounterReadout {
  return {
    state: "TITLE",
    stateTime: 0,
    phase: 1,
    phaseProgress: 0,
    crescendo: false,
    beat: "BUILD",
    budget: 0,
    ledger: 0,
    intensity: 0,
    stress: 0,
    checkpoint: 1,
    difficulty: "NORMAL",
    runTimeS: 0,
    bossPassive: false,
    spawnsAllowed: true
  };
}

export function createCameraReadout(): CameraReadout {
  return { x: 0, y: 0, z: -38, fovRad: 0.8, visibleHalfHeight: 0, visibleHalfWidth: 0 };
}

export function createCameraDirective(): CameraDirective {
  return { mode: "PLAY", scrollOffsetY: 0, fovPct: 0, pushTargetX: null, pushZ: null };
}

export function createHudReadout(): HudReadout {
  return { cocoonScreenX: 0, cocoonScreenY: 0, depthM: 0, runTimeS: 0 };
}
