/**
 * Player attack loop tuning: `ATTACK`, verbatim from 01_core_loop.md §2.1,
 * with the 03 E1/E2 overrides (TD3): WEAVER_MAX_HP 600 and
 * WEAVER_LUNGE_ON_BODY_HIT_BELOW_HP 0.66. Owner: WP1.
 *
 * Every number in the attack spec lives here. No consumer may hold a
 * threshold literal.
 */
export const ATTACK = {
  // ---- grip / input --------------------------------------------------
  GRIP_BUFFER_BEFORE: 0.12,     // s; toward-input pressed up to this long before wall contact still grips (also the "draw buffer")
  GRIP_GRACE_AFTER: 0.08,       // s; toward-input pressed up to this long after contact still grips
  RELEASE_DEBOUNCE: 0.07,       // s; the hold set must stay empty this long before LOOSE/DROP commits
  EARLY_RELEASE_LENIENCY: 0.05, // s; a release up to 50 ms before READY counts as a READY (non-perfect) LOOSE
  BLUR_REHOLD_GRACE: 0.30,      // s; after unpause, time to re-hold before DROP
  TOUCH_DRAG_FULL_PX: 60,       // CSS px of vertical drag on the owning pointer = full climb/slide speed
  TOUCH_DRAG_DEADZONE_PX: 8,

  // ---- on-wall motion (camera-relative, u/s; + = up) ------------------
  WALL_CLIMB: 5.0,
  WALL_SLIDE_FAST: 9.0,
  WALL_IDLE_SLIDE: 1.5,
  DRAW_PULL_DOWN: 1.0,          // extra downward slide × charge01 while DRAW/READY/STRAINED (the band "pulls")
  DRAW_STANDOFF: 0.30,          // u the cocoon lifts off the wall × charge01 (visual + collision offset)
  GRIP_BAND_MIN_REL: -11.5,     // player.y - camera.y clamp while gripping (= CAMERA_TUNING.LOWER_COMFORT_Y)
  GRIP_BAND_MAX_REL: 10.0,
  TOW_SPARK_RATE: 18,           // sparks/s while towed up the wall at max rope length

  // ---- draw clock ----------------------------------------------------
  DRAW_TIME: 0.85,              // s to fill at chain 0
  DROP_DRAIN_MULT: 2.0,         // ring drains at 2x fill speed after a DROP (visual only)
  PERFECT_WINDOW: 0.18,         // s; the first part of READY. Options: [0.14, 0.18, 0.30]
  PERFECT_WINDOW_OPTIONS: [0.14, 0.18, 0.30] as const,
  READY_SAFE: 1.40,             // s in READY before STRAINED
  STRAIN_TIME: 1.20,            // s in STRAINED before FRAY
  STRAIN_CRACKS: 3,             // one crack every STRAIN_TIME/3 = 0.40 s

  // ---- chain [P0] ------------------------------------------------------
  CHAIN: {
    ENABLED: true,              // difficulty preset overrides (Story = false)
    MAX: 3,
    WINDOW: 3.5,                // s from the end of one strike-hit freeze to the next strike contact
    DRAW_TIME_STEP: 0.15,       // DRAW_TIME * (1 - 0.15c): 0.85 / 0.72 / 0.60 / 0.47
    DAMAGE_STEP: 0.10,          // damage * (1 + 0.10c)
  },

  // ---- loose / strike ------------------------------------------------
  LOOSE_FREEZE_READY: 0.04,     // global freeze at release [P2]
  LOOSE_FREEZE_PERFECT: 0.06,
  LOOSE_FREEZE_STRAINED: 0.00,
  STRIKE_SPEED: 95,             // u/s, constant
  STRIKE_SPEED_PERFECT: 105,
  STRIKE_MAX_TIME: 0.42,        // s; ~40 u > 38 max rope
  STRIKE_GRAVITY_MULT: 0.0,
  STRIKE_STEER: 0.0,
  STRIKE_PASS_DIST: 3.0,        // u past the anchor while moving away from it => MISS
  LEAD: { OFF: 0.0, LOW: 0.5, HIGH: 1.0 },

  // ---- hit geometry ---------------------------------------------------
  PLAYER_STRIKE_RADIUS: 0.4,    // = ARENA_CONFIG.ENTITY.PLAYER_RADIUS
  SPINNERET_RADIUS: 1.1,        // centred on getWeaverAbdomenTip()
  BODY_RADIUS: 4.4,             // = ARENA_CONFIG.ENTITY.WEAVER_RADIUS
  CRIT_TIE_EPS: 0.02,           // s; if spinneret contact t <= body contact t + eps -> crit
  ONBOARD_BODY_BONUS: 1.0,      // + radius for the first strike of a run

  // ---- damage ---------------------------------------------------------
  WEAVER_MAX_HP: 600,           // TD3 / 03 E1 (01 had 200)
  DMG_BODY: 25,
  DMG_SPINNERET: 40,
  DMG_PERFECT_BONUS: 10,        // added before the chain multiplier; damage = round((base + perfect) * (1 + 0.1c))

  // ---- hit-stop (global, scale 0) -------------------------------------
  HITSTOP: {
    GRIP: 0.03,
    BODY: 0.09,
    CRIT: 0.14,
    PERFECT_ADD: 0.03,
    FRAY: 0.08,
    KILL: 0.25,
    CAP: 0.25,                  // max remaining freeze at any moment; longest wins
  },

  // ---- after the hit --------------------------------------------------
  REBOUND_MULT: 0.4,            // reflect velocity about the contact normal, x0.4
  REBOUND_MIN: 18,
  REBOUND_TIME: 0.35,           // s; no cling, no glance
  REBOUND_REEL_TARGET: 12,      // u rope length after a hit
  REBOUND_REEL_SPEED: 22,       // u/s
  WEB_SHRED_SPEED_KEEP: 0.90,   // strikes shred web shots in their path, keeping 90% speed [P2]

  // ---- miss [P2] --------------------------------------------------------
  WHIP_CATCH_KEEP: 0.30,        // tangential speed kept when the rope goes taut
  TUMBLE_TIME: 0.40,            // s; no cling

  // ---- safe exits --------------------------------------------------------
  HOP_VEL_X: 22, HOP_VEL_Y: 8, HOP_TIME: 0.25,
  HOP_SAME_WALL_LOCK: 0.20,
  DROP_PUSH: 3.0, DROP_SAME_WALL_LOCK: 0.15,

  // ---- air --------------------------------------------------------------
  AIR_REEL_IN: 16, AIR_PAY_OUT: 10,   // W / S while FREE

  // ---- glance (non-strike contact) ------------------------------------
  GLANCE_PUSH: 8.0,             // u/s along the contact normal; replaces BOUNCE_ELASTICITY_MULT 1.3
  GLANCE_EVENT_COOLDOWN: 0.5,   // s; WEAVER_BOUNCED at most once per contact entry and per 0.5 s
  GLANCE_SHOCKWAVE_COOLDOWN: 4.0,

  // ---- overload ---------------------------------------------------------
  FRAY_DAMAGE: 1,
  FRAY_KNOCK_X: 14, FRAY_KNOCK_Y: 6,
  FRAY_STAGGER: 0.60,           // s; no input, no cling

  // ---- boss hooks (consumed by Weaver states; minimal for slice) -------
  WEAVER_FLINCH: 0.25,
  WEAVER_STAGGER: 0.60,
  WEAVER_LUNGE_ON_BODY_HIT_BELOW_HP: 0.66, // TD3 / 03 E2 (01 had 0.5)
  WHIFF_PUNISH_TELEGRAPH: 0.80,
  WHIFF_PUNISH_COOLDOWN: 3.0,

  // ---- onboarding -------------------------------------------------------
  ONBOARD_PASSIVE_MAX: 25.0,    // s; boss passive until first hit or this
  ONBOARD_PATROL_MULT: 0.5,
  ONBOARD_STRAIN_SLOWMO: { scale: 0.4, realTime: 0.6 },

  // ---- STRETCH ----------------------------------------------------------
  WHIP: { ENABLED: false, WINDOW_START: 0.18, WINDOW_END: 0.38, SPEED: 85, DMG: 10, REBOUND: 30 },
} as const;

