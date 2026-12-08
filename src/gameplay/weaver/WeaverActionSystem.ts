/**
 * Velocity easing for the Weaver (owner WP2). It no longer eases vel.x toward
 * +patrolSpeed (03 §3.2 movement fix): during PATROL the sweep owns vel.x;
 * otherwise attack states either write the velocity directly (moveAccel 0:
 * thrusts, descents, falls) or ask for easing toward desiredVelocity.
 * Shots and shakes are no longer requested through this component.
 */
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import { WeaverAIComponent, KinematicVelocityComponent } from "../../core/ecs/Components";
import { WEAVER_MOTION } from "../../core/config/weaverAttacks";

export class WeaverActionSystem implements ISystem {
  readonly phase = SystemPhase.Gameplay;

  constructor(private context: SystemContext) {}

  public update(dt: number): void {
    const id = this.context.refs.weaver;
    const ai = this.context.stores.get<WeaverAIComponent>("weaverAI").get(id);
    const vel = this.context.stores.get<KinematicVelocityComponent>("velocity").get(id);
    if (!ai || !vel) return;
    if (ai.sweepActive) {
      vel.y = 0;
      return;
    }
    const accel = ai.moveAccel ?? WEAVER_MOTION.ACCEL;
    if (accel <= 0) {
      vel.x = ai.desiredVelocityX;
      vel.y = ai.desiredVelocityY;
      return;
    }
    const k = 1.0 - Math.exp(-dt * accel);
    vel.x += (ai.desiredVelocityX - vel.x) * k;
    vel.y += (ai.desiredVelocityY - vel.y) * k;
  }
}
