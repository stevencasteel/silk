/**
 * Pacing director and heal economy: verbatim from 03_boss_and_pacing.md §12.
 * Owner: WP3.
 */
export const PACING = {
  TP_FULL_SCALE: 12,
  BUDGET: { BASE: [3.5, 5.5, 7.5], CAP: [6.0, 9.0, 12.0], CRESCENDO: 10.0, CRESCENDO_CAP: 12.0,
            BUILD: [20, 18, 15], PEAK: [8, 7, 8], RELAX: [5, 4, 3.5], RELAX_MULT: 0.6 },
  MAX_ARMED_BUGS: [2, 3, 4], MAX_BAND_DAMAGING: [2, 3, 4], CRESCENDO_MAX_BAND_DAMAGING: 3, COMBAT_BAND: 15,
  ATTACK_WAIT_MAX: 2.0,
  HIT_LULL: 1.2,
  BREATHER: { TIME: 2.5, MULT: 0.4, NO_TELEGRAPH: 2.0, NO_SPAWN: 3.0, CLIMBER_RETREAT_DIST: 6, CLIMBER_RETREAT: { MULT: 1.5, TIME: 1.0 } },
  DOUBLE_HURT: { WINDOW: 8.0, RELAX: 5.0, MULT: 0.4 },
  TRANSITION_RELAX_MULT: 0.4,
  MIN_THREAT_GAP: 0.8, SAME_WALL_CONTACT_GAP: 0.5, CLIMBER_PRESEEN: 3.0,
  STRESS: { DECAY: 8, HURT: 35, TRAP: 15, NEAR_MISS: 8, NEAR_MISS_DIST: 1.5, FRAY: 20, LOW_HP_PER_S: 4, LOW_HP: 2,
            BOSS_HIT: -10, FORCE_RELAX_AT: 70, FORCE_RELAX_TIME: 6.0, FORCE_RELAX_MULT: 0.5, FORCE_RELAX_COOLDOWN: 20 },
  SPAWN: { WARNING_LEAD: 1.2, EDGE_MARGIN: 'BODY_LENGTH', FIRST_CLIMBER_OPPOSITE_WALL: true },
  LANES: { X: [-12.6, -9.5, -6.3, -3.2, 0, 3.2, 6.3, 9.5, 12.6], WIDTH: 3.16 },
  HAZARD: {
    CLIMBER_SPEED: [4.0, 4.5, 5.0], GRUB_SPEED: [3.0, 3.4, 3.8], GRUB_HEIGHT: [[7.2, 9.0], [7.2, 10.0], [7.2, 11.5]],
    GRUB_LANE_MAX_X: 11, LANTERN: { RISE: 4.5, HOVER: 8, BAND: [-4, 6], EXIT: 6 },
  },
  WAVES: {
    'P1-PERCH':    { phase: 1, unlock: 0.00, cost: 0.5, cooldown: 10 },
    'P1-PERCH2':   { phase: 1, unlock: 0.30, cost: 1.0, cooldown: 14 },
    'P1-CLIMB':    { phase: 1, unlock: 0.35, cost: 2.5, cooldown: 12, playerWallChance: 0.6 },
    'P2-CLIMB':    { phase: 2, unlock: 0.00, cost: 2.5, cooldown: 7 },
    'P2-STAGGER':  { phase: 2, unlock: 0.25, cost: 5.0, cooldown: 14, delay: 2.5 },
    'P2-SPIKEGRUB':{ phase: 2, unlock: 0.00, cost: 2.0, cooldown: 9 },
    'P2-ESCAPE':   { phase: 2, unlock: 0.40, cost: 3.0, cooldown: 16, delay: 1.5 },
    'P3-PINCER':   { phase: 3, unlock: 0.00, cost: 5.0, cooldown: 16, yOffset: 4 },
    'P3-SPIKEPAIR':{ phase: 3, unlock: 0.00, cost: 4.0, cooldown: 14, minLaneDist: 9 },
    'P3-GAUNTLET': { phase: 3, unlock: 0.30, cost: 4.5, cooldown: 20, interval: 1.5 },
    'P3-CLIMB':    { phase: 3, unlock: 0.00, cost: 2.5, cooldown: 6 },
  },
} as const;

