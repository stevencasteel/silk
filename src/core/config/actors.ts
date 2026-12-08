/**
 * Actor art: player silk, tether, Weaver chitin/eyes/shards, telegraph VFX,
 * cocoon ring and strike reticle (02 §3, §7.1–7.3, §15; 01 §6.3, §8.2).
 * Owner: WP7.
 *
 * `TELEGRAPH_VFX` and `ART_PHASES` are verbatim from 02 §15 (ART_PHASES.HP_FRAC
 * reads WEAVER_ENCOUNTER.PHASE_HP_FRAC, per 03 §12). The material blocks are
 * WP0 transcriptions of the 02 §7 tables so WP7 starts from the spec values.
 * Colours are PaletteToken names only.
 */
import { WEAVER_ENCOUNTER } from "./encounter";

export const ACTOR_MATERIALS = {
  PLAYER_SILK: {
    albedo: "PEARL", texture: "T09", metallic: 0, roughness: 0.35,
    anisotropy: { intensity: 0.80 },
    sheen: { token: "PEARL", intensity: 0.6, roughness: 0.4, albedoScaling: true },
    emissive: { token: "PEARL", intensity: 0.08 },
    rim: { intensity: 1.5, power: 3.0 },
    woundBands: { count: 3, radius: 0.035, at: [0.3, 0.5, 0.7], tiltDeg: 8 },
    glow: 0.6,
    hurt: { token: "DANGER", intensity: 3.0, dur: 0.12 },
  },
  TETHER: {
    albedo: "THREAD", texture: "T10", sides: { HIGH: 12, LOW: 8 }, pathPoints: 24,
    metallic: 0, roughness: 0.4, glow: 0.80,
    vibMax: 0.12, vibMaxReduced: 0.02,
  },
  WEAVER_CHITIN: {
    albedo: "CHITIN", texture: "T06", metallic: 0, roughness: 0.45, roughnessNrRange: 0.15,
    clearCoat: { intensity: 1, roughness: 0.08, ior: 1.5 },
    iridescence: { intensity: 0.6, ior: 1.3, minNm: 260, maxNm: 380, exposedScale: 0.3 },
    hitRim: { token: "PEARL_RIM", intensity: 4.0, dur: 0.12 },
    exposedDesat: { token: "CHITIN_EXPOSED", mix: 0.4 },
    jointToken: "CHITIN_JOINT",
  },
  WEAVER_EYE: { albedo: "ASH", clearCoat: { intensity: 1.0, roughness: 0.05 }, texture: "T15" },
  WEAVER_SHARD: { outside: "CHITIN", inside: "BROOD", insideEmissive: 3.0, glow: true },
} as const;

export const TELEGRAPH_VFX = {
  POOL: 24, Z: -0.5, BACKING_DISC: { RADIUS_MULT: 1.6, ALPHA: 0.85, RIM: 0.06 },
  REVEAL_AT: 0.5, RETICLE_R0: 3.0, RETICLE_R1: 1.2, EXPOSED_REV_PER_S: 0.5, CHEVRON_HZ: 2,
  LUNGE: { EDGE_W: 0.12, DASH: 0.80, GAP: 0.5, FILL_ALPHA: 0.15, LIVE_FILL_ALPHA: 0.25, LOCK_BEFORE: 0.15 },
  SHOCKWAVE: { THICKNESS: 0.25, BLAST_TIME: 0.15, HOLD: 0.1, FADE: 0.25 },   // radius read from WEAVER_AI_TUNING.SHOCKWAVE.RADIUS
  SPAWN_LEAD: 1.2, WEB_RAIN_PAD: 0.6, THORN_SCALE: 1.08, THORN_SPIN_REV_S: 1, GAUZE_WOBBLE: { AMP: 0.06, HZ: 1.5 },
} as const;

export const ART_PHASES = { HP_FRAC: WEAVER_ENCOUNTER.PHASE_HP_FRAC, CRACK_OPEN: [0, 85, 170, 255] as const,
  CRACK_EMISSIVE: [0, 1.2, 2.0, 3.0] as const, CRACK_OPEN_TIME: 0.80 } as const;

/** 01 §8.2 cocoon ring (one billboard quad, arc-fill shader). Glyph per RingGlyph. */
export const RING_FX_COCOON = {
  RADIUS: 1.4, OUTLINE_PX: 2, BEADS_AT_DEG: 180, STRAIN_GAPS: 3, FRAY_SHARDS: 3, FRAY_FALL: 0.4,
  DROP_DRAIN_MULT: 2.0, PULSE_MAX_HZ: 2,
} as const;

