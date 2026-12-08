import type { WeaverKit } from "./WeaverKit";

/**
 * Weaver brain states (03 §5, §6). One instance each, registered by
 * installWeaver; the brain owns transitions and reactions, the states own
 * their timelines.
 */
export type WeaverStateType =
  | "INTRO"
  | "PATROL"
  | "AIMED_SHOT"
  | "FAN_SHOT"
  | "DROP_LINE"
  | "LUNGE"
  | "SHOCKWAVE"
  | "WEB_RAIN"
  | "GATHER"
  | "EXPOSED"
  | "STAGGER"
  | "FLINCH"
  | "PHASE_SHIFT"
  | "DYING"
  | "WRAP"
  | "IDLE";

export interface IWeaverState {
  readonly type: WeaverStateType;
  /**
   * Name written to `WeaverAIComponent.state` for systems other WPs own that
   * still compare legacy strings (camera, parallax, legs, combat glance).
   * @deprecated INT: remove with WeaverAIComponent.state.
   */
  readonly legacyName: string;
  /** A CRIT during this state's wind-up cancels it ("INTERRUPT", 03 §4.1). */
  readonly interruptible: boolean;
  enter(kit: WeaverKit): void;
  exit(kit: WeaverKit): void;
  /** Returns the next state, or null to stay. `dt` is sim seconds. */
  update(kit: WeaverKit, dt: number): WeaverStateType | null;
  /**
   * Abort the state's attack (interrupt, parry, purge, death): resolve its
   * telegraphs and attack with `outcome`, cancel charges and reels.
   */
  cancel?(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void;
}
