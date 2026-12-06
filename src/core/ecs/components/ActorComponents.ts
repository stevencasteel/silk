/**
 * Re-export barrel (WP0, frozen; 07 §4.6). The actor components live in
 * per-domain files, each owned by one WP:
 *   player/PlayerComponents.ts          WP1 (Input, Traversal)
 *   player/AttackStateComponent.ts      WP1 (attack state machine, 01 §2.3)
 *   weaver/WeaverComponents.ts          WP2 (WeaverAI, WeaverTraversal, WeaverSweep)
 *   hazards/HazardComponents.ts         WP3 (WallBug, StickySurface, HealthBug, SpikeBug)
 *   projectiles/ProjectileComponents.ts WP2 (Projectile)
 */
export type ActorTagType = "player" | "weaver" | "healthBug";

export interface TagComponent {
  type: ActorTagType;
}

export * from "./player/PlayerComponents";
export * from "./player/AttackStateComponent";
export * from "./weaver/WeaverComponents";
export * from "./hazards/HazardComponents";
export * from "./projectiles/ProjectileComponents";
