/**
 * World art: shaft materials, lighting rig, IBL studio, post, phase
 * lighting, Halo, composition, Signal Assist and value targets
 * (02_art_bible.md §5–§10, §15). Owner: WP6.
 *
 * `PHASE_LIGHTING`, `HALO`, `SIGNAL_ASSIST`, `VALUE_TARGETS` are verbatim from
 * 02 §15. The other blocks are WP0 transcriptions of the 02 tables so WP6
 * starts from the spec values; WP6 owns and may reshape them.
 * Colours are PaletteToken names only (no hex outside Palette.ts).
 */
import type { PaletteToken } from "../engine/Palette";

interface ShaftMaterial {
  albedo: PaletteToken;
  texture?: string;
  metallic: number;
  roughness: number | "NR";
  baseRough?: number;
  emissiveMax?: number;
  notes?: string;
}

/** 02 §7.8 shaft surfaces. */
export const WORLD_MATERIALS = {
  CLING_WALL: { albedo: "CLING_CONCRETE", texture: "T01", metallic: 0, roughness: "NR", baseRough: 0.85,
                notes: "sheen PEARL 0.35, sheen.texture = residue mask smoothstep(0.55, 0.75, highpassLuma)" },
  BACK_PANEL: { albedo: "BACK_PANEL", texture: "T02", metallic: 0.6, roughness: "NR", baseRough: 0.6,
                notes: "detail normal strength 0.5 (R6)" },
  GIRDER: { albedo: "STEEL", texture: "T03", metallic: 0.85, roughness: 0.55 },
  BRACKET: { albedo: "PRIMER", texture: "T03", metallic: 0.2, roughness: 0.7, notes: "never emissive" },
  LAMP_GLASS: { albedo: "SODIUM_GLASS", metallic: 0, roughness: 0.2, emissiveMax: 0.9, notes: "glow 0.3, below bloom threshold" },
  LAMP_CAGE: { albedo: "STEEL", metallic: 0.85, roughness: 0.55 },
  STENCIL: { albedo: "STENCIL", texture: "T05w", metallic: 0, roughness: 0.8, notes: "unlit paint" },
} as const satisfies Record<string, ShaftMaterial>;

export const SODIUM_POOLS = { RADIUS: 3.5, TOKEN: "SODIUM_HAZE", ALPHA: 0.10, MIN_ABS_X: 11 } as const;
export const GRIME_DECALS = { TEXTURE: "T05", OPACITY: 0.6, MIN_ABS_X: 8 } as const;

/** 02 §8: the 8-light rig (replaces LIGHTING_RIG; old key untouched until INT). */
export const LIGHTING_RIG_V2 = {
  KEY: { type: "directional", token: "MERCURY", intensity: 1.8, dir: [0.15, -1, 0.35], shadows: true },
  RIM: { type: "directional", token: "MERCURY", intensity: 1.6, dir: [0, -0.45, -0.89] },
  AMBIENT: { type: "hemispheric", sky: "FAR_WALL", skyMult: 1.6, ground: "SODIUM_LIGHT", groundMult: 0.12, intensity: 0.35 },
  TETHER_LIGHT: { type: "point", range: 12, highTierOnly: true },   // colour/intensity per PowerVisual (POWER_VISUALS)
  WEAVER_LIGHT: { type: "point", range: 16, intensityByState: { IDLE: 10, WINDUP: 18, ACTIVE: 24, DEAD: 0 } },
  WEAVER_RIM_SPOT: { type: "spot", token: "MERCURY", intensity: 160, thrustMult: 1.8, thrustRamp: 0.1, p3Mult: 1.4,
                     range: 34, offset: [0, 10, 8] },
  PLAYER_CANDLE: { type: "point", token: "CANDLE", intensity: 12, wallStickAdd: 6, wallStickRamp: 0.15, range: 9 },
  FX_FLASH: { type: "point", maxIntensity: 24, countedAbove: 12, maxRange: 10 },
} as const;

/** 02 §8 IBL studio (captured once). */
export const ENV_STUDIO = {
  DOME: { bottom: "VOID", top: "FAR_WALL" },
  STRIPS: [
    { token: "SODIUM_LIGHT", hdr: 3.0, at: "TOP_LEFT" },
    { token: "SODIUM_LIGHT", hdr: 3.0, at: "RIGHT" },
    { token: "MERCURY", hdr: 2.5, at: "TOP" },
    { token: "MERCURY", hdr: 2.5, at: "BACK" },
    { token: "PEARL", hdr: 1.5, at: "LOW_FRONT" },
  ],
} as const;

