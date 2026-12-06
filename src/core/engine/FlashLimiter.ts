import type { FlashGrant, FlashKind, IFlashLimiter } from "../../contracts/IServices";
import { FLASH_COUNTED_RIM_MIN_AREA, FLASH_LIMITER, PHOTOSENSITIVITY } from "../config/time";
import type { RuntimeState } from "./RuntimeState";

export interface FlashLogEntry {
  t: number;
  kind: FlashKind;
  areaFrac: number;
  intensity: number;
  counted: boolean;
  granted: boolean;
  merged: boolean;
  downgradedTo: "NONE" | "NON_FLASH" | "DROPPED";
}

declare global {
  interface Window {
    /** Dev builds only: every flash request (02 §19 acceptance check 6). */
    __silkFlashLog?: FlashLogEntry[];
  }
}

const LOG_CAP = 4000;

/**
 * Photosensitivity gate shared by 3D and DOM (TD10, 05 §6, 02 §4.5).
 *
 * Counted kinds: FX_LIGHT with intensity > 12; RIM > 3.0 on an actor covering
 * ≥ 5% of the screen; VIGNETTE, EXPOSURE, IMPACT_FRAME and UI flashes always.
 * A counted request is GRANTED only if ≥ 333 ms since the last grant AND
 * fewer than 2 grants in the last 1000 ms. A request within 50 ms of the last
 * grant MERGES into it (not counted again). Otherwise FX_LIGHT / RIM / UI are
 * DOWNGRADED (caller uses its non-flash variant: fx light 8, rim 3.0, UI
 * outline) and VIGNETTE / EXPOSURE / IMPACT_FRAME are DENIED (dropped).
 * Reduce Flashing downgrades (or drops) every counted request.
 *
 * Time base: wall-clock milliseconds (`performance.now()` by default). This is
 * deliberate: photosensitivity limits are about what the eye sees per real
 * second, including while paused menus flash. Not a game-timing clock (T10).
 *
 * Internals tuned by WP4; the API (IFlashLimiter) is frozen.
 */
export class FlashLimiter implements IFlashLimiter {
  /** Last MAX_PER_SEC grant times (ring buffer). */
  private readonly grants: number[];
  private grantHead = 0;
  private lastGrant = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly runtime: RuntimeState,
    private readonly now: () => number = () => performance.now()
  ) {
    this.grants = new Array<number>(FLASH_LIMITER.MAX_PER_SEC).fill(Number.NEGATIVE_INFINITY);
    if (import.meta.env.DEV && typeof window !== "undefined") {
      window.__silkFlashLog = window.__silkFlashLog ?? [];
    }
  }

  public request(kind: FlashKind, areaFrac: number, intensity: number): FlashGrant {
    const t = this.now();
    const counted = this.isCounted(kind, areaFrac, intensity);
    let result: FlashGrant;

    if (!counted) {
      result = "GRANTED";
    } else if (this.runtime.settings.reduceFlashing) {
      result = this.refuse(kind);
    } else if (t - this.lastGrant <= FLASH_LIMITER.MERGE_MS) {
      result = "MERGED";
    } else if (t - this.lastGrant >= FLASH_LIMITER.MIN_INTERVAL_MS && this.grantsInLastSecond(t) < FLASH_LIMITER.MAX_PER_SEC) {
      this.lastGrant = t;
      this.grants[this.grantHead] = t;
      this.grantHead = (this.grantHead + 1) % this.grants.length;
      result = "GRANTED";
    } else {
      result = this.refuse(kind);
    }

    if (import.meta.env.DEV) this.log(t, kind, areaFrac, intensity, counted, result);
    return result;
  }

  /** True when this request would count against the budget (02 §4.5). */
  public isCounted(kind: FlashKind, areaFrac: number, intensity: number): boolean {
    switch (kind) {
      case "FX_LIGHT":
        return intensity > PHOTOSENSITIVITY.COUNTED_FX_INTENSITY;
      case "RIM":
        return intensity > PHOTOSENSITIVITY.COUNTED_RIM && areaFrac >= FLASH_COUNTED_RIM_MIN_AREA;
      case "VIGNETTE":
      case "EXPOSURE":
      case "IMPACT_FRAME":
      case "UI":
        return intensity > 0;
    }
  }

  private refuse(kind: FlashKind): FlashGrant {
    return kind === "VIGNETTE" || kind === "EXPOSURE" || kind === "IMPACT_FRAME" ? "DENIED" : "DOWNGRADED";
  }

  private grantsInLastSecond(t: number): number {
    let n = 0;
    for (let i = 0; i < this.grants.length; i++) {
      if (t - this.grants[i] < 1000) n++;
    }
    return n;
  }

  private log(t: number, kind: FlashKind, areaFrac: number, intensity: number, counted: boolean, r: FlashGrant): void {
    if (typeof window === "undefined") return;
    const log = (window.__silkFlashLog = window.__silkFlashLog ?? []);
    log.push({
      t,
      kind,
      areaFrac,
      intensity,
      counted,
      granted: r === "GRANTED" && counted,
      merged: r === "MERGED",
      downgradedTo: r === "DOWNGRADED" ? "NON_FLASH" : r === "DENIED" ? "DROPPED" : "NONE"
    });
    if (log.length > LOG_CAP) log.splice(0, log.length - LOG_CAP);
  }
}
