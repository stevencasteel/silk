export interface CollisionStateComponent {
  isGrounded: boolean;
  isWallClinging: boolean;
  wallNormalX: number;
  wallNormalY: number;
  lastHitType: "NONE" | "WALL" | "GROUND" | "PROJECTILE";
  hitPointX: number;
  hitPointY: number;
}

export interface CollisionResponseComponent {
  layer: "PLAYER" | "WEAVER" | "PROJECTILE" | "HAZARD";
  onHit?: (
    damage: number,
    source: string,
    directionX: number,
    directionY: number,
    context: unknown
  ) => void;
  onOverlap?: (otherId: number, context: unknown) => void;
}

export interface BoundaryConstraintComponent {
  isActive: boolean;
  limitX: number;
  layer: "PLAYER" | "PROJECTILE";
  onBoundaryHit?: (id: number, side: "LEFT" | "RIGHT", currentX: number) => void;
}

export interface TetherComponent {
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  maxLength: number;
  currentLength: number;
  isAttached: boolean;
  tension: number;
  desiredLength: number;
  reelVelocity: number;
  /**
   * Lets another owner reel the rope without owning the tether (07 §4.6):
   * the Weaver's GATHER reel and the defeat "Wrapped" sequence (WP2) write it,
   * WP1's TetherReeling honours it.
   */
  externalReel: TetherExternalReel;
}

export interface TetherExternalReel {
  active: boolean;
  /** u/s, positive = shorten the rope. */
  speed: number;
  /** Minimum rope length while reeling. */
  min: number;
  owner: "GATHER" | "DEFEAT" | null;
}

export function createTetherExternalReel(): TetherExternalReel {
  return { active: false, speed: 0, min: 0, owner: null };
}

export interface TetherStrainComponent {
  strain: number;
  strainTimer: number;
  isOverloaded: boolean;
  damageCount?: number;
  lastDamageTime?: number;
}
