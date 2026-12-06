/**
 * Typed event catalogue (WP0, frozen; 07 §4.4).
 *
 * Late events (T4): a WP that needs an event WP0 did not declare adds it in
 * its own file by module augmentation, with a domain-prefixed string key:
 *
 *   declare module "../../core/events/GameEvents" {
 *     interface GameEventMap { "wp3:LANE_DEBUG": { lanes: number } }
 *   }
 *
 * The broker is generic over `keyof GameEventMap`, so augmented keys publish
 * and subscribe type-safely. INT folds them into the enum.
 */
import type {
  AttackPhase,
  EncounterState,
  PacingBeat,
  StrikeOutcome,
  TelegraphKind,
  VulnState,
  WeaverVisualState
} from "../../contracts/Readouts";
import type {
  BootFailureCode,
  BootStage,
  CalloutId,
  CoachId,
  DamageSourceLike,
  EncounterBeatId,
  RunStats,
  ShotVariant
} from "../../contracts/GameplayTypes";
import type { WeaverAttackKind } from "../../contracts/IServices";
import type { HitStopReason } from "../engine/SimClock";
import type { Difficulty, ProfileSnapshot, Settings } from "../config/settings";

export enum GameEvent {
  // ---- boot / lifecycle ----------------------------------------------------
  GAME_INITIALIZED = "GAME_INITIALIZED",
  GAME_BOOT_PROGRESS = "GAME_BOOT_PROGRESS",
  BOOT_FAILED = "BOOT_FAILED",
  GAME_STARTED = "GAME_STARTED",
  USER_GESTURE_REGISTERED = "USER_GESTURE_REGISTERED",
  GAME_OVER = "GAME_OVER",
  GAME_WIN = "GAME_WIN",
  GAME_RESET = "GAME_RESET",
  GAME_PAUSED = "GAME_PAUSED",

  // ---- player (legacy) ------------------------------------------------------
  PLAYER_HEALTH_CHANGED = "PLAYER_HEALTH_CHANGED",
  PLAYER_DAMAGED = "PLAYER_DAMAGED",
  PLAYER_DIED = "PLAYER_DIED",
  PLAYER_STATE_CHANGE = "PLAYER_STATE_CHANGE",
  /** @deprecated INT: remove (per-frame; use TENSION_STATE_CHANGED + attackReadout). */
  TETHER_TENSION_CHANGE = "TETHER_TENSION_CHANGE",
  TETHER_LENGTH_CHANGE = "TETHER_LENGTH_CHANGE",
  PLAYER_LANDED = "PLAYER_LANDED",
  PLAYER_WALL_HIT = "PLAYER_WALL_HIT",
  PLAYER_INPUT_KEY_STATE_CHANGED = "PLAYER_INPUT_KEY_STATE_CHANGED",

  // ---- weaver (legacy) ------------------------------------------------------
  WEAVER_STATE_CHANGE = "WEAVER_STATE_CHANGE",
  WEAVER_DAMAGED = "WEAVER_DAMAGED",
  WEAVER_HEALTH_CHANGED = "WEAVER_HEALTH_CHANGED",
  WEAVER_DIED = "WEAVER_DIED",
  WEAVER_SHOOT = "WEAVER_SHOOT",
  WEAVER_WALL_HIT = "WEAVER_WALL_HIT",
  WEAVER_BOUNCED = "WEAVER_BOUNCED",
  PROJECTILE_IMPACT = "PROJECTILE_IMPACT",
  HEALTH_BUG_RUPTURED = "HEALTH_BUG_RUPTURED",

  /** @deprecated INT: survives only as WP4's internal legacy adapter. */
  CAMERA_SHAKE_TRIGGERED = "CAMERA_SHAKE_TRIGGERED",
  /** @deprecated INT: remove (replaced by TUTORIAL_STATE). */
  UI_CALIBRATION_STEP_CHANGED = "UI_CALIBRATION_STEP_CHANGED",

