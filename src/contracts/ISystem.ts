import { SystemPhase, InitPhase } from "./SystemPhase";
import type { TimeDomain } from "../core/engine/SimClock";

export type { TimeDomain };

export interface ISystem {
  readonly phase: SystemPhase;
  readonly initPhase?: InitPhase;
  /**
   * Which dt `update()` receives (05 §4.2 / §4.3, 07 §4.1):
   * - 'sim'  : `clock.simDt` (0 during a hit-stop, scaled by slow-mo)
   * - 'real' : `clock.realDt` (camera, feedback, HUD, audio, render)
   * PreStep..Gameplay default to 'sim'. RenderSync/PostRender systems must
   * declare it (here or through their SystemSlots entry).
   */
  readonly timeDomain?: TimeDomain;
}

export interface IInitializable {
  init(): Promise<void> | void;
}

export interface IUpdateable {
  /** `dt` is the system's time-domain dt (see ISystem.timeDomain). */
  update(dt: number): void;
}

export interface IRenderable {
  render(alpha: number): void;
}

export interface IWarmable {
  /** Called once after all systems are initialized, before the loop starts. */
  warmUp(): Promise<void> | void;
}

export interface IDisposable {
  dispose(): void;
}

function hasMethod(system: unknown, methodName: string): boolean {
  if (system === null || typeof system !== "object") return false;
  const candidate = system as Record<string, unknown>;
  return typeof candidate[methodName] === "function";
}

function createTypeGuard<T>(methodName: string): (system: unknown) => system is T {
  return (system: unknown): system is T => hasMethod(system, methodName);
}

export const isInitializable = createTypeGuard<IInitializable>("init");
export const isUpdateable = createTypeGuard<IUpdateable>("update");
export const isRenderable = createTypeGuard<IRenderable>("render");
export const isDisposable = createTypeGuard<IDisposable>("dispose");
export const isWarmable = createTypeGuard<IWarmable>("warmUp");
