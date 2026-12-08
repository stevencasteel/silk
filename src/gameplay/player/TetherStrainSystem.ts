import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { TetherComponent } from "../../core/ecs/Components";
import type { AttackStateSystem } from "./attack/AttackStateSystem";

/**
 * End-of-physics attack sync (slot TETHER_STRAIN, after collision and the
 * vertical boundary). Overload is no longer a hidden strike counter: the old
 * overload path here killed the player on the 3rd overload regardless of HP,
 * bypassed HealthSystem and i-frames, and its counter never decayed. It is
 * gone. Overhold is now the visible STRAINED → FRAY countdown in
 * AttackStateSystem (−1 HP through HealthSystem, i-frames respected).
 *
 * What remains:
 *   - the full `runtime.attackReadout` write with the final cocoon position
 *     and the predicted impact (the single writer is the attack controller);
 *   - `TetherComponent.tension`, kept as a mirror of `attackReadout.tension01`
 *     for listeners that have not migrated to the readout yet
 *     (@deprecated, DEAD KEYS: INT removes the field).
 * Owner: WP1.
 */
export class TetherStrainSystem implements ISystem {
  readonly phase = SystemPhase.Collision;

  constructor(
    private readonly context: SystemContext,
    private readonly controller: AttackStateSystem
  ) {}

  public update(): void {
    this.controller.writeReadout();
    const tether = this.context.stores.get<TetherComponent>("tether").get(this.context.refs.player);
    if (tether) tether.tension = this.context.runtime.attackReadout.tension01;
  }
}