  // ---- player attack loop (WP1; 01 §2.3) ---------------------------------
  TENSION_STATE_CHANGED = "TENSION_STATE_CHANGED",
  ATTACK_GRIPPED = "ATTACK_GRIPPED",
  ATTACK_LOOSED = "ATTACK_LOOSED",
  ATTACK_RESOLVED = "ATTACK_RESOLVED",
  PLAYER_WHIFFED = "PLAYER_WHIFFED",
  WEB_SHREDDED = "WEB_SHREDDED",
  CHAIN_CHANGED = "CHAIN_CHANGED",
  TETHER_FRAYED = "TETHER_FRAYED",
  ATTACK_CANCELLED = "ATTACK_CANCELLED",
  WHIP_CAUGHT = "WHIP_CAUGHT",
  WEB_STRUGGLE = "WEB_STRUGGLE",
  PLAYER_WEB_BROKEN = "PLAYER_WEB_BROKEN",
  WEAVER_SEVERED = "WEAVER_SEVERED",

  // ---- time (WP0 director; 01 §7.3, 05 §4) ---------------------------------
  HITSTOP_REQUESTED = "HITSTOP_REQUESTED",
  HITSTOP_STARTED = "HITSTOP_STARTED",
  HITSTOP_ENDED = "HITSTOP_ENDED",

  // ---- callouts and coaching (TD8, TD18) -----------------------------------
  CALLOUT_REQUESTED = "CALLOUT_REQUESTED",
  COACH_REQUESTED = "COACH_REQUESTED",
  COACH_COMPLETED = "COACH_COMPLETED",
  TUTORIAL_STATE = "TUTORIAL_STATE",

  // ---- weaver encounter (WP2/WP3/WP7) ---------------------------------------
  PLAYER_WEBBED = "PLAYER_WEBBED",
  PLAYER_HEALED = "PLAYER_HEALED",
  TELEGRAPH_STARTED = "TELEGRAPH_STARTED",
  TELEGRAPH_UPDATED = "TELEGRAPH_UPDATED",
  TELEGRAPH_REVEALED = "TELEGRAPH_REVEALED",
  TELEGRAPH_RESOLVED = "TELEGRAPH_RESOLVED",
  WEAVER_VISUAL_STATE_CHANGED = "WEAVER_VISUAL_STATE_CHANGED",
  WEAVER_VULN_CHANGED = "WEAVER_VULN_CHANGED",
  WEAVER_EXPOSED_STARTED = "WEAVER_EXPOSED_STARTED",
  WEAVER_EXPOSED_ENDED = "WEAVER_EXPOSED_ENDED",
  WEAVER_PHASE_CHANGED = "WEAVER_PHASE_CHANGED",
  WEAVER_ATTACK_STARTED = "WEAVER_ATTACK_STARTED",
  WEAVER_ATTACK_RESOLVED = "WEAVER_ATTACK_RESOLVED",
  WEAVER_GATHER_RESOLVED = "WEAVER_GATHER_RESOLVED",
  WEAVER_FOOTFALL = "WEAVER_FOOTFALL",
  ENCOUNTER_STATE_CHANGED = "ENCOUNTER_STATE_CHANGED",
  ENCOUNTER_BEAT = "ENCOUNTER_BEAT",
  PACING_BEAT_CHANGED = "PACING_BEAT_CHANGED",
  HAZARD_PURGED = "HAZARD_PURGED",
  HAZARD_DISARMED = "HAZARD_DISARMED",
  HEAL_SPAWNED = "HEAL_SPAWNED",
  SEVER_PROMPT = "SEVER_PROMPT",
  ENCOUNTER_CHECKPOINT = "ENCOUNTER_CHECKPOINT",
  LAMP_CHANGED = "LAMP_CHANGED",

  // ---- UI shell (WP8; 04 §14.3) ---------------------------------------------
  UI_START_RUN_REQUESTED = "UI_START_RUN_REQUESTED",
  GAME_RESTART_REQUESTED = "GAME_RESTART_REQUESTED",
  QUIT_TO_TITLE_REQUESTED = "QUIT_TO_TITLE_REQUESTED",
  PAUSE_REQUESTED = "PAUSE_REQUESTED",
  SETTINGS_CHANGED = "SETTINGS_CHANGED",
  PROFILE_CHANGED = "PROFILE_CHANGED",
  RUN_SUMMARY = "RUN_SUMMARY",
  UI_SFX_TICK = "UI_SFX_TICK",
  UI_SFX_CONFIRM = "UI_SFX_CONFIRM",
  UI_SFX_REVEAL = "UI_SFX_REVEAL",
  UI_SFX_DING = "UI_SFX_DING",
  UI_SFX_MOVE = "UI_SFX_MOVE",
  UI_SFX_BACK = "UI_SFX_BACK",
  UI_SFX_SLIDER = "UI_SFX_SLIDER",
  UI_SFX_ERROR = "UI_SFX_ERROR",
  UI_SFX_PAUSE = "UI_SFX_PAUSE",
  UI_SFX_RESUME = "UI_SFX_RESUME",
  UI_SFX_STEP = "UI_SFX_STEP"
}

