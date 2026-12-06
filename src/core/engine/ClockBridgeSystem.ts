import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "./SystemContext";

/**
 * Bridges the time spine into Babylon-native time (05 §4.3, 07 §4.1):
 * `scene.animationTimeScale = clock.simScale` every tick, so any Babylon
 * Animatable freezes and slows with the world. Real domain, slot CLOCK_BRIDGE.
 *
 * Dust `updateSpeed` (WP6 AtmosphereLayer) and the cocoon TrailMesh stop/start
 * (WP7) are done by their owners.
 */
export class ClockBridgeSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;

  constructor(private readonly context: SystemContext) {}

  public update(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    const s = this.context.runtime.clock.simScale;
    if (scene.animationTimeScale !== s) scene.animationTimeScale = s;
  }
}
