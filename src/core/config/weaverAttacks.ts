/**
 * Weaver attack catalogue and decks: verbatim from 03_boss_and_pacing.md §12.
 * Owner: WP2.
 */
export const WEAVER_ATTACKS = {
  AIMED_SHOT: { LOCK_BEFORE: 0.20, RECOIL: 0.50, REVEAL_AT: 0.5, COST: { GAUZE: 1.5, THORNWEB: 2.0 } },
  WHIFF_PUNISH: { T: 0.80, VARIANT: 'THORNWEB', COOLDOWN: 3.0 },             // = ATTACK.WHIFF_PUNISH_*
  FAN3: { T: 1.40, ANGLES: [-14, 0, 14], VARIANTS: 'TGT', INTERVAL: 0.18, SPEED: 15, RECOIL: 0.70, EXPOSED: 1.0, COST: 4.0 },
  FAN5: { T: 1.40, ANGLES: [-24, -12, 0, 12, 24], VARIANTS: 'TGTGT', INTERVAL: 0.14, SPEED: 16, RECOIL: 0.70, EXPOSED: 1.0, COST: 6.0 },
  DROP_LINE: { T: [1.20, 1.00, 0.90], WIDTH: 9.6, WALK_FRAC: 0.6, DESCENT_SPEED: 40, HANG_Y_REL: 6, KNOCKBACK: 18,
               EXPOSED: [1.6, 1.4, 1.0], CLIMB_SPEED: 14, P3_BLAST_T: 0.80, COST: [3.0, 3.0, 4.0] },
  SHOCKWAVE: { DELAY: 0.42, TELEGRAPH: 0.85, RADIUS: 6.8, BLAST: 0.15, HOLD: 0.10, FADE: 0.25, KNOCKBACK: 24, KNOCK_UP: 10,
               GLANCE_COOLDOWN: 4.0, PROX_RADIUS: 9.0, PROX_TIME: 1.0, PROX_COOLDOWN: 6.0, PROX_FROM_PHASE: 2,
               EXPOSED: 0.9, SHUDDER_HZ: 2.5, SHUDDER_AMP: 0.04, RUMBLE_FLOOR: 0.15, COST: 3.0 },
  LUNGE: { PREP: [null, 0.90, 0.75], LOCK_BEFORE: 0.15, SPEED: [null, 30, 34], THRUST_MAX: 1.2, RECOVER: 0.30,
           SECOND_PREP: 0.60, KNOCKBACK: 20, LANE_WIDTH: 9.6, EXPOSED_WALL: [null, 1.2, 1.4], EXPOSED_AIR: 0.8,
           ASCEND_SPEED: 12, COST: { SINGLE: 4.0, DOUBLE: 6.0, COUNTER: 4.0 } },
  WEB_RAIN: { T: 1.30, CLIMB: 4, LANES: [-12, -9, -6, -3, 0, 3, 6, 9, 12], COLUMNS: 5, COL_WIDTH: 2.4, MAX_THORN_COLS: 2,
              MAX_ADJACENT: 2, MIN_GAP: 5.4, DROPS_PER_COL: 3, DROP_INTERVAL: 0.35, DROP_SPEED: 22, HANG: 2.4,
              EXPOSED: 1.0, MIN_GAP_S: 18, COST: 6.0 },
  GATHER: { T: 1.40, DEMO_T: 2.0, KNOT_SPACING_S: 0.5, KNOT_TRAVEL: 0.6, REEL_TIME: 0.90, REEL_SPEED: 26, REEL_MIN: 5.4,
            ANCHORED_EXPOSED: 1.8, FREE_DAMAGE: 1, FREE_FLING: 30, RECOVER: 0.6, DEMO_RELEASE_LEN: 10, MIN_GAP_S: 20,
            CLICK_HZ: [2, 6], COST: 5.0 },
  FLINCH: 0.25, STAGGER: 0.60,                                                // = ATTACK.WEAVER_FLINCH / STAGGER
} as const;

export const WEAVER_DECKS = {
  P1: { 'P1-a': ['SHOT', 'REST', 'SHOT'], 'P1-b': ['SHOT', 'DROP', 'REST'], 'P1-c': ['SHOT', 'SHOT', 'REST'] },
  P2: { 'P2-a': ['FAN3', 'REST', 'SHOT'], 'P2-b': ['SHOT', 'LUNGE'], 'P2-c': ['DROP', 'SHOT', 'REST'], 'P2-d': ['LUNGE', 'FAN3', 'REST'] },
  P3: { 'P3-a': ['GATHER', 'SHOT', 'REST'], 'P3-b': ['RAIN', 'LUNGE2'], 'P3-c': ['FAN5', 'DROP'], 'P3-d': ['SHOT', 'LUNGE2', 'REST'] },
  P3B: { 'P3-a': ['GATHER', 'SHOT', 'REST'], 'P3-b': ['RAIN', 'LUNGE2'], 'P3-d': ['SHOT', 'LUNGE2'] },
  FIRST: { P2: 'P2-b', P3: 'P3-a' },
  UNLOCK: { 'P1-b': 0.25, 'P2-d': 0.5 },
  BAG_NO_REPEAT: true,
} as const;
