/**
 * Feedback presets and VFX recipes (05 §2, §3.2, §7, §10, §11). Owner: WP4.
 *
 * One preset per row of the 05 §2 feedback matrix. Values are transcribed
 * exactly; `validateFeedbackPresets()` (FeedbackPresets.ts) enforces the tier
 * hierarchy H1–H5 at boot in dev builds and in `?feeldebug`.
 *
 * TD8: the preset `callout` field is removed (gameplay owners publish
 * CALLOUT_REQUESTED). TD4/TD5: boss/player death presentation is attached to
 * 03's beat ids in DEATH_PRESENTATION. Audio cue ids are carried for WP5 (it
 * plays them from the same events); the director never plays sound itself.
 *
 * Colours are PaletteToken names only (T8).
 */
import type { PaletteToken } from "../engine/Palette";
import type { SlowMoId } from "../engine/SimClock";
import type { EncounterBeatId } from "../../contracts/GameplayTypes";
import { ATTACK, type HitStopKey } from "./attack";
import type { CueId, DuckId } from "./audio";
import { TIME } from "./time";

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

export type FloorId = "STRAINED" | "TOW" | "LUNGE_PREP" | "SHOCK_TELEGRAPH";

/** Soft-particle sprite cells (05 §7.1; T15 cell index in brackets for the atlas path). */
export type ParticleCell =
  | "SOFT_DOT"     // [0]
  | "STREAK"       // [1]
  | "TUFT"         // [2]
  | "FIBRE"        // [3]
  | "CHIP"         // [5]
  | "GLASS"        // [7]
  | "ASH"          // [8]
  | "PUFF"         // [9]
  | "RING"         // [13]
  | "PLUS";        // glyph PLUS (analytic)

export type ParticlePool = "ADD" | "ALPHA" | "CONT";

/** Emission direction: relative to the event direction (dirX, dirY) when one is given. */
export type ParticleDirMode = "EVENT" | "NEG_EVENT" | "UP" | "DOWN" | "RADIAL" | "TANGENT";

export interface ParticleRecipe {
  pool: ParticlePool;
  token: PaletteToken;
  cell: ParticleCell;
  speed: readonly [number, number];
  /** Full cone angle in degrees around the direction. */
  spread: number;
  dir: ParticleDirMode;
  life: readonly [number, number];
  size: readonly [number, number];
  /** Size multiplier at end of life (puffs grow; sparks shrink with (1 − age)^0.5 when absent). */
  grow?: number;
  drag: number;
  /** u/s², sign is world y (negative falls). */
  gravity: number;
  stretch: number;
  /** HDR multiplier on the linear colour (0 means 1.0, not lit; ALPHA pool stays ≤ 1). */
  hdr: number;
  alpha?: number;
  priority: 1 | 2 | 3;
  /** Spawn jitter radius (u). */
  jitter?: number;
}

/**
 * Composite recipes split their count between parts (05 §7.2 rows with two
 * tokens, e.g. WEAVER_HIT = 16 BROOD ichor + 8 PEARL chips).
 */
export interface CompositeRecipe {
  parts: ReadonlyArray<{ recipe: ParticleRecipeId; share: number }>;
}

export type ParticleRecipeId =
  | "GRIP_PUFF" | "READY_GLINT" | "FRAY_FLECKS" | "CRACK_SPARK" | "LOOSE_PUFF" | "LOOSE_SPARK" | "SPEED_LINES"
  | "GLANCE_SPARK" | "WEAVER_HIT" | "WEAVER_ICHOR" | "WEAVER_CHIP" | "GLASS_SHARD" | "ICHOR_BURST"
  | "PLAYER_HURT" | "HURT_STREAK" | "HURT_TUFT" | "THORN_SPLAT" | "THORN_SPARK" | "THORN_SOOT" | "SOOT_PUFF"
  | "LANDING_DUST" | "DUST_RADIAL" | "DUST_TRAIL" | "HEAL_PLUS" | "LAMP_EMBER" | "WALL_FIBRE" | "TOW_SCRAPE"
  | "ASH_FALL" | "MATERIALIZE_BROOD" | "MATERIALIZE_HEAL" | "MUZZLE" | "PEARL_SPARK";

export type RingVariant = "SOLID" | "HATCHED" | "NOTCHED_3" | "STAR";

export interface RingRecipe {
  token: PaletteToken;
  variant: RingVariant;
  r0: number;
  r1: number;
  T: number;
  thickness: number;
  alpha: number;
  hdr: number;
}

export type RingRecipeId =
  | "GRIP_RING" | "PERFECT_STAR" | "SHRED_RING" | "WEB_BREAK_RING" | "BODY_RING" | "CRIT_BURST" | "GLANCE_RING"
  | "BLOCK_RING" | "HEAL_RING" | "HEAL_RING_POP" | "EXPOSED_RING" | "PHASE_RING" | "KILL_RING_1" | "KILL_RING_2"
  | "KILL_RING_3" | "MUZZLE_RING" | "MATERIALIZE_RING_BROOD" | "MATERIALIZE_RING_HEAL" | "SHOCK_BLAST_RING"
  | "READY_PING";

export type StrandDirMode = "RADIAL" | "UP" | "DOWN" | "INWARD" | "EVENT" | "AWAY_WALL";

export interface StrandRecipe {
  token: PaletteToken;
  tipToken: PaletteToken;
  length: readonly [number, number];
  width: number;
  speed: readonly [number, number];
  life: number;
  flutterAmp: number;
  flutterHz: number;
  dir: StrandDirMode;
  /** Overrides STRANDS.DRAG / GRAVITY. */
  drag?: number;
  gravity?: number;
  /** Seconds of hang/fade after `life` (victory burst). */
  hang?: number;
  hangGravity?: number;
  hdr?: number;
  alpha?: number;
  /** Spawn spread radius (u). */
  jitter?: number;
}

export type StrandRecipeId =
  | "GRIP_FIBRES" | "WEB_TATTERS" | "WEB_BREAK" | "WEB_WRAP" | "WEB_SPLAT_FIBRE" | "FRAY_FIBRES" | "CHAIN_UNRAVEL"
  | "TETHER_SEVER" | "VICTORY_BURST" | "PURGE_DISSOLVE";

export type DecalMode = "PLANE" | "WALL" | "BACKWALL_PROJECTED";
export type DecalGlyph = "RADIAL_WEB" | "FIBRE_FAN" | "CRACK" | "RING_NOTCHED_3" | "RING_HATCHED" | "RING_SOLID" | "SMEAR";

export interface DecalRecipe {
  mode: DecalMode;
  glyph: DecalGlyph;
  token: PaletteToken;
  blend: "ALPHA" | "MULTIPLY";
  alpha: number;
  sizeX: number;
  sizeY: number;
  /** Seconds; Infinity persists until GAME_RESET (KILL_SCAR only). */
  life: number;
  /** Fade over the last N seconds of life. */
  fade: number;
  maxAlive: number;
}

export type DecalRecipeId =
  | "GRIP_SMEAR" | "WEB_SPLAT" | "FRAY_MARK" | "IMPACT_CRACK" | "CRIT_SCORCH" | "BLAST_SCORCH" | "KILL_SCAR";

export interface HapticPattern {
  /** navigator.vibrate pattern, [on, off, on, …] ms (FD7). Empty: none. */
  vibrate: readonly number[];
  /** Gamepad dual-rumble: strong, weak, ms. */
  pad: readonly [number, number, number];
}