/** Keys into ATTACK.HITSTOP (FeedbackPreset.freeze may name one). */
export type HitStopKey = keyof typeof ATTACK.HITSTOP;

/**
 * Difficulty presets (01 §12). Sparse overrides applied on top of ATTACK by
 * the AttackTuning helpers; "Normal: as specified".
 */
export interface AttackDifficultyPreset {
  CHAIN_ENABLED?: boolean;
  AIM_ASSIST?: "OFF" | "LOW" | "HIGH";
  TIMING_ASSIST?: boolean;
  FRAY_DAMAGE?: number;
  PERFECT_WINDOW?: number;
  READY_SAFE?: number;
  SPINNERET_RADIUS?: number;
}

export const ATTACK_DIFFICULTY: Readonly<Record<"STORY" | "NORMAL" | "HARD", Readonly<AttackDifficultyPreset>>> = {
  STORY: { CHAIN_ENABLED: false, AIM_ASSIST: "HIGH", TIMING_ASSIST: true, FRAY_DAMAGE: 0 },
  NORMAL: {},
  HARD: { PERFECT_WINDOW: 0.14, READY_SAFE: 1.0, SPINNERET_RADIUS: 0.9 },
};

/**
 * WP1 local tuning: values 01 leaves implicit or that live in other docs'
 * prose (04 §9.2 gamepad, 03 §5.7 gather, 03 §6.4 sever). Names are unique
 * across config modules (T5). Owner: WP1.
 */
