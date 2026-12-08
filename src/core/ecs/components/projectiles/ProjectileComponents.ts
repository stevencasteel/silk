/** Weaver projectile component. Owner: WP2 (07 §4.6). */
import type { ShotVariant } from "../../../../contracts/GameplayTypes";

export interface ProjectileComponent {
  isActive: boolean;
  isStuck: boolean;
  isStuckOnWall: boolean;
  lifeTime: number;
  fallbackX: number;
  fallbackY: number;
  isTrappingPlayer?: boolean;
  /** Growing at the spinneret during the telegraph; harmless. */
  isCharging?: boolean;
  stickyEntityId?: number;
  stickyOffsetX?: number;
  stickyOffsetY?: number;
  isStuckToBug?: boolean;
  /** 02 §3.5: THORNWEB damages (1 HP), GAUZE traps (0 HP). Set by the attack, never by a shot counter. */
  variant: ShotVariant;
  /** Weaver attack that fired it (ledger resolution); -1 when none. */
  attackId: number;
  /** A WEB_RAIN drop (falls straight down). */
  isRain: boolean;
  /** > 0 while dissolving into strands (harmless); released at 0. */
  dissolveTimer: number;
  /** Charge progress 0..1 written by the attack state while `isCharging`. */
  charge01: number;
  /** The charge ball shows its variant once the telegraph reveals (50%). */
  revealed: boolean;
  /** Seconds since it stuck to a wall or bug (thorn core fade). */
  stuckTime: number;
}
