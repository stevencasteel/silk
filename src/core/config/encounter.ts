/**
 * Encounter structure: verbatim from 03_boss_and_pacing.md §12, minus
 * `DEATH.CONVULSE_SCALE` / `DEATH.CONVULSE_REAL` (TD4: the kill slow-mo comes
 * from TIME.SLOWMO.KILL). `ENCOUNTER_MUSIC` is not created (TD6). Owner: WP3.
 */
import type { EncounterBeatId } from "../../contracts/GameplayTypes";

export const WEAVER_ENCOUNTER = {
  PHASE_HP_FRAC: [1.0, 0.66, 0.33] as const,  // art bible ART_PHASES.HP_FRAC reads this
  CRESCENDO_HP_FRAC: 0.12,
  PHASE_CLAMP: true,
  EXPOSED_DAMAGE_MULT: 1.5,
  EXPOSED_END_WARN: 0.30,
  HIT_LULL_BOSS: 1.0, HURT_LULL_BOSS: 2.0,
  MIN_TELEGRAPH: 0.70,
  MIN_SHOT_RANGE: 12.0,
  WEB_IMMUNITY_AFTER_ESCAPE: 1.5, WEB_MASS_MAX: 3,
  CHECKPOINTS: { ENABLED: true, MINI_INTRO: 2.0, RELAX: 3.0 },
  INTRO: { FULL: 10.4, SKIP_AFTER: 1.0, SKIP_TO: 9.4, SHORT: 3.5, CAM_START_OFFSET: -14, CAM_RISE_TIME: 2.0,
           LAMP_STAGGER: 0.25, LAMP_RAMP: 0.5, EYE_PAIR_STAGGER: 0.12, DESCEND_TIME: 1.0, BAR_FILL: 1.2, SCREECH_TRAUMA: 0.35 },
  TRANSITION_12: { INVULN: 6.5, RELAX: 3.0, FIRST_TELEGRAPH_AT: 8.0, SLAM_AT: 1.2, DEMO_AT: 2.4, GIFT_AT: 4.9, BREAK_TRAUMA: 0.7 },
  TRANSITION_23: { INVULN: 8.0, RELAX: 3.5, FIRST_TELEGRAPH_AT: 10.0, LIGHTS_OUT_AT: 1.0, DARK_AT: 2.5, DARK_TIME: 1.0,
                   EYES_AT: 3.5, DEMO_AT: 4.3, DEMO_TELEGRAPH: 2.0, GIFT_AT: 7.2 },
  CRESCENDO: { EXPOSED_ADD: 0.3, EYE_EMISSIVE: 1.8, PURGE_TIME: 0.4 },
  DEATH: { EYE_SHUTTER_STAGGER: 0.1, LEG_STAGGER: 0.15, FALL_GRAVITY: -30,
           FALL_SPIN_REV_S: 0.3, SEVER_PROMPT_AT: 2.6, SEVER_AUTO_AFTER: 3.0, SEVER_FREEZE: 0.12, IMPACT_DELAY: 1.2,
           LAMPS_RETURN_DELAY: 2.0, LAMP_RETURN_STAGGER: 0.15, BURST_DELAY: 2.4, TITLE_DELAY: 4.0, RESULTS_DELAY: 5.5 },
  DEFEAT: { HITSTOP: 0.12, SLOWMO_SCALE: 0.3, SLOWMO_REAL: 0.8, REEL_SPEED: 18, CARD_AT: 3.2 },
} as const;

export const WEAVER_PHASES = [
  { id: 1, patrol: 4.5, hold: 0.22, scroll: 6.75, slotGap: 2.2, restMult: 2, shotT: 1.40, shotSpeed: 15, variants: 'GGT',
    bodyReaction: 'FLINCH', counterLunge: null, maxIdle: 8.0, dropMinGap: 16, deck: 'P1' },
  { id: 2, patrol: 6.0, hold: 0.22, scroll: 7.5, slotGap: 1.6, restMult: 2, shotT: 1.30, shotSpeed: 17, variants: 'GT',
    bodyReaction: 'COUNTER_LUNGE', counterLunge: { prep: 0.80, cooldown: 6.0 }, maxIdle: 6.0, dropMinGap: 12, deck: 'P2' },
  { id: 3, patrol: 7.5, hold: 0.22, scroll: 8.5, slotGap: 1.1, restMult: 2, shotT: 1.20, shotSpeed: 19, variants: 'TTG',
    bodyReaction: 'COUNTER_LUNGE', counterLunge: { prep: 0.70, cooldown: 5.0 }, maxIdle: 5.0, dropMinGap: 10, deck: 'P3' },
] as const;
export const WEAVER_CRESCENDO = { hold: 0.30, slotGap: 0.9, restMult: 2, deck: 'P3B' } as const;