export type HapticId =
  | "GRIP" | "READY" | "STRAIN_CRACK" | "LOOSE_STRAINED" | "LOOSE_READY" | "LOOSE_PERFECT" | "WEB_SHRED"
  | "HIT_BODY" | "HIT_BODY_PERFECT" | "HIT_CRIT" | "HIT_CRIT_PERFECT" | "WHIP_CATCH" | "HOP" | "GLANCE" | "FRAY"
  | "EXPOSED_START" | "SHOCK_BLAST" | "PHASE_CHANGE" | "BOSS_KILL" | "BOSS_SHATTER" | "HURT" | "HURT_HEAVY"
  | "WEBBED" | "STRUGGLE" | "WEB_BREAK" | "LAST_THREAD" | "HEAL" | "BUG_POP" | "CLIMBER_DISARM" | "PLAYER_DEATH"
  | "UI_MOVE" | "UI_CONFIRM" | "UI_STEP" | "LUNGE_PREP_FLOOR";

// ---------------------------------------------------------------------------
// Preset schema (05 §3.2, TD8: no callout)
// ---------------------------------------------------------------------------

export interface FeedbackPreset {
  tier: 0 | 1 | 2 | 3 | 4 | 5;
  freeze?: number | HitStopKey;            // seconds, or a key into ATTACK.HITSTOP
  freezeExempt?: string;                   // reason, required when a tier ≥ 2 preset has no freeze
  /** H5: player success presets must dominate player harm presets within a tier. */
  kind?: "SUCCESS" | "HARM" | "NEUTRAL";
  shake?: { add: number; dur?: number; dir?: "EVENT" | "NEG_EVENT" | "NONE"; hz?: number };
  floor?: { id: FloorId; from: number; to: number; hz: number };     // set/cleared by START/END events
  fov?: { pct: number; inS: number; outS: number };
  roll?: number;                           // degrees, spring kick
  slowMo?: { id: SlowMoId; scale: number; holdReal: number; rampOutReal: number; cooldownReal?: number };
  flash?: {
    kind: "FX_LIGHT" | "RIM" | "VIGNETTE";
    token: PaletteToken;
    intensity: number;
    dur: number;
    range?: number;
    /** RIM target (and FX_LIGHT anchor when the payload has no position). */
    target?: "PLAYER" | "WEAVER";
  };
  /** A second, uncounted rim that rides with an FX_LIGHT flash (05 §2: body hit = boss rim + fx light). */
  rim?: { token: PaletteToken; intensity: number; dur: number; target: "PLAYER" | "WEAVER" };
  impactFrame?: boolean;
  ca?: number;
  desat?: { amount: number; dur: number };
  vignette?: { add: number; dur: number };
  exposure?: { delta: number; dur: number };
  particles?: ReadonlyArray<{ recipe: ParticleRecipeId; count: number }>;
  ring?: RingRecipeId;
  rings?: ReadonlyArray<RingRecipeId>;
  strands?: { recipe: StrandRecipeId; count: number };
  decal?: DecalRecipeId;
  audio?: ReadonlyArray<CueId>;
  duck?: DuckId;
  haptic?: HapticId;
}

const H = ATTACK.HITSTOP;

