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
    anisotropy: { intensity: 0.8 },
    sheen: { token: "PEARL", intensity: 0.6, roughness: 0.4, albedoScaling: true },
    emissive: { token: "PEARL", intensity: 0.08 },
    rim: { intensity: 1.5, power: 3.0 },
    woundBands: { count: 3, radius: 0.035, at: [0.3, 0.5, 0.7], tiltDeg: 8 },
    glow: 0.6,
    hurt: { token: "DANGER", intensity: 3.0, dur: 0.12 },
  },
  TETHER: {
    albedo: "THREAD", texture: "T10", sides: { HIGH: 12, LOW: 8 }, pathPoints: 24,
    metallic: 0, roughness: 0.4, glow: 0.8,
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
  LUNGE: { EDGE_W: 0.12, DASH: 0.8, GAP: 0.5, FILL_ALPHA: 0.15, LIVE_FILL_ALPHA: 0.25, LOCK_BEFORE: 0.15 },
  SHOCKWAVE: { THICKNESS: 0.25, BLAST_TIME: 0.15, HOLD: 0.1, FADE: 0.25 },   // radius read from WEAVER_AI_TUNING.SHOCKWAVE.RADIUS
  SPAWN_LEAD: 1.2, WEB_RAIN_PAD: 0.6, THORN_SCALE: 1.08, THORN_SPIN_REV_S: 1, GAUZE_WOBBLE: { AMP: 0.06, HZ: 1.5 },
} as const;

export const ART_PHASES = { HP_FRAC: WEAVER_ENCOUNTER.PHASE_HP_FRAC, CRACK_OPEN: [0, 85, 170, 255] as const,
  CRACK_EMISSIVE: [0, 1.2, 2.0, 3.0] as const, CRACK_OPEN_TIME: 0.8 } as const;

/** 01 §8.2 cocoon ring (one billboard quad, arc-fill shader). Glyph per RingGlyph. */
export const RING_FX_COCOON = {
  RADIUS: 1.4, OUTLINE_PX: 2, BEADS_AT_DEG: 180, STRAIN_GAPS: 3, FRAY_SHARDS: 3, FRAY_FALL: 0.4,
  DROP_DRAIN_MULT: 2.0, PULSE_MAX_HZ: 2,
} as const;

/** 01 §6.3 predicted-impact reticle. Meaning by shape and size, never hue alone. */
export const RETICLE = {
  TOKEN: "ARC", DOTS: 12, SHOW_DOTS_FROM_CHARGE: 0.5,
  MISS: { glyph: "HOLLOW_CIRCLE", size: 0.6, dotAlpha: 0.4 },
  BODY: { glyph: "DIAMOND", size: 0.9, dotAlpha: 0.8 },
  CRIT: { glyph: "DIAMOND_STAR", size: 1.1, dotAlpha: 0.8 },
} as const;
