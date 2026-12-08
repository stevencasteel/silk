/** Weaver AI, traversal and sweep components. Owner: WP2 (07 §4.6). */

export interface WeaverAIComponent {
  /**
   * Legacy state name read by systems other WPs own (camera, parallax, leg
   * joints, combat). The brain writes a legacy-compatible name here; new code
   * reads `runtime.weaverReadout` instead.
   * @deprecated INT: remove once every reader uses weaverReadout.
   */
  state: string;
  timeInState: number;
  /** @deprecated INT: remove (colour comes from WeaverVisualState + palette). Not written by WP2. */
  hue: string;
  damageShearIntensity: number;
  damageShearTime: number;
  desiredVelocityX: number;
  desiredVelocityY: number;
  /** @deprecated INT: remove (shots go through ProjectileSystem's shot API). Not written by WP2. */
  shootRequested: boolean;
  /** @deprecated INT: remove. */
  shootOriginX?: number;
  /** @deprecated INT: remove. */
  shootOriginY?: number;
  /** @deprecated INT: remove. */
  shootTargetX?: number;
  /** @deprecated INT: remove. */
  shootTargetY?: number;
  /** @deprecated INT: remove. */
  shootIsRelease?: boolean;
  /** @deprecated INT: remove (shake comes from FeedbackDirector presets). Not written by WP2. */
  shakeRequested: boolean;
  /** @deprecated INT: remove. */
  shakeAmplitude?: number;
  /** @deprecated INT: remove. */
  shakeDuration?: number;
  /** @deprecated INT: remove (thrust damage is dealt by WeaverLungeState). Not written by WP2. */
  isThrusting?: boolean;

  // ---- WP2 motion contract (optional so legacy constructors still compile) ----
  /** True while the ceiling sweep owns vel.x (PATROL). Attack states clear it (03 §3.2 movement fix). */
  sweepActive?: boolean;
  /** Sweep speed (u/s) for the current phase and passive state. */
  sweepSpeed?: number;
  /** Wall-hold time at the end of a sweep leg (03 §3.2 HOLD). */
  sweepHold?: number;
  /** Velocity easing rate toward desiredVelocity (1/s); 0 = no easing (the brain wrote vel directly). */
  moveAccel?: number;
  /** DYING: the body may leave the arena through the bottom edge. */
  allowFall?: boolean;
  /** Lowest y the body may reach this tick (visible bottom + radius); written by the brain. */
  floorY?: number;
}

export interface WeaverTraversalComponent {
  isGrounded: boolean;
  isWallClinging: boolean;
  wallNormalX: number;
}

export type SweepPhase = "SWEEP" | "HOLD" | "LAUNCH";

export interface WeaverSweepComponent {
  phase: SweepPhase;
  timer: number;
  direction: number;
}
