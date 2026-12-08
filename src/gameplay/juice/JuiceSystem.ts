import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { ParticleRequestComponent } from "../../core/ecs/Components";
import type { IParticleEmitContext } from "./ParticleStrategies";
import * as BABYLON from "@babylonjs/core";

/**
 * @deprecated INT: remove (with the legacy particle-request path).
 *
 * The old cube-particle system is gone (05 §7.1: SoftParticleSystem replaces
 * it). This shim drains legacy `particleRequest` entities each sim tick and
 * hands their strategy the LegacyFeedbackAdapter, which emits through the WP4
 * pools. No mesh, no draw call.
 */
export class JuiceSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private readonly origin = new BABYLON.Vector3();

  constructor(
    private readonly context: SystemContext,
    private readonly adapter: IParticleEmitContext
  ) {}

  public update(): void {
    const reqStore = this.context.stores.get<ParticleRequestComponent>("particleRequest");
    for (const [id, req] of reqStore.entries()) {
      if (req.strategy) {
        this.origin.set(req.x, req.y, req.z);
        req.strategy.emit(this.adapter, this.origin);
      }
      this.context.world.destroy(id);
    }
  }
}
