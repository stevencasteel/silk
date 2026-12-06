/**
 * Dev-only handles the composition root exposes to debug overlays and the
 * console (`window.__silk`). Never read from gameplay code.
 */
import type { RuntimeState } from "../../core/engine/RuntimeState";
import type { HitStopDirector } from "../../core/engine/HitStopDirector";
import type { ServiceRegistry } from "../../core/engine/ServiceRegistry";
import type { IEventBroker } from "../../contracts/ICore";
import type { FlashGrant, FlashKind } from "../../contracts/IServices";

export interface SilkDevHandles {
  runtime: RuntimeState;
  hitStop: HitStopDirector;
  services: ServiceRegistry;
  broker: IEventBroker;
  /** 07 §4.12: `__silk.flash()` six times in 1 s yields ≤ 2 GRANTED. */
  flash: (kind?: FlashKind, areaFrac?: number, intensity?: number) => FlashGrant;
  /** Manual freeze (same as F4). */
  freeze: (seconds?: number) => void;
  systems: () => ReadonlyArray<{ name: string; phase: string; domain: string; order: number }>;
}

declare global {
  interface Window {
    __silk?: SilkDevHandles;
  }
}

let handles: SilkDevHandles | null = null;

export function setDevHandles(h: SilkDevHandles | null): void {
  handles = h;
  if (typeof window !== "undefined") {
    if (h) window.__silk = h;
    else delete window.__silk;
  }
}

export function getDevHandles(): SilkDevHandles | null {
  return handles;
}