/** One entry per matrix row of 05 §2 (values exactly as tabled). */
export const FEEDBACK_PRESETS = {
  // ---- 2.1 player attack beats -------------------------------------------
  GRIP: { tier: 1, kind: "SUCCESS", freeze: "GRIP", shake: { add: 0.08, dur: 0.10, dir: "NEG_EVENT", hz: 26 }, // event dir = away from the wall; trauma goes toward it
    particles: [{ recipe: "GRIP_PUFF", count: 8 }], ring: "GRIP_RING",
    strands: { recipe: "GRIP_FIBRES", count: 3 }, decal: "GRIP_SMEAR", audio: ["GRIP"], haptic: "GRIP" },
  READY: { tier: 1, kind: "SUCCESS", freeze: 0,
    flash: { kind: "RIM", token: "ARC", intensity: 2.5, dur: 0.12, target: "PLAYER" },
    particles: [{ recipe: "READY_GLINT", count: 6 }], ring: "READY_PING",
    audio: ["PLUCK_READY", "PERFECT_SHIMMER", "THRUM"], haptic: "READY" },
  PERFECT_CLOSE: { tier: 0 },
  STRAINED_ENTER: { tier: 1, kind: "HARM", freeze: 0, floor: { id: "STRAINED", from: 0.08, to: 0.08, hz: 7 },
    flash: { kind: "RIM", token: "DANGER", intensity: 1.5, dur: 0.12, target: "PLAYER" },
    audio: ["STRAIN_LOOP"] },
  STRAIN_CRACK: { tier: 1, kind: "HARM", freeze: 0, shake: { add: 0.04, dur: 0.08, dir: "NONE", hz: 26 },
    particles: [{ recipe: "CRACK_SPARK", count: 4 }], audio: ["CRACK_SNAP"], haptic: "STRAIN_CRACK" },
  LOOSE_STRAINED: { tier: 2, kind: "SUCCESS", freeze: 0, freezeExempt: "01: a strained release has no freeze",
    shake: { add: 0.12, dur: 0.10, dir: "NEG_EVENT", hz: 26 },
    particles: [{ recipe: "LOOSE_PUFF", count: 6 }], audio: ["TWANG_DULL", "WHOOSH"], haptic: "LOOSE_STRAINED" },
  LOOSE_READY: { tier: 2, kind: "SUCCESS", freeze: ATTACK.LOOSE_FREEZE_READY,
    shake: { add: 0.15, dur: 0.12, dir: "NEG_EVENT", hz: 26 }, fov: { pct: 0.04, inS: 0.04, outS: 0.30 },
    particles: [{ recipe: "LOOSE_PUFF", count: 6 }, { recipe: "LOOSE_SPARK", count: 8 }],
    audio: ["TWANG", "WHOOSH"], haptic: "LOOSE_READY" },
  LOOSE_PERFECT: { tier: 2, kind: "SUCCESS", freeze: ATTACK.LOOSE_FREEZE_PERFECT,
    shake: { add: 0.22, dur: 0.14, dir: "NEG_EVENT", hz: 26 }, fov: { pct: 0.05, inS: 0.04, outS: 0.30 },
    flash: { kind: "RIM", token: "PEARL_RIM", intensity: 3.0, dur: 0.08, target: "PLAYER" },
    particles: [{ recipe: "LOOSE_PUFF", count: 6 }, { recipe: "LOOSE_SPARK", count: 12 }], ring: "PERFECT_STAR",
    audio: ["TWANG", "WHOOSH", "SUB_THUMP"], haptic: "LOOSE_PERFECT" },
  WEB_SHRED: { tier: 1, kind: "SUCCESS", freeze: 0, shake: { add: 0.10, dur: 0.08, dir: "NONE", hz: 28 },
    strands: { recipe: "WEB_TATTERS", count: 12 }, ring: "SHRED_RING", audio: ["SHRED"], haptic: "WEB_SHRED" },
  WEB_SHRED_THORN: { tier: 1, kind: "SUCCESS", freeze: 0, shake: { add: 0.10, dur: 0.08, dir: "NONE", hz: 28 },
    strands: { recipe: "WEB_TATTERS", count: 12 }, ring: "SHRED_RING",
    particles: [{ recipe: "THORN_SPLAT", count: 8 }], audio: ["SHRED"], haptic: "WEB_SHRED" },
  HIT_BODY: { tier: 3, kind: "SUCCESS", freeze: "BODY", shake: { add: 0.55, dur: 0.40, dir: "EVENT", hz: 22 },
    fov: { pct: -0.04, inS: 0.04, outS: 0.30 }, impactFrame: true,
    flash: { kind: "FX_LIGHT", token: "PEARL", intensity: 24, dur: 0.15, range: 10, target: "WEAVER" },
    rim: { token: "PEARL_RIM", intensity: 4.0, dur: 0.12, target: "WEAVER" }, ca: 8,
    particles: [{ recipe: "WEAVER_HIT", count: 24 }], ring: "BODY_RING", decal: "IMPACT_CRACK",
    audio: ["HIT_BODY"], duck: "HIT", haptic: "HIT_BODY" },
  HIT_BODY_PERFECT: { tier: 3, kind: "SUCCESS", freeze: H.BODY + H.PERFECT_ADD,
    shake: { add: 0.58, dur: 0.42, dir: "EVENT", hz: 22 }, fov: { pct: -0.045, inS: 0.04, outS: 0.30 },
    impactFrame: true,
    flash: { kind: "FX_LIGHT", token: "PEARL", intensity: 24, dur: 0.15, range: 10, target: "WEAVER" },
    rim: { token: "PEARL_RIM", intensity: 4.0, dur: 0.12, target: "WEAVER" }, ca: 8,
    particles: [{ recipe: "WEAVER_HIT", count: 24 }], rings: ["BODY_RING", "PERFECT_STAR"], decal: "IMPACT_CRACK",
    audio: ["HIT_BODY", "PERFECT_BELL"], duck: "HIT", haptic: "HIT_BODY_PERFECT" },
  HIT_CRIT: { tier: 4, kind: "SUCCESS", freeze: "CRIT", shake: { add: 0.65, dur: 0.50, dir: "EVENT", hz: 20 },
    fov: { pct: -0.05, inS: 0.04, outS: 0.30 }, impactFrame: true,
    flash: { kind: "FX_LIGHT", token: "PEARL", intensity: 24, dur: 0.15, range: 10, target: "WEAVER" },
    rim: { token: "PEARL_RIM", intensity: 4.0, dur: 0.12, target: "WEAVER" }, ca: 10,
    particles: [{ recipe: "WEAVER_HIT", count: 36 }, { recipe: "GLASS_SHARD", count: 6 }], ring: "CRIT_BURST",
    decal: "CRIT_SCORCH", audio: ["HIT_CRIT"], duck: "CRIT", haptic: "HIT_CRIT" },
  HIT_CRIT_PERFECT: { tier: 4, kind: "SUCCESS", freeze: H.CRIT + H.PERFECT_ADD,
    shake: { add: 0.70, dur: 0.55, dir: "EVENT", hz: 20 }, fov: { pct: -0.06, inS: 0.04, outS: 0.30 },
    impactFrame: true,
    flash: { kind: "FX_LIGHT", token: "PEARL", intensity: 24, dur: 0.15, range: 10, target: "WEAVER" },
    rim: { token: "PEARL_RIM", intensity: 4.0, dur: 0.12, target: "WEAVER" }, ca: 10,
    particles: [{ recipe: "WEAVER_HIT", count: 36 }, { recipe: "GLASS_SHARD", count: 6 }],
    rings: ["CRIT_BURST", "PERFECT_STAR"], decal: "CRIT_SCORCH", audio: ["HIT_CRIT", "PERFECT_BELL"], duck: "CRIT",
    haptic: "HIT_CRIT_PERFECT" },
  CHAIN_UP: { tier: 1, kind: "SUCCESS", audio: ["PLUCK_CHAIN"] },
  CHAIN_LOST: { tier: 0, strands: { recipe: "CHAIN_UNRAVEL", count: 1 }, audio: ["CHAIN_LOST"] },
  MISS: { tier: 1, kind: "HARM", freeze: 0, audio: ["FWIP"] },
  WHIP_CATCH: { tier: 2, kind: "HARM", freeze: 0, freezeExempt: "05: the miss keeps moving into the catch",
    shake: { add: 0.15, dur: 0.20, dir: "EVENT", hz: 18 }, desat: { amount: 0.15, dur: 0.3 },
    strands: { recipe: "GRIP_FIBRES", count: 4 }, audio: ["WHIP_CRACK"], haptic: "WHIP_CATCH" },
  DROP: { tier: 1, kind: "HARM", freeze: 0, audio: ["PLUCK_DOWN"] },
  HOP: { tier: 1, kind: "NEUTRAL", freeze: 0, shake: { add: 0.05, dur: 0.06, dir: "EVENT", hz: 26 },
    strands: { recipe: "GRIP_FIBRES", count: 4 }, audio: ["WHOOSH_LIGHT"], haptic: "HOP" },
  GLANCE: { tier: 1, kind: "HARM", freeze: 0, shake: { add: 0.10, dur: 0.12, dir: "EVENT", hz: 24 },
    particles: [{ recipe: "GLANCE_SPARK", count: 6 }], ring: "GLANCE_RING", audio: ["GLANCE"], haptic: "GLANCE" },
  FRAY: { tier: 3, kind: "HARM", freeze: "FRAY", shake: { add: 0.50, dur: 0.40, dir: "EVENT", hz: 22 },
    flash: { kind: "RIM", token: "DANGER", intensity: 3.0, dur: 0.12, target: "PLAYER" },
    vignette: { add: 0.6, dur: 0.3 }, desat: { amount: 0.30, dur: 0.3 },
    strands: { recipe: "FRAY_FIBRES", count: 8 }, particles: [{ recipe: "CRACK_SPARK", count: 10 }],
    decal: "FRAY_MARK", audio: ["FRAY_SNAP"], duck: "HURT", haptic: "FRAY" },
  LANDING: { tier: 1, kind: "NEUTRAL", freeze: 0, shake: { add: 0.05, dur: 0.06, dir: "NONE", hz: 26 },
    particles: [{ recipe: "LANDING_DUST", count: 6 }], audio: ["THUD_SOFT"] },

  // ---- 2.2 weaver beats -----------------------------------------------------
  SHOT_CHARGE: { tier: 1, kind: "NEUTRAL", audio: ["WEB_SHOT", "CHARGE_WHISTLE"], duck: "TELEGRAPH" },
  SHOT_REVEAL: { tier: 0, audio: ["THORN_TICK"] },
  SHOT_FIRE: { tier: 1, kind: "NEUTRAL", freeze: 0, shake: { add: 0.06, dur: 0.08, dir: "NONE", hz: 26 },
    flash: { kind: "FX_LIGHT", token: "CAUTION", intensity: 8, dur: 0.12, range: 6 },
    particles: [{ recipe: "MUZZLE", count: 10 }], ring: "MUZZLE_RING", audio: ["THWIP"] },
  SHOT_FIRE_GAUZE: { tier: 1, kind: "NEUTRAL", freeze: 0, shake: { add: 0.06, dur: 0.08, dir: "NONE", hz: 26 },
    flash: { kind: "FX_LIGHT", token: "CAUTION", intensity: 8, dur: 0.12, range: 6 },
    particles: [{ recipe: "MUZZLE", count: 8 }], ring: "MUZZLE_RING", audio: ["THWIP_SOFT"] },
  PUNISH_CHARGE: { tier: 1, kind: "NEUTRAL", audio: ["BOSS_TAUNT", "CHARGE_WHISTLE"], duck: "TELEGRAPH" },
  WEB_SPLAT: { tier: 0, strands: { recipe: "WEB_SPLAT_FIBRE", count: 6 }, decal: "WEB_SPLAT", audio: ["SPLAT"] },
  FLINCH: { tier: 1, kind: "SUCCESS", particles: [{ recipe: "WEAVER_CHIP", count: 4 }], audio: ["BOSS_GRUNT"] },
  EXPOSED_START: { tier: 1, kind: "SUCCESS", ring: "EXPOSED_RING", audio: ["EXPOSED_CHIME"], haptic: "EXPOSED_START" },
  EXPOSED_END: { tier: 0, audio: ["EXPOSED_END"] },
  LUNGE_WINDUP: { tier: 1, kind: "NEUTRAL", floor: { id: "LUNGE_PREP", from: 0.15, to: 0.25, hz: 6 },
    audio: ["BASS_SWELL"], duck: "TELEGRAPH" },
  LUNGE_THRUST: { tier: 2, kind: "NEUTRAL", freeze: 0, freezeExempt: "the player must keep control to dodge",
    shake: { add: 0.30, dur: 0.35, dir: "EVENT", hz: 16 },
    flash: { kind: "RIM", token: "MERCURY", intensity: 1.8, dur: 0.15, target: "WEAVER" },
    particles: [{ recipe: "DUST_TRAIL", count: 10 }], audio: ["LUNGE_RUSH"] },
  LUNGE_WHIFF: { tier: 1, kind: "NEUTRAL", freeze: 0, shake: { add: 0.10, dur: 0.12, dir: "NONE", hz: 22 },
    particles: [{ recipe: "LANDING_DUST", count: 8 }], audio: ["THUD"] },
  SHOCK_WINDUP: { tier: 1, kind: "NEUTRAL", floor: { id: "SHOCK_TELEGRAPH", from: 0.15, to: 0.25, hz: 7 },
    audio: ["SHOCK_HUM"], duck: "TELEGRAPH" },
  SHOCK_BLAST: { tier: 3, kind: "NEUTRAL", freeze: 0, freezeExempt: "the player keeps control; PLAYER_HURT adds 0.08 if it lands",
    shake: { add: 0.50, dur: 0.45, dir: "NONE", hz: 18 },
    flash: { kind: "FX_LIGHT", token: "DANGER", intensity: 20, dur: 0.12, range: 10, target: "WEAVER" },
    particles: [{ recipe: "DUST_RADIAL", count: 20 }, { recipe: "CRACK_SPARK", count: 12 }], ring: "SHOCK_BLAST_RING",
    decal: "BLAST_SCORCH", audio: ["SHOCK_BOOM"], duck: "BLAST", haptic: "SHOCK_BLAST" },
  PHASE_CHANGE: { tier: 4, kind: "NEUTRAL", freeze: TIME.HITSTOP_EXTRA.PHASE,
    shake: { add: 0.75, dur: 0.80, dir: "NONE", hz: 16 }, fov: { pct: -0.03, inS: 0.04, outS: 0.30 },
    slowMo: { id: "PHASE", scale: TIME.SLOWMO.PHASE.scale, holdReal: TIME.SLOWMO.PHASE.hold, rampOutReal: TIME.SLOWMO.PHASE.rampOut },
    flash: { kind: "FX_LIGHT", token: "BROOD", intensity: 20, dur: 0.2, range: 10, target: "WEAVER" },
    impactFrame: true, ca: 10, exposure: { delta: -0.05, dur: 0.4 },
    particles: [{ recipe: "ICHOR_BURST", count: 24 }], ring: "PHASE_RING",
    audio: ["PHASE_STINGER", "BOSS_SCREECH"], duck: "PHASE", haptic: "PHASE_CHANGE" },
  LAMP_DIE: { tier: 0, particles: [{ recipe: "LAMP_EMBER", count: 3 }], audio: ["LAMP_DIE"] },
  FOOTFALL: { tier: 0, audio: ["GAIT_TAP"] },

  // ---- 2.3 harm to the player -------------------------------------------------
  HURT_THORN: { tier: 3, kind: "HARM", freeze: TIME.HITSTOP_EXTRA.PLAYER_HURT,
    shake: { add: 0.45, dur: 0.35, dir: "EVENT", hz: 22 },
    flash: { kind: "RIM", token: "DANGER", intensity: 3.0, dur: 0.12, target: "PLAYER" },
    vignette: { add: 0.6, dur: 0.3 }, desat: { amount: 0.30, dur: 0.3 },
    particles: [{ recipe: "PLAYER_HURT", count: 16 }, { recipe: "THORN_SPLAT", count: 6 }],
    audio: ["HURT_THORN"], duck: "HURT", haptic: "HURT" },
  HURT_SPIKE: { tier: 3, kind: "HARM", freeze: TIME.HITSTOP_EXTRA.PLAYER_HURT,
    shake: { add: 0.45, dur: 0.35, dir: "EVENT", hz: 22 },
    flash: { kind: "RIM", token: "DANGER", intensity: 3.0, dur: 0.12, target: "PLAYER" },
    vignette: { add: 0.6, dur: 0.3 }, desat: { amount: 0.30, dur: 0.3 },
    particles: [{ recipe: "PLAYER_HURT", count: 16 }, { recipe: "SOOT_PUFF", count: 4 }],
    audio: ["HURT_SPIKE"], duck: "HURT", haptic: "HURT" },
  HURT_HEAVY: { tier: 3, kind: "HARM", freeze: TIME.HITSTOP_EXTRA.PLAYER_HURT,
    shake: { add: 0.50, dur: 0.40, dir: "EVENT", hz: 20 },
    flash: { kind: "RIM", token: "DANGER", intensity: 3.0, dur: 0.12, target: "PLAYER" },
    vignette: { add: 0.6, dur: 0.3 }, desat: { amount: 0.30, dur: 0.3 },
    particles: [{ recipe: "PLAYER_HURT", count: 16 }, { recipe: "LANDING_DUST", count: 8 }],
    audio: ["HURT_HEAVY"], duck: "HURT", haptic: "HURT_HEAVY" },
  IFRAME_BLOCK: { tier: 1, kind: "NEUTRAL", freeze: 0, shake: { add: 0.05, dur: 0.06, dir: "EVENT", hz: 26 },
    ring: "BLOCK_RING", audio: ["TINK"] },
  WEBBED: { tier: 2, kind: "NEUTRAL", freeze: 0, freezeExempt: "02 §3.5: a gauze web is not a hit",
    shake: { add: 0.30, dur: 0.30, dir: "EVENT", hz: 20 }, desat: { amount: 0.20, dur: 0.25 },
    strands: { recipe: "WEB_WRAP", count: 10 }, audio: ["WEBBED"], duck: "HURT_HALF", haptic: "WEBBED" },
  STRUGGLE: { tier: 1, kind: "NEUTRAL", freeze: 0, shake: { add: 0.04, dur: 0.06, dir: "EVENT", hz: 26 },
    strands: { recipe: "GRIP_FIBRES", count: 2 }, audio: ["STRUGGLE_TICK"], haptic: "STRUGGLE" },
  WEB_BREAK: { tier: 2, kind: "SUCCESS", freeze: 0, freezeExempt: "control returns at once",
    shake: { add: 0.25, dur: 0.25, dir: "NONE", hz: 22 },
    strands: { recipe: "WEB_BREAK", count: 12 }, ring: "WEB_BREAK_RING", audio: ["WEB_BREAK"], haptic: "WEB_BREAK" },
  LAST_THREAD: { tier: 2, kind: "HARM", freeze: 0, freezeExempt: "a slow-mo beat, not an impact",
    slowMo: { id: "LAST_THREAD", scale: TIME.SLOWMO.LAST_THREAD.scale, holdReal: TIME.SLOWMO.LAST_THREAD.hold,
      rampOutReal: TIME.SLOWMO.LAST_THREAD.rampOut, cooldownReal: TIME.SLOWMO.LAST_THREAD.cooldown },
    audio: ["LAST_THREAD"], haptic: "LAST_THREAD" },
  HEAL: { tier: 1, kind: "SUCCESS", freeze: 0,
    flash: { kind: "RIM", token: "HEAL", intensity: 1.2, dur: 0.2, target: "PLAYER" },
    particles: [{ recipe: "HEAL_PLUS", count: 6 }], ring: "HEAL_RING", audio: ["HEAL_CHIME"], haptic: "HEAL" },

  // ---- 2.4 world ----------------------------------------------------------------
  BUG_POP: { tier: 2, kind: "SUCCESS", freeze: 0, freezeExempt: "the strike continues to the boss",
    shake: { add: 0.20, dur: 0.20, dir: "NONE", hz: 24 },
    particles: [{ recipe: "GLASS_SHARD", count: 10 }, { recipe: "HEAL_PLUS", count: 8 }], ring: "HEAL_RING_POP",
    audio: ["BUG_POP"], haptic: "BUG_POP" },
  CLIMBER_DISARM: { tier: 1, kind: "SUCCESS", freeze: 0, shake: { add: 0.08, dur: 0.08, dir: "NONE", hz: 26 },
    particles: [{ recipe: "CRACK_SPARK", count: 6 }], audio: ["CLANK"], haptic: "CLIMBER_DISARM" },
  SPAWN_WARNING: { tier: 0, audio: ["SPAWN_TICK"] },
  MATERIALIZE_BROOD: { tier: 0, particles: [{ recipe: "MATERIALIZE_BROOD", count: 16 }], ring: "MATERIALIZE_RING_BROOD",
    audio: ["MATERIALIZE"] },
  MATERIALIZE_HEAL: { tier: 0, particles: [{ recipe: "MATERIALIZE_HEAL", count: 12 }], ring: "MATERIALIZE_RING_HEAL",
    audio: ["MATERIALIZE"] },
  PURGE: { tier: 0, strands: { recipe: "PURGE_DISSOLVE", count: 8 } },

  // ---- F5 climax (the sequence lives in CinematicDirector; this is its t = 0 row) ----
  BOSS_KILL: { tier: 5, kind: "SUCCESS", freeze: "KILL", shake: { add: 1.0, dur: 1.20, dir: "EVENT", hz: 16 },
    flash: { kind: "RIM", token: "PEARL_RIM", intensity: 4.0, dur: 0.15, target: "WEAVER" },
    impactFrame: true, ca: 12,
    particles: [{ recipe: "WEAVER_HIT", count: 36 }], ring: "CRIT_BURST",
    audio: ["KILL_IMPACT"], duck: "KILL", haptic: "BOSS_KILL" },
  PLAYER_DEATH: { tier: 5, kind: "HARM", freeze: H.KILL, shake: { add: 1.0, dur: 1.00, dir: "EVENT", hz: 16 },
    flash: { kind: "RIM", token: "DANGER", intensity: 3.2, dur: 0.15, target: "PLAYER" },
    particles: [{ recipe: "PLAYER_HURT", count: 24 }], audio: ["PLAYER_DEATH"], duck: "KILL", haptic: "PLAYER_DEATH" },
} as const satisfies Record<string, FeedbackPreset>;