export const ATTACK_INPUT = {
  /** Portrait thirds (01 §5.1): x / width < 1/3 = left side, > 2/3 = right side. */
  TOUCH_SIDE_FRACTION: 1 / 3,
  /** 04 §9.2: radial stick deadzone, hysteresis on the grip threshold. */
  PAD_DEADZONE: 0.35,
  PAD_HYSTERESIS: 0.15,
  /** |stick x| above this grips toward that side; releases below (it − hysteresis). */
  PAD_STICK_GRIP: 0.5,
  /** Analogue trigger counts as held above this. */
  PAD_TRIGGER: 0.5,
  /** Standard-mapping button indices. */
  PAD: { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, DUP: 12, DDOWN: 13, DLEFT: 14, DRIGHT: 15 },
  /** Ticks of (stamp → simTime) history kept by ReleaseClock. */
  STAMP_HISTORY: 48,
  /** Button mode: releasing FIRE in DRAW above this charge shows TOO_EARLY. */
  BUTTON_EARLY_HINT_CHARGE: 0.15,
} as const;

export const ATTACK_MOTION = {
  /** 01 §2.1 "GAMEPLAY_TUNING.PLAYER.GRAVITY_AIR". */
  GRAVITY_AIR: -24,
  /** FREE steer (u/s²) and per-60 Hz-frame drag (01 §3 FREE row). */
  STEER: 36,
  DRAG_PER_FRAME: 0.99,
  DRAG_FPS_BASIS: 60,
  TUMBLE_STEER_MULT: 0.5,
  /** Web-trapped steering floor and per-extra-layer loss (legacy values). */
  TRAPPED_STEER_BASE: 0.5,
  TRAPPED_STEER_PER_MASS: 0.1,
  TRAPPED_STEER_MIN: 0.1,
  /** Knockback recoil friction and steering share while it runs (legacy values). */
  RECOIL_FRICTION: 35,
  RECOIL_STEER_MULT: 0.15,
  /** Wall bounce when not gripping: keep −20% of the into-wall speed. */
  WALL_BOUNCE: -0.2,
  /** MISS flight with no taut catch ends in TUMBLE after this (safety net). */
  MISS_MAX_TIME: 1.2,
  /** Grip contact remembered for GRIP_GRACE_AFTER; this is how far off the wall it still counts (u). */
  GRIP_CONTACT_SLOP: 0.6,
  /** Leaving a perch: its spikes cannot hurt for this long (legacy FLING.SAFE_LAUNCH_DURATION). */
  PERCH_SAFE_LAUNCH: 0.4,
  /** After breaking free of a web: spikes cannot hurt for this long (legacy 0.4 × 3.75). */
  WEB_ESCAPE_SAFE: 1.5,
  /** Web struggle: a direction change counts when |input| exceeds this. */
  STRUGGLE_INPUT: 0.1,
  /** Web struggle presses needed for one layer before mass is added (legacy default). */
  STRUGGLE_BASE_REQUIRED: 5,
  /** Spike-bug head bounce (legacy values). */
  SPIKE_HEAD_KNOCK_X: 12,
  SPIKE_HEAD_KNOCK_Y: 15,
  /** Perch carried this far below the grip band lets go (u). */
  PERCH_BAND_SLOP: 2.0,
  /** Camera velocity estimate clamp for camera-relative wall motion (u/s). */
  CAMERA_VY_MAX: 40,
  /** Floor landings publish PLAYER_LANDED only below this vy (05 §2.1 "vy < −12"). */
  LANDING_EVENT_VY: -12,
  /** 03 §5.7 outcome B: flung straight down. */
  GATHER_SPUN_FLING: 30,
  /** Squash/stretch targets (01 §8.4 LOOSE "squash 0.7 → stretch 1.6"). */
  STRIKE_STRETCH_Y: 1.6,
  STRIKE_SQUASH_XZ: 0.7,
} as const;

