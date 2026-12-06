/** Weaver AI, traversal and sweep components. Owner: WP2 (07 §4.6). */

export interface WeaverAIComponent {
  state: string;
  timeInState: number;
  hue: string;
  damageShearIntensity: number;
  damageShearTime: number;
  desiredVelocityX: number;
  desiredVelocityY: number;
  shootRequested: boolean;
  shootOriginX?: number;
  shootOriginY?: number;
  shootTargetX?: number;
  shootTargetY?: number;
  shootIsRelease?: boolean;
  shakeRequested: boolean;
  shakeAmplitude?: number;
  shakeDuration?: number;
  isThrusting?: boolean;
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
