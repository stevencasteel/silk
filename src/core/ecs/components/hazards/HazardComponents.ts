/** Hazard and pickup components (wall bugs, sticky surfaces, health bugs, spike bugs). Owner: WP3 (07 §4.6). */

export interface WallBugComponent {
  state: "CRAWLING_DOWN" | "INACTIVE";
  x: number;
  y: number;
  width: number;
  height: number;
  speed: number;
  gaitPhase: number;
  spikedSide?: "LEFT" | "RIGHT" | "NONE";
  spikesDisarmed?: boolean;
}

export interface StickySurfaceComponent {
  isActive: boolean;
  width: number;
  height: number;
  speed: number;
}

export type HealthBugState =
  | "FLYING_UP"
  | "PAUSED"
  | "CONTINUING"
  | "SHOVED"
  | "PINBALL"
  | "SPINNING"
  | "RECOVERING"
  | "DEAD";
export type HealthBugVariant =
  | "NORMAL"
  | "SPIKED_TOP"
  | "SPIKED_RIGHT"
  | "SPIKED_BOTTOM"
  | "SPIKED_LEFT";

export interface HealthBugComponent {
  state: HealthBugState;
  variant: HealthBugVariant;
  timer: number;
  pauseDuration: number;
  x: number;
  y: number;
  preInfluenceX: number;
  preInfluenceY: number;
  preInfluenceState: HealthBugState;
  isWebTrapped: boolean;
  stuckToProjectileId?: number;
  isStuckOnWall: boolean;
  isStuckToBug: boolean;
  stickyEntityId?: number;
  stickyOffsetX?: number;
  stickyOffsetY?: number;
  spikesDisarmed: boolean;
  rotorAngle: number;
  pauseThresholdY: number;
}

export interface SpikeBugComponent {
  state: "WALKING_UP" | "STUCK_SCROLLING";
  x: number;
  y: number;
  width: number;
  height: number;
  speed: number;
  gaitPhase: number;
  spikedSide: "LEFT" | "RIGHT";
  spikesDisarmed?: boolean;
}