export const ENCOUNTER_DIFFICULTY = {
  STORY:  { HP: 0.70, TELEGRAPH: 1.25, SLOT_GAP: 1.40, BUDGET: 0.70, EXPOSED: 1.30, HEAL_CAP_ADD: 1,  CHECKPOINTS: true,  COUNTER_LUNGE_FROM: null, HALVE_THORNS: true },
  NORMAL: { HP: 1.00, TELEGRAPH: 1.00, SLOT_GAP: 1.00, BUDGET: 1.00, EXPOSED: 1.00, HEAL_CAP_ADD: 0,  CHECKPOINTS: true,  COUNTER_LUNGE_FROM: 2,    HALVE_THORNS: false },
  HARD:   { HP: 1.15, TELEGRAPH: 0.90, SLOT_GAP: 0.85, BUDGET: 1.15, EXPOSED: 0.85, HEAL_CAP_ADD: -1, CHECKPOINTS: false, COUNTER_LUNGE_FROM: 1,    HALVE_THORNS: false },
} as const;

// ---------------------------------------------------------------------------
// WP3 late config (T5): set-piece timelines as data. Every timestamp below is
// read from WEAVER_ENCOUNTER (config wins) or transcribed from the 03 §6
// tables where WEAVER_ENCOUNTER has no key. EncounterFlow publishes one
// ENCOUNTER_BEAT per row at `at` seconds after the timeline starts.
// ---------------------------------------------------------------------------


export interface EncounterTimelineStep {
  readonly at: number;
  readonly beat: EncounterBeatId;
}

const I = WEAVER_ENCOUNTER.INTRO;
const T12 = WEAVER_ENCOUNTER.TRANSITION_12;
const T23 = WEAVER_ENCOUNTER.TRANSITION_23;
const D = WEAVER_ENCOUNTER.DEATH;
const F = WEAVER_ENCOUNTER.DEFEAT;

/** Flow tuning that 03 states in prose (not in the §12 block). */
export const ENCOUNTER_FLOW = {
  /** 03 §6.1: the camera rise lands at +4 u above play framing. */
  INTRO_CAM_PEAK_OFFSET: 4,
  /** 03 §6.1: return to play framing over 1.0 s from INTRO_RETURN. */
  INTRO_RETURN_TIME: 1.0,
  /** 01 §11 passive window on a profile's first run is ATTACK.ONBOARD_PASSIVE_MAX (25 s);
   *  later runs keep a short grace so a returning player is not idle for 25 s. */
  ONBOARD_REPEAT_MAX: 6.0,
  /** 03 §6.4: fall FOV change (%). */
  FALL_FOV_PCT: -4,
  /** SEVER fallback: proceed as auto-sever if WP1's WEAVER_SEVERED has not arrived by autoAfter + this. */
  SEVER_FALLBACK_GRACE: 0.25,
  /** Real seconds after SEVER_PROMPT before an auto-sever is assumed (= DEATH.SEVER_AUTO_AFTER). */
  SEVER_AUTO_AFTER: D.SEVER_AUTO_AFTER,
} as const;