/** 01 §6.3 predicted-impact reticle. Meaning by shape and size, never hue alone. */
export const RETICLE = {
  TOKEN: "ARC", DOTS: 12, SHOW_DOTS_FROM_CHARGE: 0.5,
  MISS: { glyph: "HOLLOW_CIRCLE", size: 0.6, dotAlpha: 0.4 },
  BODY: { glyph: "DIAMOND", size: 0.9, dotAlpha: 0.80 },
  CRIT: { glyph: "DIAMOND_STAR", size: 1.1, dotAlpha: 0.80 },
} as const;

// ===========================================================================
// WP7 additions (02 §3, §7; 01 §6.3, §8.2–8.3; 05 §7.6). Every number the
// actor-art systems read lives here; the systems hold no literals.
// ===========================================================================

/** 01 §8.2 ring drawing details (world units unless noted). */
export const RING_DRAW = {
  /** Band thickness of the arc (u). */
  BAND: 0.16,
  /** Faint unfilled track under the DRAW arc. */
  TRACK_ALPHA: 0.28,
  /** Notch half-gap at 12 o'clock (rad). */
  NOTCH_HALF: 0.16,
  /** READY snap: scale 1.15 → 1.0 over 0.12 s (05 §2.1). */
  SNAP_SCALE: 1.15, SNAP_TIME: 0.12,
  /** READY pulse amplitude (02 §3.1: 1.0 ↔ 1.06). Static +15% intensity under RM. */
  PULSE_SCALE: 0.06, RM_STATIC_BOOST: 0.15,
  /** Chevron (aim) size and offset outside the ring. */
  CHEVRON_LEN: 0.42, CHEVRON_HALF_W: 0.3,
  /** Perfect star at 12 o'clock, inner PEARL_RIM rim. */
  STAR_R: 0.34, INNER_RIM: 0.05,
  /** STRAINED sawtooth: teeth count and depth; crack gap half-width (rad). */
  TEETH: 18, TOOTH_DEPTH: 0.1, CRACK_HALF: 0.12,
  /** Chain beads at 6 o'clock. */
  BEAD_R: 0.1, BEAD_GAP: 0.3, BEAD_POP_TIME: 0.18,
  /** LOOSE collapse into the chevron. */
  COLLAPSE_TIME: 0.12,
  /** DROP: drain colour. */
  DRAIN_TOKEN: "ASH",
  /** Dark under-stroke so the ring reads on any background (VOID). */
  OUTLINE_ALPHA: 0.75,
  /** Emissive multipliers (HDR, above the bloom threshold). */
  FILL_I: 1.6, EDGE_I: 2.4,
  /** Rendering group for player-power readouts (drawn over the scene). */
  GROUP: 2,
} as const;

/** 01 §6.3 reticle drawing details. */
export const RETICLE_DRAW = {
  DOT_R: 0.07, LINE_W: 0.36, DRAW_DOT_ALPHA: 0.25, GLYPH_I: 2.2, ANCHOR_STAR_SIZE: 0.6,
} as const;

/** 01 §8.3 + 05 §7.6 tether band behaviour (sim time). */
export const TETHER_BAND = {
  SIDES: { HIGH: 12, LOW: 8 }, PATH_POINTS: 24,
  /** Sag (u) at rest, → 0 over DRAW (01 §8.3). */
  SAG_REST: 0.6,
  /** Slack sag while FREE scales with (1 − tension). */
  SAG_FREE: 1.6,
  /** Strained lateral vibration amp = BASE + K × strain01 (sign bug fixed: never (tension − 1)). */
  VIB_BASE: 0.05, VIB_K: 0.13, VIB_HZ: 11, VIB_RM_MAX: 0.02,
  /** READY shimmer band (UV offset, not a luminance flash). */
  SHIMMER_HZ: 1.5, SHIMMER_WIDTH: 0.08, SHIMMER_GAIN: 0.9,
  /** LOOSE contraction pulse cocoon → anchor, constant duration. */
  PULSE_TIME: 0.1, PULSE_WIDTH: 0.1, PULSE_GAIN: 2.0,
  /** HIT standing wave: 3 nodes, 7 Hz, 0.35 amplitude, decaying over 0.6 s (×0.3 under RM). */
  WAVE_NODES: 3, WAVE_HZ: 7, WAVE_AMP: 0.35, WAVE_DECAY: 0.6, RM_SCALE: 0.3,
  /** Whip-catch wobble (miss): one cycle. */
  CATCH_AMP: 0.25, CATCH_TIME: 0.3,
  /** Chain strands (HIGH only): radius, helical offset, turns per unit length. */
  STRAND_R: 0.035, STRAND_OFFSET: 0.12, STRAND_TWIST: 0.45, STRAND_FADE: 0.2,
  /** FRAY knot segment near the cocoon. */
  FRAY_KNOT_TIME: 0.6,
  /** Snap whip after detaching (legacy release). */
  SNAP_TIME: 0.45,
  /** Strand texture pitch (u of rope per texture repeat) = radius × T10.pitchPerRadius. */
  STRAND_PITCH: 0.9,
  /** Out-of-plane depth of the band's control point (toward the camera). */
  BEZIER_DEPTH: -0.4,
  /** GATHER knots (03 §5.7): spacing, travel time, glyph size. */
  KNOT_SPACING: 0.5, KNOT_TRAVEL: 0.6, KNOT_SIZE: 0.55, KNOT_POOL: 4,
  /** Exponential colour response (1/s). */
  COLOUR_RATE: 14,
  /** 01 §4: tension01 = charge01 × this in DRAW (visuals only). */
  TENSION_DRAW_SCALE: 0.80,
} as const;

