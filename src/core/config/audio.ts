/**
 * Audio, music and ambience (05 §8–9, §11). Owner: WP5.
 *
 * Hard rule for this project: every sound is synthesized at runtime
 * (Tone.js / WebAudio). Files in `public/sfx` are optional extras that must
 * degrade silently when missing: every cue that has a sample layer also has
 * a synth layer, so the game is fully voiced with zero audio files. No remote
 * fetches.
 */
export type CueId = string;
export type DuckId = string;

/** 05 §8.6 time classes. */
export type CueClass = "IMPACT" | "SIM" | "UI" | "MUSIC";

export interface CueSpec {
  /** Feedback tier F0..F5 (priority = min(3, tier)). */
  readonly tier: 0 | 1 | 2 | 3 | 4 | 5;
  /** dB relative to unity (−12 dBFS RMS). */
  readonly gainDb: number;
  /** Overlapping voices allowed for this cue. */
  readonly voices: number;
  /** Minimum retrigger interval (s, real). */
  readonly minInterval: number;
  readonly cls: CueClass;
  /** Reverb ("shaft") and slap-back send levels, 0..1. */
  readonly shaft?: number;
  readonly slap?: number;
}

export interface DuckSpec {
  /** dB on the music stems, ambience and SIM-class SFX loops. */
  readonly stems: number;
  readonly amb: number;
  readonly sfx: number;
  /** LPF cutoff on stems/ambience while active (0 = none). */
  readonly lpf: number;
  readonly attack: number;
  /** Seconds; < 0 means "while held" (TELEGRAPH, PAUSE, KILL). */
  readonly hold: number;
  readonly release: number;
}

const c = (
  tier: CueSpec["tier"], gainDb: number, voices: number, minInterval: number, cls: CueClass,
  shaft = 0, slap = 0
): CueSpec => ({ tier, gainDb, voices, minInterval, cls, shaft, slap });

