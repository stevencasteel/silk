/** IDLE: results screen / quit — the Weaver holds still and does nothing. */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";

export class WeaverIdleState implements IWeaverState {
  public readonly type: WeaverStateType = "IDLE";
  public readonly legacyName = "IDLE";
  public readonly interruptible = false;

  public enter(kit: WeaverKit): void {
    kit.stop();
  }

  public exit(): void {}

  public update(kit: WeaverKit): WeaverStateType | null {
    kit.stop();
    return null;
  }
}
