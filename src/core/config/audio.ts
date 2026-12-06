/**
 * Audio, music and ambience (05 §8–9, §11). WP0 skeleton: the values the
 * config skeleton gives; WP5 fills DUCKS/SYNTHS/CUES/STATES/AMBIENCE.
 * Owner: WP5.
 *
 * Hard rule for this project: every sound is synthesized at runtime
 * (Tone.js / WebAudio). Files in `public/sfx` are optional extras that must
 * degrade silently when missing. No remote fetches.
 */
export type CueId = string;
export type DuckId = string;

export const AUDIO = {
  CONTEXT: { LATENCY: "interactive", LOOKAHEAD: 0.1 },
  UNITY_RMS_DB: -12, VOICE_CAP: { SFX: 32, UI: 6 },
  BUSES: { SFX: -4, MUSIC: -10, AMBIENCE: -14, UI: -8, BUG: -8, RETURN_SHAFT: -10, RETURN_SLAP: -16 },
  REVERB: { HIGH: { decay: 2.8, preDelay: 0.02 }, LOW: { decay: 1.6, preDelay: 0.02 } },
  SLAP: { time: 0.19, feedback: 0.22, lpf: 3000 },
  MASTER: { COMP: { threshold: -18, ratio: 2.5, attack: 0.010, release: 0.18, knee: 6 }, LIMIT: -1,
            NIGHT: { threshold: -24, ratio: 4, highTierCutDb: -4 } },
  PAN_SCALE: 0.6, BELOW_FRAME_Y: -14, BELOW_FRAME_LPF: 2500,
  DUCKS: {} as Readonly<Record<DuckId, unknown>>,     // §8.4 rows (WP5)
  SYNTHS: {} as Readonly<Record<string, unknown>>,    // §8.9 (WP5)
  CUES: {} as Readonly<Record<CueId, unknown>>,       // §8.10 (WP5)
  SAMPLES: [] as readonly string[],                   // §8.11 kept files (optional extras only)
} as const;

/** TD6: 05 §9 wins (A Phrygian, 90 BPM); 03's layer thresholds fold into STATES as intensity gates. */
export const MUSIC = {
  BPM: 90, KEY: "A", MOTIF: ["A4", "Bb4", "A4", "E4", "F4"],
  PLUCKS: { READY: "A3", PERFECT: "E5", CHAIN: ["A3", "C4", "E4", "A4"], RISER: ["E3", "A3"] },
  DRONE_LPF: { FREE: 320, DRAW_MAX: 900, READY: 1100, STRAIN_MAX: 1800, LOOSE_SPIKE: 2400, SPIKE_DECAY: 0.4, TAU: 0.08 },
  HEAT: { DECAY: 0.15, HURT: 0.25, FRAY: 0.15, HIT: 0.10 },
  /** 03 §10 layer gates (TD6): L1 ≥ 20, L2 ≥ 45 or phase ≥ 2, L3 ≥ 70 or P3b. */
  LAYER_GATES: { L1: 20, L2: 45, L2_PHASE: 2, L3: 70 },
  STATES: {} as Readonly<Record<string, unknown>>,    // §9.3 rows (WP5)
} as const;

export const AMBIENCE = {} as Readonly<Record<string, unknown>>; // §9.6 rows (WP5)