export const AUDIO = {
  CONTEXT: { LATENCY: "interactive", LOOKAHEAD: 0.1 },
  UNITY_RMS_DB: -12, VOICE_CAP: { SFX: 32, UI: 6 },
  BUSES: { SFX: -4, MUSIC: -10, AMBIENCE: -14, UI: -8, BUG: -8, RETURN_SHAFT: -10, RETURN_SLAP: -16 },
  REVERB: { HIGH: { decay: 2.8, preDelay: 0.02 }, LOW: { decay: 1.6, preDelay: 0.02 } },
  SLAP: { time: 0.19, feedback: 0.22, lpf: 3000 },
  MASTER: { COMP: { threshold: -18, ratio: 2.5, attack: 0.010, release: 0.18, knee: 6 }, LIMIT: -1,
            NIGHT: { threshold: -24, ratio: 4, highTierCutDb: -4 } },
  PAN_SCALE: 0.6, PAN_HALF_WIDTH: 14.2, BELOW_FRAME_Y: -14, BELOW_FRAME_LPF: 2500,
  /** 05 §4.6 / §8.6 time classes. */
  TIME: {
    FREEZE_RATE: 0.25, FREEZE_DB: -10, FREEZE_IN: 0.015, FREEZE_OUT: 0.06,
    SFX_LPF_MIN: 1200, SFX_LPF_EXP: 1.2, MUSIC_LPF_MIN: 600, MUSIC_LPF_EXP: 1.5,
  },
  /**
   * Synth calibration (05 §8.8): output trim in dB per synth recipe so that
   * velocity 1 sits near unity (−12 dBFS RMS). Calibrated by ear/meter in
   * `?audiodebug`.
   */
  SYNTH_TRIM: {
    PLUCK: -2, PLUCK_DULL: 0, BELL: -10, SUB: -4, CRACK: -6, GLASS: -16, TEAR: -8, TICK: -18,
    THUD: -4, CLANK: -16, HISS: -10, NOISE_LOW: -6, THWIP: -6, WHOOSH: -4, GROWL: -8,
  } as Readonly<Record<string, number>>,
  /** 05 §8.4 (HURT_SOFT = webbed: HURT at half depth, no LPF). */
  DUCKS: {
    TELEGRAPH: { stems: -3, amb: -2, sfx: 0, lpf: 0, attack: 0.15, hold: -1, release: 0.50 },
    HIT:       { stems: -9, amb: -9, sfx: -3, lpf: 400, attack: 0.01, hold: 0.25, release: 0.35 },
    CRIT:      { stems: -12, amb: -12, sfx: -4, lpf: 300, attack: 0.01, hold: 0.35, release: 0.50 },
    HURT:      { stems: -6, amb: -6, sfx: 0, lpf: 900, attack: 0.01, hold: 0.20, release: 0.40 },
    HURT_SOFT: { stems: -3, amb: -3, sfx: 0, lpf: 0, attack: 0.01, hold: 0.20, release: 0.40 },
    BLAST:     { stems: -6, amb: -8, sfx: 0, lpf: 600, attack: 0.01, hold: 0.15, release: 0.40 },
    PHASE:     { stems: -18, amb: -10, sfx: -3, lpf: 250, attack: 0.01, hold: 0.60, release: 1.00 },
    KILL:      { stems: -60, amb: -14, sfx: 0, lpf: 200, attack: 0.005, hold: -1, release: 2.0 },
    PAUSE:     { stems: -8, amb: -12, sfx: -60, lpf: 500, attack: 0.10, hold: -1, release: 0.30 },
  } as Readonly<Record<DuckId, DuckSpec>>,
  /** 05 §8.9 recipe ids (built by SynthBank). */
  SYNTHS: {
    PLUCK: { attackNoise: 1.2, dampening: 3800, resonance: 0.94, pool: 4 },
    PLUCK_DULL: { attackNoise: 0.6, dampening: 1200, resonance: 0.85, pool: 2 },
    BELL: { harmonicity: 3.01, modulationIndex: 6, decay: 0.3, pool: 3 },
    SUB: { pitchDecay: 0.05, octaves: 3, decay: 0.35, pool: 2 },
    CRACK: { bp: 2500, q: 2, decay: 0.06, pool: 2 },
    GLASS: { harmonicity: 5.1, modulationIndex: 32, resonance: 4000, octaves: 1.5, decay: 0.4, pool: 2 },
    TEAR: { hpf: 2000, decay: 0.08, pool: 1 },
    TICK: { harmonicity: 12, resonance: 6000, decay: 0.03, pool: 3 },
    THUD: { pitchDecay: 0.03, octaves: 2, decay: 0.15, pool: 2 },
    CLANK: { harmonicity: 3.1, resonance: 3000, decay: 0.25, pool: 1 },
  },
  /** 05 §8.10 cue table (layers live in src/audio/CueTable.ts). */
  CUES: {
    GRIP: c(1, -20, 3, 0.05, "IMPACT", 0.10),
    RUNG_CREAK: c(1, -24, 2, 0.1, "IMPACT"),
    DRAW_CREAK: c(0, -30, 1, 0, "SIM"),
    DRAW_RISER: c(0, -30, 1, 0, "SIM"),
    PLUCK_READY: c(1, -18, 3, 0.05, "IMPACT", 0.25),
    PERFECT_SHIMMER: c(1, -22, 1, 0.05, "IMPACT", 0.3),
    THRUM: c(0, -28, 1, 0, "SIM"),
    STRAIN_LOOP: c(0, -28, 1, 0, "SIM"),
    STRAIN_TICK: c(1, -24, 1, 0.3, "SIM"),
    CRACK_SNAP: c(1, -20, 2, 0.05, "IMPACT", 0, 0.2),
    TWANG: c(2, -14, 3, 0.05, "IMPACT", 0.3),
    TWANG_DULL: c(2, -16, 2, 0.05, "IMPACT", 0.2),
    WHOOSH: c(2, -16, 3, 0.05, "IMPACT"),
    WHOOSH_LIGHT: c(1, -22, 2, 0.05, "IMPACT"),
    SUB_THUMP: c(2, -14, 2, 0.05, "IMPACT"),
    STRIKE_WHISTLE: c(0, -26, 1, 0, "SIM"),
    SHRED: c(1, -18, 3, 0.04, "IMPACT"),
    HIT_BODY: c(3, -9, 2, 0.04, "IMPACT", 0.35, 0.25),
    HIT_CRIT: c(4, -6, 2, 0.04, "IMPACT", 0.45, 0.3),
    PERFECT_BELL: c(3, -12, 1, 0.05, "IMPACT", 0.4),
    PLUCK_CHAIN: c(1, -18, 3, 0.03, "IMPACT", 0.3),
    CHAIN_LOST: c(0, -26, 1, 0.2, "IMPACT"),
    FWIP: c(1, -22, 1, 0.1, "IMPACT"),
    WHIP_CRACK: c(2, -14, 1, 0.1, "IMPACT", 0, 0.3),
    PLUCK_DOWN: c(1, -24, 1, 0.1, "IMPACT"),
    GLANCE: c(1, -20, 2, 0.5, "IMPACT"),
    FRAY_SNAP: c(3, -10, 1, 0.1, "IMPACT", 0.5, 0.4),
    TOW_SCRAPE: c(0, -28, 1, 0, "SIM"),
    RATCHET: c(0, -26, 1, 0, "SIM"),
    THUD_SOFT: c(1, -24, 1, 0.2, "IMPACT"),
    FIBRE_SCRAPE: c(0, -30, 1, 0, "SIM"),
    WEB_SHOT: c(1, -20, 2, 0.05, "SIM"),
    CHARGE_WHISTLE: c(1, -22, 2, 0.05, "SIM", 0.2),
    THORN_TICK: c(1, -22, 1, 0.05, "IMPACT"),
    THWIP: c(1, -20, 3, 0.03, "IMPACT", 0, 0.2),
    THWIP_SOFT: c(1, -24, 3, 0.03, "IMPACT", 0, 0.2),
    BOSS_TAUNT: c(1, -18, 1, 3.0, "SIM", 0.3),
    BOSS_GRUNT: c(1, -20, 1, 0.5, "SIM", 0.3),
    BOSS_SCREECH: c(4, -8, 1, 0.5, "SIM", 0.5),
    SPLAT: c(0, -26, 3, 0.05, "IMPACT"),
    EXPOSED_CHIME: c(1, -18, 1, 0.2, "IMPACT", 0.5),
    EXPOSED_END: c(0, -26, 1, 0.2, "IMPACT", 0.5),
    BASS_SWELL: c(1, -21, 1, 0.2, "SIM"),
    LUNGE_RUSH: c(2, -14, 1, 0.2, "IMPACT"),
    THUD: c(1, -18, 2, 0.05, "IMPACT", 0, 0.2),
    SHOCK_HUM: c(1, -21, 1, 0.2, "SIM"),
    SHOCK_BOOM: c(3, -9, 1, 0.2, "IMPACT", 0.6),
    PHASE_STINGER: c(4, -6, 1, 1.0, "MUSIC"),
    LAMP_DIE: c(0, -26, 2, 0.1, "IMPACT", 0.4),
    LAMP_ON: c(0, -28, 2, 0.1, "IMPACT", 0.4),
    GAIT_TAP: c(0, -34, 2, 0.06, "SIM"),
    HURT_THORN: c(3, -10, 1, 0.1, "IMPACT", 0.2),
    HURT_SPIKE: c(3, -10, 1, 0.1, "IMPACT", 0.2),
    HURT_HEAVY: c(3, -9, 1, 0.1, "IMPACT", 0.3),
    TINK: c(1, -26, 2, 0.05, "IMPACT"),
    WEBBED: c(2, -14, 1, 0.2, "IMPACT"),
    STRUGGLE_TICK: c(1, -24, 2, 0.06, "IMPACT"),
    WEB_BREAK: c(2, -12, 1, 0.2, "IMPACT", 0.3),
    LAST_THREAD: c(2, -16, 1, 20, "IMPACT", 0.5),
    HEAL_CHIME: c(1, -20, 3, 0.08, "IMPACT", 0.3),
    BUG_POP: c(2, -14, 2, 0.04, "IMPACT"),
    CLANK: c(1, -20, 2, 0.05, "IMPACT", 0, 0.3),
    SPAWN_TICK: c(0, -26, 1, 0.3, "IMPACT"),
    MATERIALIZE: c(0, -30, 2, 0.1, "IMPACT", 0.3),
    KILL_IMPACT: c(5, -3, 1, 1.0, "IMPACT", 0.6, 0.4),
    DEATH_RISER: c(5, -14, 1, 1.0, "IMPACT", 0.5),
    SHATTER: c(5, -5, 1, 1.0, "IMPACT", 0.7),
    PLAYER_DEATH: c(5, -4, 1, 1.0, "IMPACT", 0.6),
    DEFEAT_BED: c(5, -12, 1, 1.0, "IMPACT"),
    UI_MOVE: c(0, -22, 2, 0.03, "UI"),
    UI_CONFIRM: c(0, -18, 2, 0.05, "UI"),
    UI_BACK: c(0, -22, 2, 0.05, "UI"),
    UI_PAUSE: c(0, -20, 1, 0.1, "UI"),
    UI_RESUME: c(0, -20, 1, 0.1, "UI"),
    UI_TICK: c(0, -24, 2, 1 / 12, "UI"),
    UI_STEP: c(0, -20, 1, 0.1, "UI"),
    UI_REVEAL: c(0, -20, 1, 0.1, "UI"),
    UI_DING: c(0, -18, 1, 0.1, "UI"),
    UI_ERROR: c(0, -22, 1, 0.1, "UI"),
    CALLOUT_FAIL: c(0, -24, 1, 0.2, "UI"),
  } as Readonly<Record<CueId, CueSpec>>,
  /**
   * §8.11 kept files (optional extras only; a missing file degrades to the
   * cue's synth layers). `boss_boing` and `crowd_*` are retired (FD13, 02 §12).
   * The three bug loops are one recording at three rates (identical files).
   */
  SAMPLES: [
    "stuck-in-web-shot_stick-to-surface", "stage1-3_tether_stretch", "stage3_tether_stretch",
    "tether_ratchet", "player_fling", "boss_hit", "boss_hit_spider_sounds", "boss_annoyed",
    "boss_death", "web_shot", "web_splat", "web_hit_player", "web_break", "touched_spike",
    "health_bug_rupture", "health_bug_fly_1", "player_death_slowmo", "player_death_rumble",
  ] as readonly string[],
  SAMPLE_DIR: "sfx/",
  /** Loudness normalization window (05 §8.8). */
  NORM_WINDOW_S: 0.3,
  /** Boot never waits longer than this for the optional samples. */
  LOAD_TIMEOUT_S: 4,
  BUG_LOOPS: { CAP: 3, RATES: [0.95, 1.0, 1.05], GAIN_DB: -28 },
} as const;

