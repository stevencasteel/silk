import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { TransformComponent, KinematicVelocityComponent } from "../../core/ecs/Components";

/**
 * Integrates velocity for every free body except the player and the Weaver
 * (their kinematic targets are committed by KinematicCommitSystem). Hit-stop
 * is global now (01 §7.3): a freeze gives every sim system dt = 0, so the
 * per-entity HitStopComponent is no longer read here. Owner: WP1.
 */
export class KinematicIntegrationSystem implements ISystem {
  readonly phase = SystemPhase.Kinematics;

  constructor(private readonly context: SystemContext) {}

  public update(dt: number): void {
    const transforms = this.context.stores.get<TransformComponent>("transform");
    const velocities = this.context.stores.get<KinematicVelocityComponent>("velocity");
    const pid = this.context.refs.player;
    const wid = this.context.refs.weaver;
    for (const [id, trans] of transforms.entries()) {
      trans.z = 0.0;
      trans.prevZ = 0.0;
      const vel = velocities.get(id);
      if (!vel) continue;
      vel.z = 0.0;
      if (id === pid || id === wid) continue;
      trans.x += vel.x * dt;
      trans.y += vel.y * dt;
    }
  }
}