export type FeedbackPresetId = keyof typeof FEEDBACK_PRESETS;

// ---------------------------------------------------------------------------
// Particles (05 §7.1–7.2; counts are HIGH, LOW = ×0.5 rounded up)
// ---------------------------------------------------------------------------

export const PARTICLES = {
  CAPACITY: { HIGH: { ADD: 160, ALPHA: 96, CONT: 48 }, LOW: { ADD: 80, ALPHA: 48, CONT: 24 } },
  MAX_SCREEN_FRAC: 0.12,
  LOW_COUNT_MULT: 0.5,
  /** Continuous emitters (per second). */
  RATES: { FRAY_FLECKS: [6, 20] as const, WALL_FIBRE: 12, TOW_SCRAPE: 18, ASH_LOOP: 5 },
  RECIPES: {
    GRIP_PUFF: { pool: "ALPHA", token: "PEARL", cell: "TUFT", speed: [2, 5], spread: 160, dir: "EVENT",
      life: [0.35, 0.6], size: [0.18, 0.30], grow: 1.4, drag: 4.0, gravity: -2, stretch: 0, hdr: 0, alpha: 0.85, priority: 1 },
    READY_GLINT: { pool: "ADD", token: "ARC", cell: "SOFT_DOT", speed: [1.5, 1.5], spread: 360, dir: "TANGENT",
      life: [0.25, 0.25], size: [0.10, 0.10], drag: 2.0, gravity: 0, stretch: 0.02, hdr: 1.6, priority: 1, jitter: 1.2 },
    FRAY_FLECKS: { pool: "CONT", token: "DANGER", cell: "FIBRE", speed: [1, 3], spread: 360, dir: "RADIAL",
      life: [0.4, 0.4], size: [0.12, 0.12], drag: 3.0, gravity: -4, stretch: 0.04, hdr: 1.4, priority: 1, jitter: 0.4 },
    CRACK_SPARK: { pool: "ADD", token: "DANGER", cell: "STREAK", speed: [6, 12], spread: 120, dir: "EVENT",
      life: [0.25, 0.4], size: [0.08, 0.08], drag: 3.5, gravity: -10, stretch: 0.05, hdr: 2.2, priority: 2 },
    LOOSE_PUFF: { pool: "ALPHA", token: "PEARL", cell: "TUFT", speed: [3, 6], spread: 60, dir: "NEG_EVENT",
      life: [0.3, 0.3], size: [0.2, 0.2], grow: 1.5, drag: 5.0, gravity: 0, stretch: 0, hdr: 0, alpha: 0.8, priority: 1 },
    LOOSE_SPARK: { pool: "ADD", token: "ARC", cell: "STREAK", speed: [8, 16], spread: 40, dir: "NEG_EVENT",
      life: [0.2, 0.3], size: [0.08, 0.08], drag: 4.0, gravity: 0, stretch: 0.06, hdr: 2.0, priority: 2 },
    SPEED_LINES: { pool: "ADD", token: "ARC", cell: "STREAK", speed: [30, 30], spread: 20, dir: "NEG_EVENT",
      life: [0.15, 0.15], size: [0.05, 0.05], drag: 0, gravity: 0, stretch: 0.08, hdr: 1.0, alpha: 0.25, priority: 1, jitter: 3 },
    GLANCE_SPARK: { pool: "ADD", token: "PEARL", cell: "SOFT_DOT", speed: [4, 8], spread: 90, dir: "EVENT",
      life: [0.25, 0.25], size: [0.10, 0.10], drag: 4.0, gravity: -6, stretch: 0.03, hdr: 1.4, priority: 1 },
    WEAVER_HIT: { parts: [{ recipe: "WEAVER_ICHOR", share: 2 / 3 }, { recipe: "WEAVER_CHIP", share: 1 / 3 }] },
    WEAVER_ICHOR: { pool: "ADD", token: "BROOD", cell: "STREAK", speed: [10, 22], spread: 70, dir: "EVENT",
      life: [0.35, 0.6], size: [0.10, 0.10], drag: 3.0, gravity: -14, stretch: 0.05, hdr: 2.2, priority: 3 },
    WEAVER_CHIP: { pool: "ALPHA", token: "PEARL", cell: "CHIP", speed: [10, 22], spread: 70, dir: "EVENT",
      life: [0.35, 0.6], size: [0.16, 0.16], drag: 3.0, gravity: -14, stretch: 0, hdr: 0, priority: 3 },
    GLASS_SHARD: { pool: "ALPHA", token: "GLASS", cell: "GLASS", speed: [6, 12], spread: 360, dir: "RADIAL",
      life: [0.5, 0.5], size: [0.12, 0.12], drag: 2.5, gravity: -16, stretch: 0, hdr: 0, priority: 3 },
    ICHOR_BURST: { pool: "ADD", token: "BROOD", cell: "SOFT_DOT", speed: [4, 14], spread: 360, dir: "RADIAL",
      life: [0.6, 1.0], size: [0.12, 0.12], drag: 2.0, gravity: -8, stretch: 0.03, hdr: 3.0, priority: 3, jitter: 1.5 },
    PLAYER_HURT: { parts: [{ recipe: "HURT_STREAK", share: 10 / 16 }, { recipe: "HURT_TUFT", share: 6 / 16 }] },
    HURT_STREAK: { pool: "ADD", token: "DANGER", cell: "STREAK", speed: [6, 14], spread: 120, dir: "NEG_EVENT",
      life: [0.3, 0.3], size: [0.08, 0.08], drag: 3.5, gravity: -10, stretch: 0.05, hdr: 2.2, priority: 3 },
    HURT_TUFT: { pool: "ALPHA", token: "PEARL", cell: "TUFT", speed: [6, 14], spread: 120, dir: "NEG_EVENT",
      life: [0.6, 0.6], size: [0.2, 0.2], grow: 1.3, drag: 3.5, gravity: -10, stretch: 0, hdr: 0, priority: 3 },
    THORN_SPLAT: { parts: [{ recipe: "THORN_SPARK", share: 0.5 }, { recipe: "THORN_SOOT", share: 0.5 }] },
    THORN_SPARK: { pool: "ADD", token: "DANGER", cell: "STREAK", speed: [5, 10], spread: 140, dir: "EVENT",
      life: [0.3, 0.3], size: [0.08, 0.08], drag: 3.0, gravity: -6, stretch: 0.04, hdr: 2.2, priority: 2 },
    THORN_SOOT: { pool: "ALPHA", token: "CLIMBER_SHELL", cell: "PUFF", speed: [5, 10], spread: 140, dir: "EVENT",
      life: [0.7, 0.7], size: [0.3, 0.3], grow: 1.8, drag: 3.0, gravity: -6, stretch: 0, hdr: 0, alpha: 0.7, priority: 2 },
    SOOT_PUFF: { pool: "ALPHA", token: "CLIMBER_SHELL", cell: "PUFF", speed: [1, 3], spread: 180, dir: "UP",
      life: [0.8, 0.8], size: [0.35, 0.35], grow: 1.7, drag: 2.0, gravity: 1, stretch: 0, hdr: 0, alpha: 0.7, priority: 1 },
    LANDING_DUST: { pool: "ALPHA", token: "DUST", cell: "PUFF", speed: [1, 4], spread: 180, dir: "UP",
      life: [0.6, 1.0], size: [0.4, 0.4], grow: 2.25, drag: 2.5, gravity: 0.5, stretch: 0, hdr: 0, alpha: 0.55, priority: 1 },
    DUST_RADIAL: { pool: "ALPHA", token: "DUST", cell: "PUFF", speed: [1, 4], spread: 360, dir: "RADIAL",
      life: [0.6, 1.0], size: [0.4, 0.4], grow: 2.25, drag: 2.5, gravity: 0.5, stretch: 0, hdr: 0, alpha: 0.55, priority: 1, jitter: 3 },
    DUST_TRAIL: { pool: "ALPHA", token: "DUST", cell: "PUFF", speed: [1, 4], spread: 180, dir: "NEG_EVENT",
      life: [0.6, 1.0], size: [0.4, 0.4], grow: 2.25, drag: 2.5, gravity: 0.5, stretch: 0, hdr: 0, alpha: 0.5, priority: 1, jitter: 1.5 },
    HEAL_PLUS: { pool: "ADD", token: "HEAL", cell: "PLUS", speed: [1, 3], spread: 60, dir: "UP",
      life: [0.6, 0.6], size: [0.18, 0.18], drag: 1.5, gravity: 2, stretch: 0, hdr: 1.6, priority: 2, jitter: 0.4 },
    LAMP_EMBER: { pool: "ADD", token: "SODIUM_HAZE", cell: "SOFT_DOT", speed: [0, 1], spread: 60, dir: "DOWN",
      life: [1.2, 1.2], size: [0.06, 0.06], drag: 0.5, gravity: -3, stretch: 0, hdr: 0.9, priority: 1 },
    WALL_FIBRE: { pool: "CONT", token: "PEARL", cell: "FIBRE", speed: [2, 4], spread: 50, dir: "UP",
      life: [0.3, 0.3], size: [0.10, 0.10], drag: 3.0, gravity: 0, stretch: 0.04, hdr: 1.2, priority: 1 },
    TOW_SCRAPE: { pool: "CONT", token: "PEARL", cell: "SOFT_DOT", speed: [2, 4], spread: 50, dir: "UP",
      life: [0.3, 0.3], size: [0.10, 0.10], drag: 3.0, gravity: 0, stretch: 0.04, hdr: 1.2, priority: 1 },
    ASH_FALL: { pool: "ALPHA", token: "ASH", cell: "ASH", speed: [0.6, 0.6], spread: 30, dir: "DOWN",
      life: [6.0, 6.0], size: [0.08, 0.08], drag: 0, gravity: 0, stretch: 0, hdr: 0, alpha: 0.9, priority: 1, jitter: 15 },
    MATERIALIZE_BROOD: { pool: "ADD", token: "BROOD", cell: "SOFT_DOT", speed: [6, 8], spread: 360, dir: "RADIAL",
      life: [0.45, 0.45], size: [0.12, 0.12], drag: 0, gravity: 0, stretch: 0.03, hdr: 1.6, priority: 2 },
    MATERIALIZE_HEAL: { pool: "ADD", token: "HEAL", cell: "SOFT_DOT", speed: [6, 8], spread: 360, dir: "RADIAL",
      life: [0.45, 0.45], size: [0.12, 0.12], drag: 0, gravity: 0, stretch: 0.03, hdr: 1.6, priority: 2 },
    MUZZLE: { pool: "ADD", token: "CAUTION", cell: "STREAK", speed: [14, 26], spread: 35, dir: "EVENT",
      life: [0.15, 0.35], size: [0.08, 0.08], drag: 4.0, gravity: 0, stretch: 0.05, hdr: 1.8, priority: 2 },
    PEARL_SPARK: { pool: "ADD", token: "PEARL", cell: "SOFT_DOT", speed: [4, 9], spread: 360, dir: "RADIAL",
      life: [0.25, 0.45], size: [0.10, 0.10], drag: 3.0, gravity: -8, stretch: 0.03, hdr: 1.6, priority: 1 },
  } as const satisfies Record<ParticleRecipeId, ParticleRecipe | CompositeRecipe>,
} as const;