/** TD6: 05 §9 wins (A Phrygian, 90 BPM); 03's layer thresholds fold into STATES as intensity gates. */
export const MUSIC = {
  BPM: 90, KEY: "A", MOTIF: ["A4", "Bb4", "A4", "E4", "F4"],
  PLUCKS: { READY: "A3", PERFECT: "E5", CHAIN: ["A3", "C4", "E4", "A4"], RISER: ["E3", "A3"] },
  DRONE_LPF: { FREE: 320, DRAW_MAX: 900, READY: 1100, STRAIN_MAX: 1800, LOOSE_SPIKE: 2400, SPIKE_DECAY: 0.4, TAU: 0.08 },
  DRONE_SPREAD: { BASE: 12, STRAINED: 25 },
  HEAT: { DECAY: 0.15, HURT: 0.25, FRAY: 0.15, HIT: 0.10, PULSE_LPF_ADD: 600, CLICK_ADD: 0.1 },
  TENSION_CLICK_ADD: 0.15,
  /** 03 §10 layer gates (TD6): L1 ≥ 20, L2 ≥ 45 or phase ≥ 2, L3 ≥ 70 or P3b. */
  LAYER_GATES: { L1: 20, L2: 45, L2_PHASE: 2, L3: 70 },
  PULSE: ["A1", "A1", "A1", "Bb1", "A1", "A1", "G1", "A1"],
  PAD_P2: [["A2", "C3", "E3"], ["F2", "A2", "C3"], ["Bb2", "D3", "F3"], ["A2", "C3", "E3"]],
  PAD_P3: [["A2", "C3", "E3"], ["Bb2", "D3", "F3"], ["E2", "G#2", "B2"], ["A2", "C3", "E3"]],
  /** §9.3 state table: dB on the stems bus (null = off), click probability, 16ths flag. */
  STATES: {
    SILENT:  { drone: null, pulse: null, clicks: null, kick: null, snare: null, pad: null, heart: null, prob: 0, sixteenths: false, droneLpf: 320, padLpf: 1800 },
    TITLE:   { drone: -24, pulse: null, clicks: null, kick: null, snare: null, pad: -28, heart: null, prob: 0, sixteenths: false, droneLpf: 250, padLpf: 800 },
    INTRO:   { drone: -22, pulse: null, clicks: null, kick: null, snare: null, pad: null, heart: null, prob: 0, sixteenths: false, droneLpf: 280, padLpf: 800 },
    ONBOARD: { drone: -20, pulse: null, clicks: -30, kick: null, snare: null, pad: null, heart: null, prob: 0.20, sixteenths: false, droneLpf: 0, padLpf: 1800 },
    P1:      { drone: -18, pulse: -20, clicks: -26, kick: null, snare: null, pad: null, heart: null, prob: 0.35, sixteenths: false, droneLpf: 0, padLpf: 1800 },
    P2:      { drone: -17, pulse: -18, clicks: -24, kick: -16, snare: null, pad: -24, heart: null, prob: 0.60, sixteenths: false, droneLpf: 0, padLpf: 1800 },
    P3:      { drone: -16, pulse: -18, clicks: -24, kick: -14, snare: -20, pad: -22, heart: null, prob: 0.80, sixteenths: true, droneLpf: 0, padLpf: 1800 },
    VICTORY: { drone: null, pulse: null, clicks: null, kick: null, snare: null, pad: -22, heart: null, prob: 0, sixteenths: false, droneLpf: 320, padLpf: 2400 },
    DEFEAT:  { drone: null, pulse: null, clicks: null, kick: null, snare: null, pad: null, heart: null, prob: 0, sixteenths: false, droneLpf: 320, padLpf: 1200 },
  },
  /** Low-HP rows: HEART −20 at HP ≤ 2 in P3, −16 at HP = 1 anywhere (pad LPF 600). */
  HEART: { P3_LOW_HP: 2, P3_DB: -20, LAST_DB: -16, LAST_PAD_LPF: 600 },
  BREATH: { IN: 0.05, OUT: 0.3, DRONE_DB: 2, PAD_DB: 3 },
  LAYER_RAMP: 0.5,
  STINGER_DB: -6,
  TAPE_STOP: { BPM_TO: 20, DUR: 0.8, DETUNE: -2400, LPF: 300 },
  SEVER_SILENCE: 1.2,
} as const;

export type MusicState = keyof typeof MUSIC.STATES;

/** §9.6 ambience bed. */
export const AMBIENCE = {
  ROOM: { db: -30, lpf: 160 },
  WIND: { db: -34, q: 0.8, min: 350, max: 700, hz: 0.07, strainedAdd: 200, p3Db: 3 },
  LAMP_HUM: { db: -40, f1: 120, f2: 240, f2Db: -8, fade: 0.6 },
  CREAKS: { db: -32, minS: 7, maxS: 15, pan: 0.8 },
  DRIPS: { db: -36, minS: 3, maxS: 9, notes: ["E6", "A6"] },
  BROOD_PULSE: { db: -28, hz: 41, amHz: 0.8, fadeIn: 4 },
  LEVEL_RAMP: 1.0,
} as const;