/** 02 §10 colour grade and post (replaces POST_PROCESSING_PRESETS; old key untouched until INT). */
export const POST_V2 = {
  TONEMAP: "ACES", EXPOSURE: 1.0, CONTRAST: 1.15,
  CURVES: {
    GLOBAL_SATURATION: 0,
    SHADOWS: { hue: 205, density: 10, saturation: -35, exposure: -4 },
    MIDTONES: { hue: 0, density: 0, saturation: -10 },
    HIGHLIGHTS: { hue: 38, density: 8, saturation: 10, exposure: 0 },
  },
  LUT_URL: null,
  BLOOM: { threshold: 1.0, weight: 0.35, kernel: 64, scale: 0.5 },
  GLOW_LAYER: { intensity: 0.6, blurKernel: { HIGH: 32, LOW: 16 } },
  VIGNETTE: { token: "VOID", weight: 1.4, DAMAGE_PULSE: { add: 0.6, dur: 0.3 }, LOW_HP: { add: 0.4, hz: 0.5 } },
  DESAT: { DAMAGE: { amount: -30, dur: 0.3 }, WEBBED: { amount: -20, dur: 0.25 } },
  GRAIN: { amount: 3, animatedOnHigh: true, offOnLow: true },
  CA: { BOSS_HIT: 8, BOSS_DEATH: 12, CAP: 12, PLAYER_DAMAGE: 0 },
  STRIKE_VIGNETTE_ADD: 0.2,
} as const;

export const PHASE_LIGHTING = {
  P2: { DEAD_FRACTION: 0.5, DIE_STAGGER: 0.4, FADE: 0.6, GODRAYS: 2, GODRAY_ALPHA: 0.08, HIGHLIGHT_DENSITY: 5 },
  P3: { DIE_STAGGER: 0.3, GODRAYS: 0, BEACONS: 2, BEACON_REV_PER_S: 0.25, BEACON_SWEEP_DEG: 35,
        BEACON_ALPHA: 0.08, BEACON_ANGLE_DEG: 18, RIM_SPOT_SCALE: 1.4, SHADOWS_HUE: 220, HIGHLIGHT_DENSITY: 3 },
  LAMP_SPACING: 12, DEAD_GLASS_EMISSIVE: 0.03, POOL_RADIUS: 3.5, POOL_ALPHA: 0.10, HALO_SPRITE_ALPHA: 0.12,
} as const;

export const HALO = { Z: 14, WIDTH: 34, HEIGHT: 16, EMISSIVE: 0.9, TELEGRAPH_DIM: 0.6,
  DIM_IN: 0.35, DIM_OUT: 0.5, P2_SCALE: 0.7, P3_EMISSIVE: 0.6, FAN_REV_PER_S: 0.1 } as const;

/** 02 §6 portrait composition (28.4 u play width, camera z = −38). */
export const COMPOSITION = {
  PLAY_WIDTH: 28.4, CAMERA_Z: -38,
  BANDS: { HALO_TOP: 0.28, DARK_MID: 0.44, COCOON_BOTTOM: 0.28 },
  LAYERS: {
    L0_FAR: { z: 40, parallax: 0.5, token: "FAR_WALL" },
    L1_BACK: { z: 20, parallax: 1.0 },
    L1_5_HALO: { z: 14, parallax: 0 /* camera-locked */ },
    L2_PLAY: { z: 0, parallax: 1.0, wallX: 14.2, decalZ: -0.5 },
    L3_FORE: { z: -12, parallax: 1.4, token: "VOID", outerFrac: 0.12, perScreen: [2, 4] },
  },
  STENCIL: { EVERY_M: 10, HEIGHT: 1.6, MIN_ABS_X: 8 },
} as const;

export const SIGNAL_ASSIST = { OUTLINE_WIDTH: 0.04, HATCH_WIDTH_MULT: 2, EDGE_WIDTH_MULT: 2,
  ENV_ALBEDO_SCALE: 0.7, POOL_ALPHA_SCALE: 0.5 } as const;

export const VALUE_TARGETS = { T0: [85, 98], T2_BODY: [10, 25], T2_RIM: 70, HALO: [45, 55], T3: [10, 40],
  T4: [15, 35], T5: [2, 10], SIGNAL_BG_MIN_DL: 15, LANE_X: 8, LANE_STD_MAX: 6, PAIR_DE_MIN: 30, PAIR_DL_MIN: 15 } as const;