// ---------------------------------------------------------------------------
// Rings (05 §7.3)
// ---------------------------------------------------------------------------

export const RINGS = {
  POOL: 16,
  Z: -0.5,
  RECIPES: {
    GRIP_RING: { token: "PEARL", variant: "SOLID", r0: 0.3, r1: 1.2, T: 0.12, thickness: 0.06, alpha: 0.35, hdr: 1.2 },
    READY_PING: { token: "ARC", variant: "SOLID", r0: 1.6, r1: 1.4, T: 0.12, thickness: 0.06, alpha: 0.6, hdr: 2.5 },
    PERFECT_STAR: { token: "ARC", variant: "STAR", r0: 0.4, r1: 2.2, T: 0.15, thickness: 0.08, alpha: 0.9, hdr: 2.5 },
    SHRED_RING: { token: "SPOILED_SILK", variant: "SOLID", r0: 0.5, r1: 2.4, T: 0.15, thickness: 0.10, alpha: 0.6, hdr: 1.0 },
    WEB_BREAK_RING: { token: "SPOILED_SILK", variant: "SOLID", r0: 0.8, r1: 3.0, T: 0.25, thickness: 0.10, alpha: 0.6, hdr: 1.0 },
    BODY_RING: { token: "PEARL", variant: "SOLID", r0: 0.6, r1: 3.5, T: 0.20, thickness: 0.12, alpha: 0.7, hdr: 1.6 },
    CRIT_BURST: { token: "ARC", variant: "NOTCHED_3", r0: 0.0, r1: 6.0, T: 0.25, thickness: 0.18, alpha: 1.0, hdr: 3.0 },
    GLANCE_RING: { token: "PEARL", variant: "SOLID", r0: 0.3, r1: 1.5, T: 0.12, thickness: 0.05, alpha: 0.4, hdr: 1.2 },
    BLOCK_RING: { token: "PEARL", variant: "SOLID", r0: 0.5, r1: 1.6, T: 0.12, thickness: 0.05, alpha: 0.4, hdr: 1.2 },
    HEAL_RING: { token: "HEAL", variant: "SOLID", r0: 0.6, r1: 1.8, T: 0.25, thickness: 0.08, alpha: 0.6, hdr: 1.6 },
    HEAL_RING_POP: { token: "HEAL", variant: "SOLID", r0: 0.5, r1: 3.0, T: 0.25, thickness: 0.08, alpha: 0.6, hdr: 1.6 },
    EXPOSED_RING: { token: "ARC", variant: "NOTCHED_3", r0: 1.0, r1: 3.0, T: 0.3, thickness: 0.08, alpha: 0.7, hdr: 2.5 },
    PHASE_RING: { token: "BROOD", variant: "HATCHED", r0: 4.4, r1: 20.0, T: 0.6, thickness: 0.35, alpha: 0.8, hdr: 2.0 },
    KILL_RING_1: { token: "PEARL_RIM", variant: "SOLID", r0: 4.4, r1: 12, T: 0.4, thickness: 0.3, alpha: 1.0, hdr: 2.0 },
    KILL_RING_2: { token: "BROOD", variant: "HATCHED", r0: 4.4, r1: 18, T: 0.6, thickness: 0.3, alpha: 1.0, hdr: 2.5 },
    KILL_RING_3: { token: "ARC", variant: "NOTCHED_3", r0: 4.4, r1: 26, T: 0.9, thickness: 0.3, alpha: 1.0, hdr: 3.0 },
    MUZZLE_RING: { token: "CAUTION", variant: "SOLID", r0: 0.4, r1: 1.6, T: 0.15, thickness: 0.08, alpha: 0.7, hdr: 1.8 },
    MATERIALIZE_RING_BROOD: { token: "BROOD", variant: "SOLID", r0: 3.0, r1: 0.4, T: 0.45, thickness: 0.08, alpha: 0.7, hdr: 1.6 },
    MATERIALIZE_RING_HEAL: { token: "HEAL", variant: "SOLID", r0: 3.0, r1: 0.4, T: 0.45, thickness: 0.08, alpha: 0.7, hdr: 1.6 },
    SHOCK_BLAST_RING: { token: "DANGER", variant: "SOLID", r0: 4.4, r1: 6.8, T: 0.25, thickness: 0.25, alpha: 0.9, hdr: 2.5 },
  } as const satisfies Record<RingRecipeId, RingRecipe>,
} as const;

