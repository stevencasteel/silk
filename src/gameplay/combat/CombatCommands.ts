import { ICommand } from "../../core/commands/CommandBus";
import { EntityId } from "../../core/ecs/Entity";
import type { DamageSourceLike } from "../../contracts/GameplayTypes";

/**
 * The only way to change an entity's HP (HealthSystem handles it, applies
 * i-frames, the phase clamp and publishes the damage events). Owner: WP1.
 */
export interface DamageRequestCommand extends ICommand {
  readonly type: "DAMAGE_REQUEST";
  readonly targetId: EntityId;
  readonly amount: number;
  readonly source: DamageSourceLike;
  readonly knockbackX?: number;
  readonly knockbackY?: number;
  /** Weaver hit zone (01 §7.1). */
  readonly zone?: "SPINNERET" | "BODY" | null;
  /** World position of the hit and the direction it came from (feedback, 05 §2.3). */
  readonly x?: number;
  readonly y?: number;
  readonly dirX?: number;
  readonly dirY?: number;
}
