import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import {
  TransformComponent,
  KinematicVelocityComponent,
  KinematicTargetComponent
} from "../../core/ecs/Components";
import { SetKinematicVelocityCommand } from "../commands/PhysicsCommands";
import { SystemContext } from "../../core/engine/SystemContext";

/**
 * Commits each tick's resolved kinematic targets to the player's and the
 * Weaver's transforms, and applies queued velocity commands.
 *
 * This replaces HavokPhysicsSystem. Every Havok body in the game was
 * ANIMATED (driven by these same transforms) and nothing read a physics
 * result back, so the engine cost a 2 MB wasm download and a physics step
 * per tick without affecting play. Collision is the game's own systems.
 */
export class KinematicCommitSystem implements ISystem {
  readonly phase = SystemPhase.PhysicsStep;

  constructor(private context: SystemContext) {}

  public init(): void {
    this.context.commands.register<SetKinematicVelocityCommand>("SET_KINEMATIC_VELOCITY", (cmd) => {
      const vel = this.context.stores.get<KinematicVelocityComponent>("velocity").get(cmd.entityId);
      if (vel) {
        vel.x = cmd.x;
        vel.y = cmd.y;
        vel.z = cmd.z;
      }
    });
  }

  public update(): void {
    this.context.commands.flush();
    const transforms = this.context.stores.get<TransformComponent>("transform");
    const targets = this.context.stores.get<KinematicTargetComponent>("target");
    for (const id of [this.context.refs.player, this.context.refs.weaver]) {
      const target = targets.get(id);
      const trans = transforms.get(id);
      if (trans && target && target.active) {
        trans.x = target.x;
        trans.y = target.y;
        trans.z = target.z;
      }
    }
  }
}
