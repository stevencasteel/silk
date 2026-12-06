import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { DebugOverlayRegistry } from "./DebugOverlayRegistry";

/**
 * Temporary host for registered debug overlays (07 §4.11). WP0 mounts it from
 * App.tsx so WPs can test overlays before WP8's UiRoot lands; WP8 replaces it.
 * Renders nothing unless a registered flag is in the URL.
 */
export function DebugOverlayHost() {
  const active = useSyncExternalStore(
    DebugOverlayRegistry.subscribe,
    DebugOverlayRegistry.active,
    DebugOverlayRegistry.active
  );
  if (active.length === 0 || typeof document === "undefined") return null;
  return createPortal(
    <div
      data-silk-debug-overlays=""
      style={{ position: "fixed", inset: 0, pointerEvents: "none", zIndex: 2147483000 }}
    >
      {active.map(({ flag, component: Overlay }) => (
        <div key={flag} style={{ pointerEvents: "auto" }}>
          <Overlay />
        </div>
      ))}
    </div>,
    document.body
  );
}