// ---------------------------------------------------------------------------
// Strands (05 §7.4)
// ---------------------------------------------------------------------------

export const STRANDS = {
  POOL: { HIGH: 96, LOW: 48 }, SEGMENTS: { HIGH: 4, LOW: 3 }, GRAVITY: -6, DRAG: 2.5,
  REDUCED_MOTION_FLUTTER: 0.3,
  RECIPES: {
    GRIP_FIBRES: { token: "PEARL", tipToken: "PEARL", length: [0.4, 0.7], width: 0.03, speed: [1, 3], life: 0.6,
      flutterAmp: 0.15, flutterHz: 3, dir: "AWAY_WALL", jitter: 0.2 },
    WEB_TATTERS: { token: "SPOILED_SILK", tipToken: "SPOILED_FRESH", length: [0.6, 1.2], width: 0.06, speed: [4, 9],
      life: 0.9, flutterAmp: 0.25, flutterHz: 2.5, dir: "RADIAL", jitter: 0.6 },
    WEB_BREAK: { token: "SPOILED_FRESH", tipToken: "SPOILED_FRESH", length: [1.0, 1.2], width: 0.08, speed: [3, 8],
      life: 1.1, flutterAmp: 0.3, flutterHz: 2, dir: "RADIAL", jitter: 0.3 },
    WEB_WRAP: { token: "SPOILED_FRESH", tipToken: "SPOILED_SILK", length: [0.6, 1.0], width: 0.05, speed: [2, 4],
      life: 0.5, flutterAmp: 0.2, flutterHz: 3, dir: "INWARD", jitter: 1.6 },
    WEB_SPLAT_FIBRE: { token: "SPOILED_FRESH", tipToken: "SPOILED_SILK", length: [0.4, 0.8], width: 0.04, speed: [1, 3],
      life: 0.7, flutterAmp: 0.2, flutterHz: 2, dir: "RADIAL" },
    FRAY_FIBRES: { token: "PEARL", tipToken: "THREAD", length: [0.5, 1.0], width: 0.04, speed: [3, 6], life: 0.9,
      flutterAmp: 0.35, flutterHz: 4, dir: "RADIAL" },
    CHAIN_UNRAVEL: { token: "THREAD", tipToken: "THREAD", length: [2.0, 2.0], width: 0.035, speed: [1, 1], life: 0.8,
      flutterAmp: 0.3, flutterHz: 2, dir: "DOWN" },
    TETHER_SEVER: { token: "THREAD", tipToken: "THREAD", length: [1.5, 3.0], width: 0.05, speed: [2, 6], life: 2.0,
      flutterAmp: 0.4, flutterHz: 1.5, dir: "RADIAL", jitter: 0.5 },
    VICTORY_BURST: { token: "PEARL", tipToken: "ARC", length: [2.0, 4.5], width: 0.05, speed: [18, 18], life: 1.2,
      flutterAmp: 0.25, flutterHz: 0.8, dir: "RADIAL", drag: 3.0, gravity: 0, hang: 4.0, hangGravity: -0.5, hdr: 1.8 },
    PURGE_DISSOLVE: { token: "SPOILED_SILK", tipToken: "ASH", length: [0.5, 1.0], width: 0.04, speed: [1, 2], life: 0.6,
      flutterAmp: 0.2, flutterHz: 2, dir: "RADIAL", jitter: 6 },
  } as const satisfies Record<StrandRecipeId, StrandRecipe>,
} as const;