/** 05 §7.6 cocoon squash spring targets: [scaleX, scaleY] (Y = along the cocoon). */
export const COCOON_SQUASH = {
  GRIP: { x: 1.12, y: 0.85, time: 0.12 },
  LOOSE_SQUASH: { x: 1.2, y: 0.7, time: 0.05 },
  LOOSE_STRETCH: { x: 0.72, y: 1.6, time: 0.28 },
  HURT: { x: 1.15, y: 0.88, time: 0.16 },
  HEAL: { x: 1.06, y: 1.06, time: 0.2 },
  /** Speed stretch while flying (FREE/REBOUND), not a recolour. */
  SPEED_MIN: 15, SPEED_K: 0.012, SPEED_MAX: 0.5,
  STIFFNESS: 260, DAMPING: 16,
} as const;

/** 02 §7.1 cocoon geometry (fractions of the capsule). */
export const COCOON_SHAPE = {
  /** Spindle taper: end radius fraction and the bulge exponent. */
  TAPER: 0.62, BULGE_POW: 1.6,
  BAND_TILT_DEG: 8, BAND_WIDTH: 0.07, BAND_PUFF: 1.04,
  KNOT_R: 0.13,
  TRAIL: { DIAMETER: 0.5, SEGMENTS: 9, EMISSIVE: 3.5, ALPHA: 0.85, FADE_RATE: 18 },
  WEB_DARKEN_TOKEN: "VOID",
  RIM_POWER: 3.0,
} as const;

/** 02 §3.2 Weaver eye and body states. Emissive intensities are SIGNAL_EMISSIVE-scale. */
export const WEAVER_EYES = {
  /** 8-cluster: 2 anterior median eyes (radius 0.5 u) + 6 at 0.3 u (02 §7.3). */
  AME_R: 0.5, SECONDARY_R: 0.3,
  IDLE: { token: "BROOD", i: 1.2 },
  WINDUP_FROM: { token: "BROOD", i: 1.2 }, WINDUP_TO: { token: "CAUTION", i: 2.5 },
  /** Optional ±10% at 2 Hz in the last 0.4 s of a wind-up (≤ 2 Hz). */
  WINDUP_TREMOLO: { amp: 0.1, hz: 2, last: 0.4 },
  ACTIVE: { token: "DANGER", i: 3.0 },
  EXPOSED: { i: 0.1, scaleY: 0.1, shutterTime: 0.08 },
  PHASE_SHIFT: { token: "BROOD", i: 2.0, blinkTime: 0.3, dur: 1.2 },
  DYING_FADE: 1.5,
  /** Intro (INTRO_EYES_OPEN): eyes open in pairs. */
  OPEN_PAIR_STAGGER: 0.12, OPEN_TIME: 0.18,
  /** CONVULSE: eyes shutter one by one. */
  CONVULSE_STAGGER: 0.1,
  /** Iris mask (procedural): pupil radius and ring falloff (fractions of the eye). */
  PUPIL: 0.38, IRIS_RING: 0.72,
} as const;