export type CheckpointIndex = 0 | 1 | 2 | 3;

export interface GameEventMap {
  // ---- boot / lifecycle ----------------------------------------------------
  [GameEvent.GAME_INITIALIZED]: void;
  /**
   * 04 §5.3: `{ stage, stageProgress, progress }`. `status`/`phase` are kept
   * (deprecated) until WP8 replaces the boot UI; `progress` stays optional
   * until every publisher sends it (DEAD KEYS: status, phase).
   */
  [GameEvent.GAME_BOOT_PROGRESS]: {
    stage?: BootStage;
    stageProgress?: number;
    progress?: number;
    /** @deprecated INT: remove (dev-speak never reaches the DOM). */
    status?: string;
    /** @deprecated INT: remove. */
    phase?: number;
  };
  [GameEvent.BOOT_FAILED]: { code: BootFailureCode; detail: string };
  [GameEvent.GAME_STARTED]: void;
  [GameEvent.USER_GESTURE_REGISTERED]: void;
  [GameEvent.GAME_OVER]: void;
  [GameEvent.GAME_WIN]: void;
  [GameEvent.GAME_RESET]: void;
  [GameEvent.GAME_PAUSED]: { isPaused: boolean };

  // ---- player (legacy, payloads widened additively) -------------------------
  [GameEvent.PLAYER_HEALTH_CHANGED]: { hp: number; maxHp: number };
  [GameEvent.PLAYER_DAMAGED]: {
    amount: number;
    source: DamageSourceLike;
    x?: number;
    y?: number;
    dirX?: number;
    dirY?: number;
    /** i-frame absorbed. */
    blocked?: boolean;
  };
  [GameEvent.PLAYER_DIED]: void;
  [GameEvent.PLAYER_STATE_CHANGE]: { state: string; launchPower?: number; flingStage?: number };
  /** @deprecated INT: remove. */
  [GameEvent.TETHER_TENSION_CHANGE]: { tension: number };
  [GameEvent.TETHER_LENGTH_CHANGE]: { length: number; maxLength: number };
  [GameEvent.PLAYER_LANDED]: { x: number; y: number };
  [GameEvent.PLAYER_WALL_HIT]: { x: number; y: number; wallNormalX: number };
  [GameEvent.PLAYER_INPUT_KEY_STATE_CHANGED]: { key: string; code: string; pressed: boolean };

  // ---- weaver (legacy, payloads widened additively) -------------------------
  [GameEvent.WEAVER_STATE_CHANGE]: {
    state: string;
    /** @deprecated INT: remove (colour comes from WeaverVisualState + palette). */
    hue: string;
  };
  [GameEvent.WEAVER_DAMAGED]: {
    amount: number;
    source: DamageSourceLike;
    zone?: "SPINNERET" | "BODY" | null;
    hpFraction?: number;
  };
  [GameEvent.WEAVER_HEALTH_CHANGED]: { hp: number; maxHp: number };
  [GameEvent.WEAVER_DIED]: void;
  [GameEvent.WEAVER_SHOOT]: {
    x: number;
    y: number;
    tx: number;
    ty: number;
    isRelease?: boolean;
    variant?: ShotVariant;
    id?: number;
  };
  [GameEvent.WEAVER_WALL_HIT]: { x: number; y: number; wallNormalX: number };
  [GameEvent.WEAVER_BOUNCED]: { source: "PLAYER_GLANCE"; x: number; y: number; nx: number; ny: number } | void;
  [GameEvent.PROJECTILE_IMPACT]: { x: number; y: number; isWall: boolean; hitPlayer?: boolean };
  [GameEvent.HEALTH_BUG_RUPTURED]: { bySpikes?: boolean } | void;

