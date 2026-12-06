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
