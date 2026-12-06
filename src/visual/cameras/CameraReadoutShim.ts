import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";

/**
 * WP0 shim (07 §4.3): writes `runtime.cameraReadout` from today's active
 * camera after CameraSystem has placed it. Owned by WP4, which deletes this
 * system (and its slot registration in installFeel) once CameraSystem writes
 * the readout itself. Zero allocation.
 */
export class CameraReadoutShim implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;

  constructor(private readonly context: SystemContext) {}

  public update(): void {
    this.write();
  }

  public render(): void {
    this.write();
  }

  private write(): void {
    const scene = this.context.visualQuery.getScene();
    const cam = scene?.activeCamera;
    if (!scene || !cam) return;
    const out = this.context.runtime.cameraReadout;
    const p = cam.position;
    out.x = p.x;
    out.y = p.y;
    out.z = p.z;
    out.fovRad = cam.fov;
    const dist = Math.abs(p.z);
    out.visibleHalfHeight = dist * Math.tan(cam.fov * 0.5);
    out.visibleHalfWidth = out.visibleHalfHeight * scene.getEngine().getAspectRatio(cam);
  }
}