  /** @deprecated INT: WP4 legacy adapter only. */
  [GameEvent.CAMERA_SHAKE_TRIGGERED]: {
    amplitude: number;
    duration: number;
    dirX?: number;
    dirY?: number;
  };
  /** @deprecated INT: remove. */
  [GameEvent.UI_CALIBRATION_STEP_CHANGED]: { step: number };

  // ---- player attack loop (WP1) ---------------------------------------------
  [GameEvent.TENSION_STATE_CHANGED]: {
    state: AttackPhase;
    prev: AttackPhase;
    charge01: number;
    readyAge: number;
    strain01: number;
    chain: number;
    /** STRAINED crack index for 05 STRAIN_CRACK (0 outside STRAINED). */
    crack: 0 | 1 | 2 | 3;
  };
  [GameEvent.ATTACK_GRIPPED]: { wallDir: -1 | 1; impactSpeed: number; x: number; y: number; onBug: boolean };
  [GameEvent.ATTACK_LOOSED]: {
    perfect: boolean;
    from: "READY" | "STRAINED";
    dirX: number;
    dirY: number;
    speed: number;
    chain: number;
    x: number;
    y: number;
  };
  [GameEvent.ATTACK_RESOLVED]: {
    outcome: StrikeOutcome;
    perfect: boolean;
    damage: number;
    chain: number;
    x: number;
    y: number;
    nx: number;
    ny: number;
    killing: boolean;
    vulnMult: number;
    phaseBreak: boolean;
  };
  [GameEvent.PLAYER_WHIFFED]: { x: number; y: number; vx: number; vy: number };
  [GameEvent.WEB_SHREDDED]: { projectileId: number; x: number; y: number; wasThorn: boolean };
  [GameEvent.CHAIN_CHANGED]: { chain: number; prev: number; reason: "HIT" | "EXPIRED" | "MISS" | "FRAY" | "HURT" };
  [GameEvent.TETHER_FRAYED]: { x: number; y: number; hpLost: 0 | 1; knockX: number; knockY: number };
  [GameEvent.ATTACK_CANCELLED]: { kind: "DROP" | "HOP" | "BLUR" };
  [GameEvent.WHIP_CAUGHT]: { x: number; y: number; ropeDirX: number; ropeDirY: number };
  [GameEvent.WEB_STRUGGLE]: { progress: number; required: number; mass: number; nextDir: -1 | 0 | 1 };
  [GameEvent.PLAYER_WEB_BROKEN]: { x: number; y: number };
  [GameEvent.WEAVER_SEVERED]: { auto: boolean; reactionMs: number; x: number; y: number };

  // ---- time -----------------------------------------------------------------
  /** Any publisher may ask; prefer `services.hitStop.request`. */
  [GameEvent.HITSTOP_REQUESTED]: { duration: number; reason: HitStopReason };
  [GameEvent.HITSTOP_STARTED]: { duration: number; reason: HitStopReason };
  [GameEvent.HITSTOP_ENDED]: void;

  // ---- callouts and coaching ------------------------------------------------
  [GameEvent.CALLOUT_REQUESTED]: {
    id: CalloutId;
    value?: number;
    worldX?: number;
    worldY?: number;
    anchor: "COCOON" | "WORLD";
  };
  [GameEvent.COACH_REQUESTED]: { id: CoachId; blocking: boolean };
  [GameEvent.COACH_COMPLETED]: { id: CoachId; how: "DONE" | "TIMEOUT" | "SKIPPED" };
  [GameEvent.TUTORIAL_STATE]: { firstThread: "ACTIVE" | "DONE"; step: 0 | 1 | 2 | 3 };

