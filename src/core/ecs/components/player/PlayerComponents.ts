/** Player input and traversal components. Owner: WP1 (07 §4.6). */

export interface InputIntentComponent {
  x: number;
  y: number;
}

export type TraversalState = "AIRBORNE" | "WALL_STICKING" | "LAUNCHING";

export interface TraversalStateComponent {
  state: TraversalState;
  wallNormalX: number;
  wallNormalY: number;
  wallDir: number;
  launchTimer: number;
  /** @deprecated INT: remove (01 §2.3; power comes from AttackStateComponent). */
  launchPower: number;
  /** @deprecated INT: remove. */
  flingStage?: number;
  stickyEntityId?: number;
  stickyWallX?: number;
  stickyWallYOffset?: number;
  isWebTrapped?: boolean;
  escapeProgress?: number;
  escapeRequired?: number;
  recoilTimer?: number;
  lastEscapeDirection?: "UP" | "DOWN" | "LEFT" | "RIGHT" | "";
  /** @deprecated INT: remove. */
  hasFlingBonus?: boolean;
  safeLaunchTimer?: number;
  lastStickyEntityId?: number;
  webMass?: number;
  recoilVelocityY?: number;
  /** @deprecated INT: remove. */
  chargeTimer?: number;
  webFlashTimer?: number;
}
