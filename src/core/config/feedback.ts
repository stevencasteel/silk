/**
 * Feedback presets and VFX pools (05 §3.2, §7, §10, §11). WP0 stub: the
 * schema plus the skeleton values the docs give; WP4 fills the recipes and
 * one preset per matrix row of 05 §2. Owner: WP4.
 *
 * TD8: the preset `callout` field is removed. Gameplay owners publish
 * CALLOUT_REQUESTED themselves.
 * TD4: boss/player death presentation keys live in DEATH_PRESENTATION and are
 * attached to 03's beat ids (EncounterBeatId), not to 05's own timestamps.
 */
import type { PaletteToken } from "../engine/Palette";
import type { SlowMoId } from "../engine/SimClock";
import type { EncounterBeatId } from "../../contracts/GameplayTypes";
import type { HitStopKey } from "./attack";
import type { CueId, DuckId } from "./audio";

export type FeedbackPresetId = string;
export type FloorId = "STRAINED" | "TOW" | "LUNGE_PREP" | "SHOCK_TELEGRAPH";
export type ParticleRecipeId = string;
export type RingRecipeId = string;
export type StrandRecipeId = string;
export type DecalRecipeId = string;
export type HapticId = string;

export interface FeedbackPreset {
  tier: 0 | 1 | 2 | 3 | 4 | 5;
  freeze?: number | HitStopKey;            // seconds, or a key into ATTACK.HITSTOP
  freezeExempt?: string;                   // reason, required when a tier ≥ 2 preset has no freeze
  shake?: { add: number; dur?: number; dir?: "EVENT" | "NEG_EVENT" | "NONE"; hz?: number };
  floor?: { id: FloorId; from: number; to: number; hz: number };     // set/cleared by START/END events
  fov?: { pct: number; inS: number; outS: number };
  roll?: number;                           // degrees, spring kick
  slowMo?: { id: SlowMoId; scale: number; holdReal: number; rampOutReal: number; cooldownReal?: number };
  flash?: { kind: "FX_LIGHT" | "RIM" | "VIGNETTE"; token: PaletteToken; intensity: number; dur: number; range?: number };
  impactFrame?: boolean;
  ca?: number;
  desat?: { amount: number; dur: number };
  vignette?: { add: number; dur: number };
  particles?: ReadonlyArray<{ recipe: ParticleRecipeId; count: number }>;
  ring?: RingRecipeId;
  strands?: { recipe: StrandRecipeId; count: number };
  decal?: DecalRecipeId;
  audio?: ReadonlyArray<CueId>;
  duck?: DuckId;
  haptic?: HapticId;
}

/** One entry per matrix row of 05 §2 (WP4 fills). */
export const FEEDBACK_PRESETS: Readonly<Record<FeedbackPresetId, FeedbackPreset>> = {};

export const PARTICLES = {
  CAPACITY: { HIGH: { ADD: 160, ALPHA: 96, CONT: 48 }, LOW: { ADD: 80, ALPHA: 48, CONT: 24 } },
  MAX_SCREEN_FRAC: 0.12,
  RECIPES: {} as Readonly<Record<ParticleRecipeId, unknown>>, // §7.2 rows (WP4)
} as const;

export const RINGS = {
  POOL: 16,
  RECIPES: {} as Readonly<Record<RingRecipeId, unknown>>, // §7.3 rows (WP4)
} as const;

export const STRANDS = {
  POOL: { HIGH: 96, LOW: 48 }, SEGMENTS: { HIGH: 4, LOW: 3 }, GRAVITY: -6, DRAG: 2.5,
  RECIPES: {} as Readonly<Record<StrandRecipeId, unknown>>, // §7.4 rows (WP4)
} as const;

export const DECALS = {
  POOL: 24, Z_PLANE: -0.45, BACKWALL_Z: 20, LANE_X: 8, LANE_MAX_LIFE: 1.0,
  RECIPES: {} as Readonly<Record<DecalRecipeId, unknown>>, // §7.5 rows (WP4)
} as const;

export const HAPTICS = {
  RATE_LIMIT_MS: 50, LOW_MAG: 0.5, LOW_DUR: 0.7,
  PATTERNS: {} as Readonly<Record<HapticId, unknown>>, // §2 haptic column (WP4)
} as const;

/** Per-beat presentation for the SEVER (boss) and Wrapped (player) sequences (TD4/TD5). */
export const DEATH_PRESENTATION = {
  BOSS: {} as Readonly<Partial<Record<EncounterBeatId, FeedbackPresetId>>>,   // 05 §7.9 rows keyed to 03 §6.4 beats
  PLAYER: {} as Readonly<Partial<Record<EncounterBeatId, FeedbackPresetId>>>, // 05 §7.10 rows keyed to 03 §6.5 beats
} as const;