  // ---- weaver encounter -----------------------------------------------------
  [GameEvent.PLAYER_WEBBED]: { mass: number; x: number; y: number; dirX: number; dirY: number };
  [GameEvent.PLAYER_HEALED]: { amount: number; hp: number; orbIndex: number };
  [GameEvent.TELEGRAPH_STARTED]: {
    id: number;
    kind: TelegraphKind;
    originX: number;
    originY: number;
    targetX: number;
    targetY: number;
    duration: number;
    variant?: ShotVariant;
    count?: number;
    width?: number;
    demo: boolean;
    /** Sim seconds from start at which the aim locks. */
    lockAt: number;
  };
  [GameEvent.TELEGRAPH_UPDATED]: { id: number; targetX: number; targetY: number; progress01: number };
  [GameEvent.TELEGRAPH_REVEALED]: { id: number; variant: ShotVariant };
  [GameEvent.TELEGRAPH_RESOLVED]: { id: number; outcome: "FIRED" | "CANCELLED" | "HIT" | "LIVE" };
  [GameEvent.WEAVER_VISUAL_STATE_CHANGED]: { state: WeaverVisualState; kind: TelegraphKind | null };
  [GameEvent.WEAVER_VULN_CHANGED]: { state: VulnState; duration: number };
  [GameEvent.WEAVER_EXPOSED_STARTED]: { duration: number };
  [GameEvent.WEAVER_EXPOSED_ENDED]: void;
  [GameEvent.WEAVER_PHASE_CHANGED]: { phase: 2 | 3; hpFrac: number };
  [GameEvent.WEAVER_ATTACK_STARTED]: { id: number; kind: WeaverAttackKind; phase: 1 | 2 | 3; demo: boolean; cost: number };
  [GameEvent.WEAVER_ATTACK_RESOLVED]: { id: number; outcome: "DONE" | "INTERRUPTED" | "PARRIED" | "CANCELLED" };
  [GameEvent.WEAVER_GATHER_RESOLVED]: { outcome: "ANCHORED" | "SPUN" | "DEMO_RELEASE" };
  [GameEvent.WEAVER_FOOTFALL]: { x: number; y: number; leg: number };
  [GameEvent.ENCOUNTER_STATE_CHANGED]: { state: EncounterState; prev: EncounterState; phase: 1 | 2 | 3 };
  [GameEvent.ENCOUNTER_BEAT]: { id: EncounterBeatId; phase: 1 | 2 | 3; t: number };
  [GameEvent.PACING_BEAT_CHANGED]: { beat: PacingBeat; budget: number };
  [GameEvent.HAZARD_PURGED]: { reason: "PHASE" | "CRESCENDO" | "DEATH" | "OVERDUE" | "DEFEAT" };
  [GameEvent.HAZARD_DISARMED]: { kind: "CLIMBER" | "GRUB"; x: number; y: number };
  [GameEvent.HEAL_SPAWNED]: { kind: "NORMAL" | "MERCY" | "GIFT"; caged: boolean };
  [GameEvent.SEVER_PROMPT]: { autoAfter: number };
  [GameEvent.ENCOUNTER_CHECKPOINT]: { phase: 1 | 2 | 3 };
  [GameEvent.LAMP_CHANGED]: { index: number; lit: boolean; x: number; y: number; aliveFraction: number };

  // ---- UI shell --------------------------------------------------------------
  [GameEvent.UI_START_RUN_REQUESTED]: {
    difficulty: Difficulty;
    forceFirstThread: boolean;
    fromCheckpoint: CheckpointIndex;
  };
  [GameEvent.GAME_RESTART_REQUESTED]: { fromCheckpoint: CheckpointIndex };
  [GameEvent.QUIT_TO_TITLE_REQUESTED]: void;
  [GameEvent.PAUSE_REQUESTED]: { paused: boolean; reason: "USER" | "BLUR" };
  /**
   * Publishers may omit the derived `reducedMotionEffective`; SettingsSync
   * recomputes it before writing `runtime.settings`.
   */
  [GameEvent.SETTINGS_CHANGED]: { settings: Readonly<Omit<Settings, "reducedMotionEffective">> & { readonly reducedMotionEffective?: boolean } };
  [GameEvent.PROFILE_CHANGED]: { profile: Readonly<ProfileSnapshot> };
  [GameEvent.RUN_SUMMARY]: RunStats;
  [GameEvent.UI_SFX_TICK]: void;
  [GameEvent.UI_SFX_CONFIRM]: void;
  [GameEvent.UI_SFX_REVEAL]: void;
  [GameEvent.UI_SFX_DING]: void;
  [GameEvent.UI_SFX_MOVE]: void;
  [GameEvent.UI_SFX_BACK]: void;
  [GameEvent.UI_SFX_SLIDER]: { value: number };
  [GameEvent.UI_SFX_ERROR]: void;
  [GameEvent.UI_SFX_PAUSE]: void;
  [GameEvent.UI_SFX_RESUME]: void;
  [GameEvent.UI_SFX_STEP]: void;
}

/** Any event key, including module-augmented ones (T4). */
export type GameEventKey = keyof GameEventMap;
