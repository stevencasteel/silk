/**
 * Debug overlay registry (07 §4.11, T11). Frozen (WP0).
 *
 *   DebugOverlayRegistry.register("pacingdebug", PacingDebugOverlay);
 *
 * An overlay is active when its flag is in the URL as `?flag`, `?flag=1`, or
 * listed in `?debug=a,b`. WP8's UiRoot renders the active ones in a top-layer
 * portal; until then WP0's `DebugOverlayHost` (mounted from App.tsx) does.
 * Overlays live under `src/debug/<domain>/` and never import `src/ui/**`.
 */
import type { ComponentType } from "react";

export interface DebugOverlayEntry {
  flag: string;
  component: ComponentType;
}

type Listener = () => void;

const entries: DebugOverlayEntry[] = [];
const listeners = new Set<Listener>();
let snapshot: ReadonlyArray<DebugOverlayEntry> = [];

function readFlags(): Set<string> {
  const flags = new Set<string>();
  if (typeof window === "undefined") return flags;
  const params = new URLSearchParams(window.location.search);
  params.forEach((value, key) => {
    if (key === "debug") {
      for (const f of value.split(",")) if (f) flags.add(f.trim().toLowerCase());
    } else if (value === "" || value === "1" || value === "true") {
      flags.add(key.toLowerCase());
    }
  });
  return flags;
}

function recompute(): void {
  const flags = readFlags();
  snapshot = entries.filter((e) => flags.has(e.flag.toLowerCase()));
  listeners.forEach((l) => l());
}

export const DebugOverlayRegistry = {
  /** Register an overlay under a URL flag. Re-registering a flag replaces it. */
  register(flag: string, component: ComponentType): void {
    const i = entries.findIndex((e) => e.flag === flag);
    if (i >= 0) entries[i] = { flag, component };
    else entries.push({ flag, component });
    recompute();
  },

  /** Overlays whose flag is present in the URL (stable reference between changes). */
  active(): ReadonlyArray<DebugOverlayEntry> {
    return snapshot;
  },

  /** Every registered overlay. */
  all(): ReadonlyArray<DebugOverlayEntry> {
    return entries;
  },

  /** True when `flag` is present in the URL (for non-React debug hooks). */
  isFlagOn(flag: string): boolean {
    return readFlags().has(flag.toLowerCase());
  },

  /** useSyncExternalStore-compatible subscription. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  /** Re-read the URL (call after history.pushState). */
  refresh(): void {
    recompute();
  }
};

if (typeof window !== "undefined") {
  window.addEventListener("popstate", recompute);
}