// ---------------------------------------------------------------------------
// Decals (05 §7.5; R6: |x| ≤ LANE_X is transient)
// ---------------------------------------------------------------------------

export const DECALS = {
  POOL: 24, Z_PLANE: -0.45, BACKWALL_Z: 20, LANE_X: 8, LANE_MAX_LIFE: 1.0, WALL_INSET: 0.05,
  RECIPES: {
    GRIP_SMEAR: { mode: "WALL", glyph: "SMEAR", token: "PEARL", blend: "ALPHA", alpha: 0.25, sizeX: 0.8, sizeY: 1.4,
      life: 6, fade: 2, maxAlive: 10 },
    WEB_SPLAT: { mode: "PLANE", glyph: "RADIAL_WEB", token: "SPOILED_SILK", blend: "ALPHA", alpha: 0.55, sizeX: 1.6,
      sizeY: 1.6, life: 8, fade: 2, maxAlive: 8 },
    FRAY_MARK: { mode: "WALL", glyph: "FIBRE_FAN", token: "ASH", blend: "ALPHA", alpha: 0.5, sizeX: 1.0, sizeY: 1.0,
      life: 3, fade: 1, maxAlive: 3 },
    IMPACT_CRACK: { mode: "BACKWALL_PROJECTED", glyph: "CRACK", token: "VOID", blend: "MULTIPLY", alpha: 0.35, sizeX: 3.0,
      sizeY: 3.0, life: 1.0, fade: 0.6, maxAlive: 4 },
    CRIT_SCORCH: { mode: "BACKWALL_PROJECTED", glyph: "RING_NOTCHED_3", token: "VOID", blend: "MULTIPLY", alpha: 0.5,
      sizeX: 6.0, sizeY: 6.0, life: 1.0, fade: 0.6, maxAlive: 2 },
    BLAST_SCORCH: { mode: "BACKWALL_PROJECTED", glyph: "RING_HATCHED", token: "VOID", blend: "MULTIPLY", alpha: 0.4,
      sizeX: 13.6, sizeY: 13.6, life: 1.0, fade: 0.6, maxAlive: 1 },
    KILL_SCAR: { mode: "BACKWALL_PROJECTED", glyph: "CRACK", token: "VOID", blend: "MULTIPLY", alpha: 0.6, sizeX: 14,
      sizeY: 14, life: Number.POSITIVE_INFINITY, fade: 0, maxAlive: 1 },
  } as const satisfies Record<DecalRecipeId, DecalRecipe>,
} as const;

