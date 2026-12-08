/** Dev-only handles the `?weaverdebug` overlay reads (set by installWeaverDebug). */
import type { SystemContext } from "../../core/engine/SystemContext";
import type { WeaverBrainSystem } from "../../gameplay/weaver/WeaverBrainSystem";

export interface WeaverDebugHandles {
  brain: WeaverBrainSystem;
  context: SystemContext;
}

let handles: WeaverDebugHandles | null = null;

export function setWeaverDebugHandles(h: WeaverDebugHandles | null): void {
  handles = h;
}

export function getWeaverDebugHandles(): WeaverDebugHandles | null {
  return handles;
}