export const ENCOUNTER_TIMELINES = {
  /** 03 §6.1, first run of a profile (10.4 s, skippable after 1.0 s to 9.4 s). */
  INTRO_FULL: [
    { at: 0.0, beat: "INTRO_START" },
    { at: 0.6, beat: "INTRO_LAMPS_ON" },
    { at: 1.5, beat: "INTRO_COCOON" },
    { at: 3.0, beat: "INTRO_CAM_RISE" },
    { at: 5.0, beat: "INTRO_PLUCK" },
    { at: 5.4, beat: "INTRO_EYES_OPEN" },
    { at: 6.4, beat: "INTRO_DESCEND" },
    { at: 7.4, beat: "INTRO_SCREECH" },
    { at: 7.6, beat: "INTRO_NAME_CARD" },
    { at: I.SKIP_TO, beat: "INTRO_RETURN" },
    { at: I.FULL, beat: "CONTROL" },
  ],
  /** 03 §6.1, later runs (3.5 s): eyes open → name card → control. */
  INTRO_SHORT: [
    { at: 0.0, beat: "INTRO_START" },
    { at: 0.0, beat: "INTRO_LAMPS_ON" },
    { at: 0.3, beat: "INTRO_EYES_OPEN" },
    { at: 0.9, beat: "INTRO_NAME_CARD" },
    { at: 2.5, beat: "INTRO_RETURN" },
    { at: I.SHORT, beat: "CONTROL" },
  ],
  /** 03 §6.6: checkpoint mini-intro (2.0 s): eyes open, name card, phase card; then RELAX. */
  CHECKPOINT: [
    { at: 0.0, beat: "INTRO_START" },
    { at: 0.0, beat: "INTRO_LAMPS_ON" },
    { at: 0.2, beat: "INTRO_EYES_OPEN" },
    { at: 0.5, beat: "INTRO_NAME_CARD" },
    { at: 0.9, beat: "PHASE_CARD" },
    { at: WEAVER_ENCOUNTER.CHECKPOINTS.MINI_INTRO, beat: "CONTROL" },
  ],
  /** 03 §6.2 "Brown-out" (sim time). */
  TRANSITION_12: [
    { at: 0.0, beat: "PHASE_BREAK" },
    { at: 0.25, beat: "PURGE" },
    { at: 0.30, beat: "EYES_BLINK" },
    { at: 0.60, beat: "CLIMB" },
    { at: T12.SLAM_AT, beat: "SLAM" },
    { at: T12.SLAM_AT, beat: "LAMPS_DIE" },
    { at: 1.60, beat: "CRACKS_OPEN" },
    { at: 2.00, beat: "PHASE_CARD" },
    { at: T12.DEMO_AT, beat: "DEMO_LUNGE" },
    { at: T12.GIFT_AT, beat: "ASCEND" },
    { at: T12.GIFT_AT, beat: "GIFT" },
    { at: T12.INVULN, beat: "INVULN_END" },
    { at: T12.INVULN + T12.RELAX, beat: "RELAX_END" },
  ],
  /** 03 §6.3 "Lights Out" (sim time). */
  TRANSITION_23: [
    { at: 0.0, beat: "PHASE_BREAK" },
    { at: 0.25, beat: "PURGE" },
    { at: 0.40, beat: "CLIMB" },
    { at: T23.LIGHTS_OUT_AT, beat: "LIGHTS_OUT" },
    { at: T23.DARK_AT, beat: "DARKNESS" },
    { at: T23.EYES_AT, beat: "EYES_RELIGHT" },
    { at: T23.EYES_AT, beat: "CRACKS_OPEN" },
    { at: T23.EYES_AT, beat: "PHASE_CARD" },
    { at: T23.DEMO_AT, beat: "DEMO_GATHER" },
    { at: T23.GIFT_AT, beat: "ASCEND" },
    { at: T23.GIFT_AT, beat: "GIFT" },
    { at: T23.INVULN, beat: "INVULN_END" },
    { at: T23.INVULN + T23.RELAX, beat: "RELAX_END" },
  ],
  /** 03 §6.4 DYING up to the prompt (REAL time; TD4). */
  DYING: [
    { at: 0.0, beat: "KILL" },
    { at: 0.25, beat: "CONVULSE" },
    { at: 1.25, beat: "LEGS_FAIL" },
    { at: 2.45, beat: "FALL" },
    { at: D.SEVER_PROMPT_AT, beat: "SEVER_PROMPT" },
  ],
  /** 03 §6.4 after the sever (REAL time, t = 0 at SEVERED). */
  OUTRO: [
    { at: 0.0, beat: "SEVERED" },
    { at: D.IMPACT_DELAY, beat: "IMPACT_BELOW" },
    { at: D.LAMPS_RETURN_DELAY, beat: "LAMPS_RETURN" },
    { at: D.BURST_DELAY, beat: "VICTORY_BURST" },
    { at: D.TITLE_DELAY, beat: "VICTORY_TITLE" },
    { at: D.RESULTS_DELAY, beat: "RESULTS" },
  ],
  /** 03 §6.5 "Wrapped" (REAL time; TD5). */
  DEFEAT: [
    { at: 0.0, beat: "DEFEAT_HIT" },
    { at: F.HITSTOP, beat: "DEFEAT_SLOWMO" },
    { at: F.HITSTOP + F.SLOWMO_REAL, beat: "DEFEAT_GATHER" },
    { at: 2.60, beat: "DEFEAT_WRAP" },
    { at: F.CARD_AT, beat: "DEFEAT_CARD" },
  ],
} as const satisfies Record<string, ReadonlyArray<EncounterTimelineStep>>;

export type EncounterTimelineId = keyof typeof ENCOUNTER_TIMELINES;
