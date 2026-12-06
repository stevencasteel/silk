import type { ISystem } from "../../contracts/ISystem";
import { InitPhase, SystemPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../events/GameEvents";
import type { ProfileSnapshot, Settings } from "../config/settings";
import { setSignalAssist } from "./Palette";
import type { SystemContext } from "./SystemContext";

const RM_QUERY = "(prefers-reduced-motion: reduce)";

type SettingsLike = Readonly<Omit<Settings, "reducedMotionEffective">> & { readonly reducedMotionEffective?: boolean };

/**
 * Applies SETTINGS_CHANGED / PROFILE_CHANGED to `runtime.settings` /
 * `runtime.profile` (07 §4.9, TD15). Recomputes `reducedMotionEffective`
 * (setting ON, or SYSTEM and the OS media query) whenever either changes, and
 * keeps the palette's Signal Assist swap in step.
 *
 * Persistence is WP8's: its stores publish the events at boot and on change.
 * Snapshots are frozen and replaced on change (never mutated), so React and
 * systems can compare by reference. Event-driven only: no per-frame work.
 */
export class SettingsSync implements ISystem {
  readonly phase = SystemPhase.Input;
  readonly initPhase = InitPhase.Bootstrap;
  readonly timeDomain = "real" as const;

  private media: MediaQueryList | null = null;
  private systemReducedMotion = false;
  private readonly unsubscribes: Array<() => void> = [];

  constructor(private readonly context: SystemContext) {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      this.media = window.matchMedia(RM_QUERY);
      this.systemReducedMotion = this.media.matches;
    }
    // Apply the defaults immediately so every system's init() sees a derived value.
    this.apply(this.context.runtime.settings);
  }

  public init(): void {
    const broker = this.context.broker;
    this.unsubscribes.push(
      broker.subscribe(GameEvent.SETTINGS_CHANGED, ({ settings }) => this.apply(settings)),
      broker.subscribe(GameEvent.PROFILE_CHANGED, ({ profile }) => this.applyProfile(profile))
    );
    this.media?.addEventListener("change", this.onMediaChange);
  }

  private onMediaChange = (e: MediaQueryListEvent): void => {
    this.systemReducedMotion = e.matches;
    this.apply(this.context.runtime.settings);
  };

  private apply(next: SettingsLike): void {
    const reducedMotionEffective =
      next.reducedMotion === "ON" || (next.reducedMotion === "SYSTEM" && this.systemReducedMotion);
    const snapshot: Settings = Object.freeze({
      ...next,
      volume: Object.freeze({ ...next.volume }),
      reducedMotionEffective
    });
    this.context.runtime.settings = snapshot;
    setSignalAssist(snapshot.signalAssist);
  }

  private applyProfile(profile: Readonly<ProfileSnapshot>): void {
    this.context.runtime.profile = Object.freeze({
      ...profile,
      seenCoach: Object.freeze({ ...profile.seenCoach }),
      retiredCallouts: Object.freeze({ ...profile.retiredCallouts })
    });
  }

  public dispose(): void {
    for (const u of this.unsubscribes) u();
    this.unsubscribes.length = 0;
    this.media?.removeEventListener("change", this.onMediaChange);
  }
}
