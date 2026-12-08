/** Dev-only registration of `?pacingdebug` (called from installPacing behind import.meta.env.DEV). */
import { DebugOverlayRegistry } from "../DebugOverlayRegistry";
import { PacingDebugOverlay } from "./PacingDebugOverlay";
import { setPacingDebugSources, type PacingDebugSources } from "./pacingDebugSources";

export function registerPacingDebug(s: PacingDebugSources): void {
  setPacingDebugSources(s);
  DebugOverlayRegistry.register("pacingdebug", PacingDebugOverlay);
}
