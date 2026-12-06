/** Weaver projectile component. Owner: WP2 (07 §4.6). */

export interface ProjectileComponent {
  isActive: boolean;
  isStuck: boolean;
  isStuckOnWall: boolean;
  lifeTime: number;
  fallbackX: number;
  fallbackY: number;
  isTrappingPlayer?: boolean;
  isCharging?: boolean;
  stickyEntityId?: number;
  stickyOffsetX?: number;
  stickyOffsetY?: number;
  isStuckToBug?: boolean;
  isRed?: boolean;
}