// ---------------------------------------------------------------------------
// Haptics (05 §10; patterns from the §2 haptic column)
// ---------------------------------------------------------------------------

export const HAPTICS = {
  RATE_LIMIT_MS: 50, LOW_MAG: 0.5, LOW_DUR: 0.7,
  PATTERNS: {
    GRIP: { vibrate: [12], pad: [0, 0.15, 40] },
    READY: { vibrate: [20], pad: [0, 0.2, 50] },
    STRAIN_CRACK: { vibrate: [8], pad: [0.05, 0.1, 30] },
    LOOSE_STRAINED: { vibrate: [25], pad: [0.1, 0.3, 60] },
    LOOSE_READY: { vibrate: [25], pad: [0.15, 0.35, 60] },
    LOOSE_PERFECT: { vibrate: [25, 20, 15], pad: [0.2, 0.5, 70] },
    WEB_SHRED: { vibrate: [10], pad: [0.05, 0.1, 40] },
    HIT_BODY: { vibrate: [30, 40, 40], pad: [0.45, 0.6, 110] },
    HIT_BODY_PERFECT: { vibrate: [30, 40, 50], pad: [0.5, 0.6, 120] },
    HIT_CRIT: { vibrate: [30, 40, 60], pad: [0.65, 0.8, 140] },
    HIT_CRIT_PERFECT: { vibrate: [30, 40, 60, 30, 30], pad: [0.72, 0.85, 160] },
    WHIP_CATCH: { vibrate: [15], pad: [0.15, 0.3, 60] },
    HOP: { vibrate: [8], pad: [0, 0.1, 30] },
    GLANCE: { vibrate: [10], pad: [0.1, 0.15, 40] },
    FRAY: { vibrate: [60], pad: [0.55, 0.4, 150] },
    EXPOSED_START: { vibrate: [15], pad: [0, 0.15, 40] },
    SHOCK_BLAST: { vibrate: [40], pad: [0.4, 0.3, 180] },
    PHASE_CHANGE: { vibrate: [60, 40, 80], pad: [0.8, 0.5, 300] },
    BOSS_KILL: { vibrate: [80], pad: [1.0, 1.0, 400] },
    BOSS_SHATTER: { vibrate: [120, 60, 80], pad: [0.5, 0.3, 600] },
    HURT: { vibrate: [40, 30, 20], pad: [0.5, 0.3, 120] },
    HURT_HEAVY: { vibrate: [50, 30, 30], pad: [0.55, 0.4, 150] },
    WEBBED: { vibrate: [30], pad: [0.1, 0.25, 90] },
    STRUGGLE: { vibrate: [6], pad: [0, 0.1, 25] },
    WEB_BREAK: { vibrate: [20, 20, 30], pad: [0.2, 0.4, 90] },
    LAST_THREAD: { vibrate: [30, 80, 30], pad: [0.2, 0.3, 200] },
    HEAL: { vibrate: [10], pad: [0, 0.1, 30] },
    BUG_POP: { vibrate: [15], pad: [0.1, 0.25, 60] },
    CLIMBER_DISARM: { vibrate: [8], pad: [0.05, 0.1, 30] },
    PLAYER_DEATH: { vibrate: [150, 80, 200], pad: [1.0, 0.6, 500] },
    UI_MOVE: { vibrate: [], pad: [0, 0.05, 20] },
    UI_CONFIRM: { vibrate: [], pad: [0, 0.3, 40] },
    UI_STEP: { vibrate: [10], pad: [0, 0, 0] },
    LUNGE_PREP_FLOOR: { vibrate: [], pad: [0.05, 0, 0] },
  } as const satisfies Record<HapticId, HapticPattern>,
} as const;

// ---------------------------------------------------------------------------
// Death presentation (TD4 / TD5): 05 §7.9–7.10 rows re-attached to 03 beats.
// Times are real seconds; the self-timed fallback (no EncounterFlow running)
// fires each beat at its 03 timestamp.
// ---------------------------------------------------------------------------

export const DEATH_PRESENTATION = {
  BOSS: {
    /**
     * Self-timed fallback when no EncounterFlow publishes ENCOUNTER_BEAT (the
     * legacy GameDirector ends the run at ~3.5 s real): 05 §7.9's own clock,
     * expressed as 03 beat ids. Seconds after the killing contact.
     */
    FALLBACK_AT: { KILL: 0, CONVULSE: 0.25, LEGS_FAIL: 0.25, IMPACT_BELOW: 1.25, VICTORY_BURST: 1.25,
      LAMPS_RETURN: 2.2, RESULTS: 4.2 } as Readonly<Partial<Record<EncounterBeatId, number>>>,
    CONVULSE_ICHOR_RATE: 20, CONVULSE_ICHOR_COUNT: 16,
    SHATTER_SHAKE: { add: 0.80, dur: 0.90, hz: 14 },
    FX_LIGHT: { token: "BROOD", intensity: 24, range: 10, dur: 0.4 },
    CA: { amount: 12, dur: 0.4 },
    RING_SPACING: 0.12,
    ICHOR: 40,
    /** Shards arc up from the bottom edge (03): spawn this far below the frame centre. */
    BELOW_FRAME_Y: -15,
  },
  PLAYER: {
    FALLBACK_AT: { DEFEAT_HIT: 0, DEFEAT_SLOWMO: 0.12, DEFEAT_GATHER: 0.92, DEFEAT_WRAP: 2.6, DEFEAT_CARD: 3.2 } as Readonly<Partial<Record<EncounterBeatId, number>>>,
    DESAT: { amount: 0.6, dur: 1.0 },
    ASH_COUNT: 120,
    SEVER_STRANDS: 10,
  },
} as const;

/** Preset hotkeys for `?feeldebug` (Shift+1…9), in order. */
export const FEEL_DEBUG_HOTKEYS: readonly FeedbackPresetId[] = [
  "GRIP", "LOOSE_PERFECT", "HIT_BODY", "HIT_CRIT_PERFECT", "FRAY", "HURT_THORN", "WEB_BREAK", "SHOCK_BLAST", "PHASE_CHANGE",
];
