import type { DamageSource } from "../../../contracts/GameplayTypes";

export interface HealthComponent {
  current: number;
  max: number;
}

export interface HitboxComponent {
  ownerId: number;
  isActive: boolean;
  radius: number;
  damage: number;
  targetLayer: "PLAYER" | "WEAVER" | "BOTH";
  knockbackX?: number;
  knockbackY?: number;
  lastHitTime?: number;
  hitCooldown?: number;
  /** What this hitbox deals (07 §4.6). Optional until WP1 tags every hitbox. */
  source?: DamageSource;
}

export interface HurtboxComponent {
  ownerId: number;
  isActive: boolean;
  radius: number;
  layer: "PLAYER" | "WEAVER";
  /** What hits on this hurtbox are attributed to (07 §4.6). Optional until WP1 tags it. */
  source?: DamageSource;
}

export interface InvulnerabilityComponent {
  timeRemaining: number;
}

/** @deprecated INT: remove (the global HitStopDirector replaces per-entity hit-stop). */
export interface HitStopComponent {
  timeRemaining: number;
}