/** First Thread and just-in-time lessons (01 §11, 04 §7.3–7.4). Owner: WP1. */
export const ATTACK_TUTORIAL = {
  /** Step 0 "Reveal" lasts this long before GRAB THE WALL. */
  REVEAL_TIME: 1.0,
  /** Coach lifetimes (s, sim) per lesson; First Thread steps are blocking and never time out. */
  COACH_TIMEOUT: {
    CLIMB_TIP: 6, RETICLE_TIP: 6, AIM_TIP: 8, HOP_TIP: 6, THREAT_TIP: 4, SHRED_TIP: 5,
    REEL_TIP: 6, CHAIN_TIP: 6, HEAL_TIP: 6, BRACE_TIP: 6, LUNGE_TIP: 5,
  } as Readonly<Record<string, number>>,
  /** CLIMB_TIP / REEL_TIP complete after this much of the verb (s). */
  VERB_DONE_TIME: 0.4,
  /** REEL_TIP: FREE for this long after a REBOUND. */
  REEL_TIP_FREE_TIME: 2.0,
  /** HOP_TIP: a web lands within this distance of the cocoon (u). */
  HOP_TIP_NEAR: 8,
  /** BRACE_TIP shows on this grip number on touch. */
  BRACE_TIP_GRIP: 3,
  /** CLIMB_TIP shows on this grip number. */
  CLIMB_TIP_GRIP: 2,
  /** AIM_TIP after this many strike hits. */
  AIM_TIP_HITS: 2,
  /** Coach queue cap (04 §7.4). */
  COACH_QUEUE: 2,
  /** First Thread step 1: after this much idle the GRAB coach repeats once (04 §7.3). */
  GRIP_IDLE_REPEAT: 8,
  /** First STRAINED slow-mo ramp out (05 §2.1: 0.40 / 0.6 / 0.3). */
  ONBOARD_STRAIN_RAMP: 0.3,
  /** HEAL_TIP: a lantern mite within this many units of the camera centre counts as "in the band". */
  HEAL_TIP_BAND: 12,
} as const;
