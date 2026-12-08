/**
 * Hazard and pickup components (wall bugs = pillar grubs, sticky surfaces,
 * health bugs = lantern mites, spike bugs = climbers). Owner: WP3 (07 §4.6).
 *
 * Fields other WPs read today (kept): `spikedSide`, `spikesDisarmed`,
 * `variant`, `isWebTrapped`, `state` (ProjectileSystem writes
 * `SpikeBugComponent.state = "STUCK_SCROLLING"` when a shot pins a climber).
 * The WP3 additions are all optional-free and written by the bug systems only.
 */

export interface WallBugComponent {
  /** CRAWLING_DOWN = descending; RETRACTING = purged, pulled up and out (harmless). */
  state: "CRAWLING_DOWN" | "RETRACTING" | "INACTIVE";
  x: number;
  y: number;
  width: number;
  height: number;
  /** Screen-relative descent speed (u/s), PACING.HAZARD.GRUB_SPEED[phase]. */
  speed: number;
  gaitPhase: number;
  spikedSide?: "LEFT" | "RIGHT" | "NONE";
  spikesDisarmed?: boolean;
  /** Sim time of entry (for the governor's pre-seen rule and the ledger). */
  spawnTime: number;
  /** Seconds since the spiked side was disarmed (-1 while armed). */
  disarmT: number;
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

/**
 * Lantern variant. "NORMAL" = plain; "SPIKED_*" = caged, naming the cardinal
 * the barb hemisphere currently faces (kept in step with `cageAngle` so the
 * legacy contact code in PlayerStateUtils stays roughly right; WP3's own
 * contact test uses the exact angle).
 */
export type HealthBugVariant = "NORMAL" | "SPIKED_TOP" | "SPIKED_RIGHT" | "SPIKED_BOTTOM" | "SPIKED_LEFT";

export type LanternKind = "NORMAL" | "MERCY" | "GIFT";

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
  /** 03 §8: which economy rule spawned it. */
  kind: LanternKind;
  caged: boolean;
  /** Barb hemisphere direction (rad, 0 = up), rotating at HEAL_ECONOMY.CAGE_REV_S. */
  cageAngle: number;
  /** HP restored if a strike pops it (decided at spawn; 2 for a Story gift). */
  healBonus: number;
}

export interface SpikeBugComponent {
  /** WALKING_UP = climbing; STUCK_SCROLLING = pinned by a shot; DROPPING = purged, falling away (harmless). */
  state: "WALKING_UP" | "STUCK_SCROLLING" | "DROPPING";
  x: number;
  y: number;
  width: number;
  height: number;
  /** Screen-relative climb speed (u/s), PACING.HAZARD.CLIMBER_SPEED[phase]. */
  speed: number;
  gaitPhase: number;
  spikedSide: "LEFT" | "RIGHT";
  spikesDisarmed?: boolean;
  /** -1 left wall, 1 right wall. */
  wall: -1 | 1;
  spawnTime: number;
  /** 03 §7.4 breather: reverse at CLIMBER_RETREAT.MULT for this many seconds. */
  retreatTimer: number;
  /** Seconds since disarm (-1 while armed); drives the 02 §7.7 presentation. */
  disarmT: number;
}
