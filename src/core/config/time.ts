/**
 * Time, feedback tiers, camera feel and flash limiting: verbatim from
 * 05_feel_audio_vfx.md §11, plus `PHOTOSENSITIVITY` verbatim from
 * 02_art_bible.md §15. Owner: WP4.
 *
 * The freeze values for player beats live in ATTACK.HITSTOP (attack.ts).
 */
export const FEEDBACK_TIERS = [
  { freeze: [0, 0],        trauma: [0, 0],       loudDb: [-99, -26], padStrong: [0, 0],    vibrateMs: 0 },
  { freeze: [0, 0.03],     trauma: [0.04, 0.10], loudDb: [-26, -18], padStrong: [0, 0.10], vibrateMs: 20 },
  { freeze: [0.04, 0.06],  trauma: [0.12, 0.30], loudDb: [-18, -12], padStrong: [0, 0.20], vibrateMs: 60 },
  { freeze: [0.07, 0.12],  trauma: [0.45, 0.58], loudDb: [-12, -8],  padStrong: [0, 0.60], vibrateMs: 120 },
  { freeze: [0.14, 0.20],  trauma: [0.65, 0.75], loudDb: [-8, -5],   padStrong: [0, 0.80], vibrateMs: 200 },
  { freeze: [0.25, 0.25],  trauma: [1.0, 1.0],   loudDb: [-5, -2],   padStrong: [1.0, 1.0], vibrateMs: 9999 },
] as const;

export const TIME = {
  HITSTOP_EXTRA: { PLAYER_HURT: 0.08, PHASE: 0.20 },   // the rest live in GAMEPLAY_TUNING.ATTACK.HITSTOP
  PREADVANCE: 0.035,
  SLOWMO: {
    KILL: { scale: 0.30, hold: 1.00, rampOut: 0.80 },
    DEATH: { scale: 0.35, hold: 1.20, rampOut: 0 },
    PHASE: { scale: 0.60, hold: 0, rampOut: 0.50 },
    LAST_THREAD: { scale: 0.50, hold: 0.35, rampOut: 0.60, cooldown: 20 },
    ONBOARD_STRAIN: { scale: 0.40, hold: 0.60, rampOut: 0.30 },   // = ATTACK.ONBOARD_STRAIN_SLOWMO
  },
  AUDIO_RATE_EXP: 0.5, AUDIO_RATE_MIN: 0.5, FREEZE_LOOP_RATE: 0.25, FREEZE_LOOP_DB: -10,
  FREEZE_DUCK_IN: 0.015, FREEZE_DUCK_OUT: 0.06, SFX_TIME_LPF: { MAX: 20000, EXP: 1.2, MIN: 1200 },
} as const;

export const CAMERA_FEEL = {
  VOICES: 8, DEFAULT_DECAY: 1.8, STACK_CAP: 0.85, CLIMAX_CAP: 1.0,
  MAX_TRANSLATE: 0.85, MAX_ROLL_DEG: 1.2, MAX_DOLLY: 0.35, ALONG: 0.85, ACROSS: 0.25,
  PUNCH: { MAG: 0.6, K: 600, C: 28 }, FLOOR: { CAP: 0.25, TAU: 0.15 },
  FOV_SPRING: { K: 90, C: 13 }, ROLL_SPRING: { K: 60, C: 9 }, STRIKE_ROLL_DEG: 0.6, DRAW_FOV_PCT: -0.03,
  KILL_PUSH: { FOV_PCT: -0.12, Z_FROM: -38, Z_TO: -34, IN: 1.2, HOLD_UNTIL: 3.2, OUT: 1.0 },
  DEATH_PUSH: { FOV_PCT: -0.08, IN: 1.0 },
  REDUCED_MOTION_SHAKE: 0.3,
} as const;

export const FLASH_LIMITER = { MIN_INTERVAL_MS: 333, MAX_PER_SEC: 2, MERGE_MS: 50,
  DOWNGRADE_FX_INTENSITY: 8, DOWNGRADE_RIM: 3.0,
  IMPACT_FRAME: { CONTRAST: 1.35, SAT: -25, VIGNETTE_ADD: 0.25, RESTORE: 0.06 } } as const;   // PHOTOSENSITIVITY (02) stays the source of the counted thresholds

export const PHOTOSENSITIVITY = { FLASH_MIN_INTERVAL_MS: 333, LUMA_SWINGS_PER_SEC_MAX: 3,
  FULLSCREEN_LUMA_DELTA_MAX: 0.20, STRONG_FLASH_AREA_MAX: 0.25, PULSE_MAX_HZ: 2,
  EXPOSURE_KICK_MAX: 0.08, CA_MAX: 12, FX_LIGHT_MAX_RANGE: 10, COUNTED_FX_INTENSITY: 12, COUNTED_RIM: 3.0 } as const;

/**
 * Not in the docs' tables but required by 05 §6 ("rim > 3.0 on an actor whose
 * screen area ≥ 5%"): the screen-area floor below which a rim is not counted.
 */
export const FLASH_COUNTED_RIM_MIN_AREA = 0.05;

/**
 * Play-frame camera (04 §3.1, 02 §6): FOVMODE_HORIZONTAL_FIXED so the 28.4 u
 * play width plus a 0.8 u margin each side always fits the frame width; taller
 * frames see more shaft, never less width. Frames wider than MAX_ASPECT (no
 * portrait frame yet) keep the MAX_ASPECT height and show extra side wall.
 */
export const CAMERA_FRAME = {
  PLAY_WIDTH: 28.4, MARGIN: 0.8, Z: -38, MAX_ASPECT: 0.5625,
  /** Scroll follow (from today's camera, kept): comfort band and recentre speed. */
  FOLLOW_MIN_STEP: 12.0, RECENTRE_RATE: 5.0, WEAVER_LOOK_UP_START: 10.0, WEAVER_LOOK_UP_GAIN: 0.3, WEAVER_LOOK_UP_MAX: 6.0,
  /** Cinematic push easing for the directive (CameraDirective.pushTargetX / pushZ). */
  PUSH_TAU: 0.35,
  /** Shaft half-width the push target is clamped to so the frame stays inside the walls. */
  PUSH_X_CLAMP: 6.0,
} as const;
