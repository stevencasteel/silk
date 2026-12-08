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

// ---------------------------------------------------------------------------
// WP2 additions (T5: new keys live in this module, never in ArenaConfig.ts).
// Values not in 03 are marked "WP2" and documented next to the key.
// ---------------------------------------------------------------------------

/** Cut line (07 WP2): WEB_RAIN and FAN5 can be switched off; P3 decks then drop P3-b / P3-c. */
export const WEAVER_ATTACK_FLAGS = {
  WEB_RAIN: true,
  FAN5: true,
} as const;

/** Body motion and arena geometry the Weaver moves in (03 §3.1, §5). */
export const WEAVER_MOTION = {
  BODY_RADIUS: 4.4,
  SPINNERET_RADIUS: 1.1,
  CEILING_Y: 34,
  /** Body x clamp on the ceiling (03 §3.1: 14.2 − 4.4). */
  BODY_X_CLAMP: 9.8,
  /** Body centre x at which the body touches a shaft wall (play half-width 15 − 4.4). */
  WALL_CONTACT_X: 10.6,
  /** Wall-grip x of the cocoon (03 §3.1). */
  COCOON_WALL_X: 14.2,
  PLAYER_RADIUS: 0.4,
  /** WP2: the body never goes lower than the visible bottom edge plus its radius. */
  FLOOR_MARGIN: 4.4,
  /** WP2: intro parking height (03 §6.1 descends 44 → 34). */
  INTRO_PARK_Y: 44,
  /** WP2: halo height for WEB_RAIN (ceiling + WEB_RAIN.CLIMB) and the "Lights Out" retreat (+6). */
  HALO_RETREAT_ADD: 6,
  /** Velocity easing toward the desired velocity (1/s); attack states snap instead. */
  ACCEL: 12,
  /** Seek speeds (u/s): walking to a column, climbing to the ceiling. */
  WALK_MIN_SPEED: 9,
  RETURN_SPEED: 12,
  /** Sweep wall-hold timer when not given by the phase table. */
  DEFAULT_HOLD: 0.22,
  /** ONBOARD passive patrol multiplier (07 WP3: patrol ×0.5). */
  PASSIVE_PATROL_MULT: 0.5,
  /** Contact immunity after a strike hits the attacking body (03 §4.1 ACTIVE: REBOUND 0.35 s). */
  REBOUND_IMMUNITY: 0.35,
  /** Phase-change fallback: if EncounterFlow (WP3) has not announced a crossed phase after this long, the Weaver starts it itself. */
  PHASE_EVENT_GRACE: 0.3,
  /** A queued reaction (punish shot, glance shockwave) is dropped if it cannot start within this window. */
  REACTION_EXPIRY: { PUNISH: 1.5, GLANCE: 0.6, PROXIMITY: 0.6 },
  /** A shot slot waits this long for the 12 u minimum range before it turns into a DROP (or is skipped). */
  SHOT_RANGE_WAIT: 1.5,
  /** Max time a fired shot keeps its attack open in the ledger. */
  SHOT_RESOLVE_MAX: 4.0,
  /** BRACED callout at most this often (s). */
  BRACED_COOLDOWN: 3.0,
  /** EXPOSED_TIP callout for the first N windows of a run (WP8 retires after 3 per profile). */
  EXPOSED_TIP_RUNS: 3,
  /** Visible screen bottom fallback when the camera readout is not filled yet. */
  CAMERA_Y_FALLBACK: 14,
  CAMERA_HALF_H_FALLBACK: 26,
} as const;

/** Death and defeat choreography, boss side (03 §6.4–6.5; times in real seconds). */
export const WEAVER_DEATH_MOTION = {
  CONVULSE_AT: 0.25,
  LEGS_FAIL_AT: 1.25,
  FALL_AT: 2.45,
  /** Stop falling once this far below the visible bottom edge. */
  PARK_BELOW: 14,
  SHUDDER_HZ: 2.4,
  SHUDDER_AMP: 0.05,
  DEFEAT_GATHER_AT: 0.92,
  DEFEAT_WRAP_AT: 2.6,
  /** The cocoon is reeled up to within this rope length of the spinneret. */
  DEFEAT_REEL_MIN: 1.2,
  /** The Weaver lifts into the Halo while wrapping. */
  DEFEAT_LIFT: 4,
} as const;

/** Projectiles (03 §5.1, 02 §3.5). Replaces WEAVER_AI_TUNING.SHOOT (DEAD KEY). */
export const WEAVER_SHOTS = {
  POOL_SIZE: 28,
  GAUZE_DIAMETER: 1.8,
  THORN_DIAMETER: 1.944,
  THORN_CORE_DIAMETER: 1.0,
  BARB_COUNT: 6,
  BARB_LENGTH: 0.7,
  /** Collision radius used by CollisionResolutionSystem (r 0.9). */
  RADIUS: 0.9,
  MAX_LIFE: 8.0,
  OFFSCREEN_MIN_Y: -40,
  OFFSCREEN_MAX_Y: 48,
  THORN_SPIN_REV_S: 1.0,
  THORN_BREATHE_HZ: 1.5,
  THORN_BREATHE_AMP: 0.1,
  GAUZE_WOBBLE_HZ: 1.5,
  GAUZE_WOBBLE_AMP: 0.06,
  THORN_CORE_EMISSIVE: 2.5,
  THORN_CORE_STUCK_EMISSIVE: 1.0,
  CHARGE_EMISSIVE: 2.0,
  DISSOLVE_TIME: 0.3,
  STUCK_THORN_FADE: 0.5,
  /** Knockback on a thornweb hit along the shot direction. */
  THORN_KNOCKBACK: 22,
  /** Gauze push on a fresh trap / on an added layer. */
  GAUZE_PUSH: 30,
  GAUZE_PUSH_STACK: 24,
  /** Tether slack added by a fresh trap / an added layer (existing web-trap feel). */
  TRAP_SLACK: 6.0,
  TRAP_SLACK_STACK: 3.6,
  /** Struggle presses required: base + (mass − 1) × per-layer. */
  ESCAPE_BASE: 5,
  ESCAPE_PER_LAYER: 3,
  /** WEB_RAIN drops start this far above the ceiling line. */
  RAIN_SPAWN_ADD_Y: 6,
} as const;
