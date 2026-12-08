/**
 * FLINCH (03 §5.8, P1 body hit; or when a counter-lunge is unavailable):
 * a 0.25 s squash with the sweep paused, then the sweep resumes from here.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS } from "../../../core/config/weaverAttacks";
import { WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverFlinchState implements IWeaverState {
  public readonly type: WeaverStateType = "FLINCH";
  public readonly legacyName = "PATROLLING";
  public readonly interruptible = false;
  private t = 0;

  public enter(kit: WeaverKit): void {
    this.t = 0;
    kit.stop();
    kit.setVuln("FLINCH", WEAVER_ATTACKS.FLINCH);
    kit.setVisual(WeaverVisualState.IDLE, null);
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    this.t += dt;
    kit.setVulnRemaining(WEAVER_ATTACKS.FLINCH - this.t);
    kit.stop();
    const k = Math.max(0, 1 - this.t / WEAVER_ATTACKS.FLINCH);
    kit.pose(1 + 0.16 * k, 1 - 0.2 * k, 1 + 0.16 * k, 0, 0, 0.05, 3, 0.5 * k);
    return this.t >= WEAVER_ATTACKS.FLINCH ? "PATROL" : null;
  }
}
