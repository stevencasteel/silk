/**
 * Shared gameplay vocabulary (WP0, frozen). Pure types and enums: no Babylon,
 * no React, safe to import from UI, config and systems alike.
 *
 * Sources: 01 §2.3 / §9.2, 02 §16, 03 §4.3 / §6 / §13.1, 04 §5.3 / §7 / §11.1,
 * resolved by 07_implementation_plan.md §4.4 (TD1–TD18).
 */

// ---------------------------------------------------------------------------
// Damage
// ---------------------------------------------------------------------------

/** Canonical damage sources (07 §4.4). Publishers migrate to these. */
export type DamageSource =
  | "PLAYER_STRIKE"
  | "PLAYER_WHIP"
  | "HAZARD"
  | "DEBUG"
  | "THORNWEB"
  | "SPIKE"
  | "LUNGE"
  | "SHOCKWAVE"
  | "DROP_LINE"
  | "GATHER"
  | "TETHER_FRAY"
  /** @deprecated INT: remove (old fling damage). */
  | "PLAYER_FLING"
  /** @deprecated INT: remove (replaced by TETHER_FRAY). */
  | "TETHER_SNAP";

/**
 * What event payloads accept until every publisher is migrated: the canonical
 * union plus legacy free-form strings ("PROJECTILE", "BUG_SPIKES", ...).
 * `string & {}` keeps editor completion for the canonical names.
 * @deprecated INT: tighten every payload to `DamageSource`.
 */
export type DamageSourceLike = DamageSource | (string & {});

// ---------------------------------------------------------------------------
// Signals, shots
// ---------------------------------------------------------------------------

/** Semantic role of a mesh or effect (02 §16). Drives Signal Assist outlines. */
export enum SignalRole {
  DANGER,
  CAUTION,
  HEAL,
  BROOD,
  POWER,
  EXPOSED,
  PLAYER,
  NEUTRAL
}

/** Weaver shot looks (02 §3.5): THORNWEB damages, GAUZE traps. */
export type ShotVariant = "THORNWEB" | "GAUZE";

// ---------------------------------------------------------------------------
// Callouts and coach cards
// ---------------------------------------------------------------------------

/** 01 §9.2 + 03 §4.3 + 04 (FIRST_HIT, BROKE_FREE) + ANCHORED, LAST_THREAD. */
export type CalloutId =
  // 01 §9.2
  | "READY"
  | "LET_GO"
  | "TOO_EARLY"
  | "MISSED"
  | "GLANCE"
  | "HELD_TOO_LONG"
  | "HIT_BODY"
  | "HIT_CRIT"
  | "PERFECT"
  | "CHAIN"
  | "SHREDDED"
  | "AIM_TIP"
  | "HOP_TIP"
  // 03 §4.3
  | "EXPOSED_TIP"
  | "INTERRUPT"
  | "PARRY"
  | "BRACED"
  | "GATHER_TIP"
  | "PHASE_BREAK"
  | "SEVER"
  // 04
  | "FIRST_HIT"
  | "BROKE_FREE"
  // TD
  | "ANCHORED"
  | "LAST_THREAD";

/** 04 §7.3 / §7.4 plus the First Thread steps (TD18). */
export type CoachId =
  | "FT_GRIP"
  | "FT_DRAW"
  | "FT_LOOSE"
  | "FT_STRAIN"
  | "CLIMB_TIP"
  | "RETICLE_TIP"
  | "AIM_TIP"
  | "HOP_TIP"
  | "STRUGGLE_TIP"
  | "THREAT_TIP"
  | "SHRED_TIP"
  | "REEL_TIP"
  | "CHAIN_TIP"
  | "HEAL_TIP"
  | "BRACE_TIP"
  | "LUNGE_TIP";

// ---------------------------------------------------------------------------
// Encounter timeline fan-out (03 §6 rows; WP3 EncounterFlow publishes)
// ---------------------------------------------------------------------------

export type EncounterBeatId =
  | "INTRO_START"
  | "INTRO_LAMPS_ON"
  | "INTRO_COCOON"
  | "INTRO_CAM_RISE"
  | "INTRO_PLUCK"
  | "INTRO_EYES_OPEN"
  | "INTRO_DESCEND"
  | "INTRO_SCREECH"
  | "INTRO_NAME_CARD"
  | "INTRO_RETURN"
  | "CONTROL"
  | "PHASE_BREAK"
  | "PURGE"
  | "EYES_BLINK"
  | "CLIMB"
  | "SLAM"
  | "LAMPS_DIE"
  | "CRACKS_OPEN"
  | "PHASE_CARD"
  | "DEMO_LUNGE"
  | "DEMO_GATHER"
  | "ASCEND"
  | "GIFT"
  | "LIGHTS_OUT"
  | "DARKNESS"
  | "EYES_RELIGHT"
  | "INVULN_END"
  | "RELAX_END"
  | "CRESCENDO"
  | "KILL"
  | "CONVULSE"
  | "LEGS_FAIL"
  | "FALL"
  | "SEVER_PROMPT"
  | "SEVERED"
  | "IMPACT_BELOW"
  | "LAMPS_RETURN"
  | "VICTORY_BURST"
  | "VICTORY_TITLE"
  | "RESULTS"
  | "DEFEAT_HIT"
  | "DEFEAT_SLOWMO"
  | "DEFEAT_GATHER"
  | "DEFEAT_WRAP"
  | "DEFEAT_CARD";

// ---------------------------------------------------------------------------
// Boot (04 §5.3)
// ---------------------------------------------------------------------------

export type BootStage = "CODE" | "FONTS" | "TEXTURES" | "AUDIO" | "WORLD" | "SHADERS" | "READY";

export type BootFailureCode = "WEBGL_UNAVAILABLE" | "CONTEXT_LOST" | "ASSET_FAILED" | "UNKNOWN";

// ---------------------------------------------------------------------------
// Run summary (04 §11.1; WP8 RunStatsSystem publishes RUN_SUMMARY)
// ---------------------------------------------------------------------------

export type TopFailure = "NONE" | "FRAYS" | "MISSES" | "DROPS" | "WEBBED";

export interface RunStats {
  victory: boolean;
  difficulty: "STORY" | "NORMAL" | "HARD";
  /** Sim seconds from run start (excludes pause). */
  timeS: number;
  strikesLanded: number;
  strikesLoosed: number;
  crits: number;
  perfects: number;
  /** Max CHAIN_CHANGED.chain (display adds +1, "CHAIN ×N"). */
  bestChain: number;
  damageDealt: number;
  hitsTaken: number;
  frays: number;
  websShredded: number;
  misses: number;
  drops: number;
  webbed: number;
  /** Last phase reached (defeat screen mini boss bar). */
  phaseReached: 1 | 2 | 3;
  bossHpFrac: number;
  topFailure: TopFailure;
}
