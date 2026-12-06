/**
 * Encounter structure: verbatim from 03_boss_and_pacing.md §12, minus
 * `DEATH.CONVULSE_SCALE` / `DEATH.CONVULSE_REAL` (TD4: the kill slow-mo comes
 * from TIME.SLOWMO.KILL). `ENCOUNTER_MUSIC` is not created (TD6). Owner: WP3.
 */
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