/** 02 §3.2 / §3.4 / §7.3 Weaver body dressing. */
export const WEAVER_BODY = {
  SIGIL: { i: 0.6, exposedI: 1.4, phaseI: 1.0 },
  /** EXPOSED: crack emissive ×1.3, 1 Hz ±10% breathe (off under RM). */
  EXPOSED_CRACK_MULT: 1.3, CRACK_BREATHE: { amp: 0.1, hz: 1 },
  /** WINDUP(SHOCKWAVE) body shudder ≤ 2.5 Hz, amplitude 0.04. */
  SHUDDER: { hz: 2.5, amp: 0.04 },
  /** ACTIVE(LUNGE) MERCURY rim boost (×1.8). */
  THRUST_RIM: { token: "MERCURY", i: 1.8 },
  /** Hit rim (02 §11.2): PEARL_RIM; player hurt: DANGER. 0.12 s on sim time. */
  HIT_RIM_TIME: 0.12, RIM_POWER: 2.4,
  /** Desaturation ramp time into/out of EXPOSED. */
  EXPOSED_RAMP: 0.15,
  /** Procedural crack network scale (object space, 1/u) per level, and line widths. */
  CRACK_FREQ: [0.55, 1.15, 2.4] as const, CRACK_WIDTH: [0.075, 0.05, 0.03] as const,
  VEIN_FREQ: 1.6, VEIN_WIDTH: 0.025, VEIN_I: 0.25,
  /** Idle breathing sway (≤ 0.5 Hz) and bob. */
  SWAY_HZ: 0.45, SWAY_AMP: 0.008, BOB_HZ: 0.9, BOB_AMP: 0.012,
  /** Legs let go one by one on LEGS_FAIL (03 §6.4). */
  LEG_FAIL_STAGGER: 0.15,
  /** Wobble spring stiffness scale (legacy feel). */
  WOBBLE_K: 0.80,
} as const;

/** 02 §7.3 Weaver geometry (fractions of WEAVER_RADIUS unless noted). */
export const WEAVER_SHAPE = {
  LEG_SIDES: 10, LEG_TAPER: 0.55,
  /** Metatarsus length as a fraction of the tibia, and its fixed bend (rad). */
  META_FRAC: 0.55, META_BEND: 0.55,
  JOINT_BAND_W: 0.06,
  CHELICERA_LEN: 0.42, CHELICERA_R: 0.085, FANG_LEN: 0.16,
  PALP_LEN: 0.36, PALP_R: 0.045,
  SPINNERET_LEN: 0.12, SPINNERET_R: 0.07,
  /** Hourglass sigil on the abdomen face (abdomen-local, units of radius). */
  SIGIL_CENTER_Y: -0.18, SIGIL_HALF_H: 0.26, SIGIL_HALF_W: 0.17, SIGIL_WAIST: 0.03,
} as const;

/** 02 §3.3 telegraph drawing details not in TELEGRAPH_VFX. */
export const TELEGRAPH_DRAW = {
  /** Bracket tick length and thickness (fractions of the current radius). */
  TICK_LEN: 0.42, TICK_W: 0.12,
  PIP_R: 0.18, PIP_GAP: 0.5,
  /** Charge ball (at the spinneret) max radius and hatch stripe period (u). */
  BALL_R: 0.9, HATCH_PERIOD: 0.32,
  /** THORNWEB barbs at reveal. */
  BARBS: 6, BARB_LEN: 0.45,
  /** Live DANGER tick-cross hold (thornweb). */
  LIVE_CROSS_TIME: 0.15,
  /** Lunge lane centre chevron size and spacing (u). */
  LANE_CHEVRON: 1.2, LANE_CHEVRON_GAP: 2.4,
  /** Column (web rain / drop line) chevron size. */
  COLUMN_CHEVRON: 0.80,
  /** Spawn-warning chevron size. */
  SPAWN_CHEVRON: 1.4,
  /** Fade times. */
  FADE_IN: 0.08, FADE_OUT: 0.2,
  /** Signal Assist ON: edge ×2, hatch ×2 (02 §4.7). */
  ASSIST_EDGE_MULT: 2, ASSIST_HATCH_MULT: 2,
  /** Emissive gain for CAUTION / DANGER fills (HDR). */
  CAUTION_I: 2.0, CAUTION_I_END: 3.0, DANGER_I: 2.5,
  /** Legacy-bridge charge time when WP2 has not landed (seconds). */
  LEGACY_SHOT_T: 1.0,
  /** EXPOSED silk-star bracket radius on the sigil (u). */
  EXPOSED_R: 1.5,
  GROUP: 2,
} as const;

/** `?debug=matlab` (02 §7.3): sweep view angles and failure band. */
export const MATLAB = {
  ANGLES_DEG: [0, 45, 75, 85] as const, THICKNESS_STEPS: 7,
  FAIL_HUE: [60, 170] as const, FAIL_CSTAR: 20, BASE_IOR: 1.5, ENV_RADIANCE: 0.6, DIFFUSE_LIGHT: 0.35,
} as const;

/** Procedural fallbacks are generated neutral (white base); D19 tint = token / this luma. */
export const ACTOR_TEXTURE = { PROC_NEUTRAL_LUMA: 0.72 } as const;