export const HEAL_ECONOMY = {
  PER_POP: 1, PER_POP_AT_1HP: 2, ORBS_PER_HP: 1, MAX_ALIVE: 1, FIRST_AFTER: 20,
  INTERVAL: [18, 22, 26], CAP_PER_PHASE: [3, 3, 2], CAGED_CHANCE: [0, 0.4, 0.5], CAGE_REV_S: 0.25,
  PINBALL_DAMAGE: 12, MERCY: { HP_AT_OR_BELOW: 2, NO_LANTERN_FOR: 10, MAX_DELAY: 3, CAP_OVERFLOW_AT_1HP: 1 },
  TRANSITION_GIFT: true, STORY_GIFT_HP: 2,
} as const;

/**
 * WP3 late config (T5): numbers the director needs that 03 states in prose
 * (§7.3–§7.8, §8) or that are implementation constants. Owner: WP3.
 */
export const PACING_RUNTIME = {
  /** 03 §7.3: intensity = 100 × ledger / TP_FULL_SCALE, smoothed with this exponential (s). */
  INTENSITY_SMOOTH: 0.5,
  /** Telegraph ids WP3 publishes for SPAWN_WARNING start here (WP2's boss ids stay below). */
  TELEGRAPH_ID_BASE: 1_000_000,
  /** Threat costs per hazard entity (03 §7.3 table). */
  COST: { CLIMBER: 2.5, GRUB_SPIKED: 2.0, GRUB_PERCH: 0.5, LANTERN: 0, LANTERN_CAGED: 1.0 },
  /** A delayed card order may wait this long for the governor before it is dropped (s). */
  ORDER_MAX_DEFER: 6.0,
  /** 03 §7.4 TRAP: no boss attack may target the player until escape + this. */
  TRAP_GRACE: 1.5,
  /** 03 §7.8 rule 4: no new threat in the first second of hurt i-frames. */
  HURT_IFRAME_GRACE: 1.0,
  /** Gate answer while a set piece or the passive window owns the screen (s). */
  BLOCKED_WAIT: 0.25,
  /** Pool sizes (preallocated; never grown at runtime). */
  POOL: { CLIMBERS: 6, GRUBS: 4, LANTERNS: 2, LEDGER: 48, ORDERS: 16, LANE_RESERVATIONS: 8, LOG: 64 },
  /** Hazard bodies (world units; FaunaVisualFactory builds to these). */
  CLIMBER: { HEIGHT: 5.5, WIDTH: 1.1, GAIT_HZ_PER_U: 1.6 },
  GRUB: { HEIGHT: 7.2, WIDTH: 1.15, HEIGHT_JITTER: 0.25 },
  LANTERN: { RADIUS: 1.6 },
  /** Spawn edge: entities appear this far outside the visible edge (+ half their body). */
  SPAWN_EDGE_MARGIN: 0.4,
  /** Despawn when this far beyond the visible edge. */
  DESPAWN_EDGE_MARGIN: 3.0,
  /** Wall bands for climbers (|x| at or beyond this sits in band L / R). */
  WALL_BAND_X: 13.0,
  /** 03 §6.2 purge: armed bugs drop off / retract over this (s). */
  PURGE_EXIT_TIME: 0.4,
  /** Fall speed of a purged climber dropping into the dark (u/s, screen-relative). */
  PURGE_DROP_SPEED: 22,
  /** Grub retract speed upward when purged (u/s). */
  PURGE_RETRACT_SPEED: 24,
  /** 02 §7.7 climber disarm presentation (s). */
  DISARM: { RING_FADE: 0.15, SPIKE_RETRACT: 0.2, ASH_LERP: 0.3, EYE_DIM: 0.3 },
  /** Strike vs climber contact radius padding (u). */
  STRIKE_DISARM_PAD: 0.6,
  /** Mercy / gift lantern lane: nearest free lane to the player's wall. */
  LANTERN_LANE_MAX_X: 9.5,
  /** Near-miss bookkeeping ring (projectile ids already counted). */
  NEAR_MISS_MEMORY: 16,
} as const;
