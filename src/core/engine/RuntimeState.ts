import { ARENA_CONFIG } from "./ArenaConfig";
import { createSimClock, type SimClock } from "./SimClock";
import {
  createAttackReadout,
  createCameraDirective,
  createCameraReadout,
  createEncounterReadout,
  createHudReadout,
  createWeaverReadout,
  type AttackReadout,
  type CameraDirective,
  type CameraReadout,
  type EncounterReadout,
  type HudReadout,
  type WeaverReadout
} from "../../contracts/Readouts";
import { DEFAULT_PROFILE, DEFAULT_SETTINGS, type ProfileSnapshot, type Settings } from "../config/settings";

export interface ArenaProfile {
  scrollSpeed: number;
  projectileSpeed: number;
  reloadTime: number;
  weaverSpeed: number;
}

/**
 * Mutable per-run state shared by every system (WP0, frozen).
 *
 * Readouts (07 §4.3) are preallocated once, mutated in place by a single
 * writer, and never replaced:
 *
 * | Field             | Writer                                   |
 * |-------------------|------------------------------------------|
 * | clock             | WP0 HitStopDirector                      |
 * | attackReadout     | WP1 AttackStateSystem                    |
 * | weaverReadout     | WP2 WeaverBrainSystem                    |
 * | encounterReadout  | WP3 PacingDirector / EncounterFlow       |
 * | cameraReadout     | WP4 CameraSystem (WP0 shim until then)   |
 * | cameraDirective   | WP3 (play), WP8 (mode TITLE)             |
 * | targetScrollSpeed | WP3                                      |
 * | hudReadout        | WP8 HudBridgeSystem                      |
 * | settings, profile | WP0 SettingsSync (from WP8's events)     |
 */
export class RuntimeState {
  // ---- time spine and readouts (WP0) ---------------------------------------
  public readonly clock: SimClock = createSimClock();
  public readonly attackReadout: AttackReadout = createAttackReadout();
  public readonly weaverReadout: WeaverReadout = createWeaverReadout();
  public readonly encounterReadout: EncounterReadout = createEncounterReadout();
  public readonly cameraReadout: CameraReadout = createCameraReadout();
  public readonly cameraDirective: CameraDirective = createCameraDirective();
  public readonly hudReadout: HudReadout = createHudReadout();
  /** u/s; WP3 writes from WEAVER_PHASES[i].scroll (0 in set pieces); WP6 Parallax reads. */
  public targetScrollSpeed: number = ARENA_CONFIG.SCROLL_SPEED.BASE;
  /** Frozen snapshot; replaced (not mutated) by SettingsSync on SETTINGS_CHANGED. */
  public settings: Readonly<Settings> = DEFAULT_SETTINGS;
  /** Frozen snapshot; replaced by SettingsSync on PROFILE_CHANGED. */
  public profile: Readonly<ProfileSnapshot> = DEFAULT_PROFILE;

  // ---- legacy run state ------------------------------------------------------
  public currentScrollSpeed: number = ARENA_CONFIG.SCROLL_SPEED.BASE;
  /**
   * @deprecated INT: remove. Legacy slow-mo factor; HitStopDirector folds it
   * into `clock.timeScale` every tick. New code calls `services.hitStop.slowMo`.
   */
  public timeScale: number = 1.0;
  /** @deprecated INT: remove (becomes HitStopDirector.remaining). Decayed on real dt by the director. */
  public hitLagTimer: number = 0.0;
  /** @deprecated INT: remove. */
  public hitLagScale: number = 1.0;
  public altitude: number = 0.0;
  public gameStarted: boolean = false;
  /** @deprecated INT: remove (spawns are gated by encounterReadout.spawnsAllowed). */
  public wallBugsSpawningAllowed: boolean = true;
  /** @deprecated INT: remove. */
  public healthBugsSpawningAllowed: boolean = true;
  /** @deprecated INT: remove. */
  public tetherDamagePauseTimer: number = 0.0;
  /** @deprecated INT: remove (escalation reads encounterReadout.phase / phaseProgress). */
  public weaverDamageCount: number = 0;
  /**
   * Set by the legacy GameDirector at GAME_OVER / GAME_WIN. No longer stops
   * the loop (05 §4.2): it halts sim time only, so real-domain systems
   * (camera, HUD, audio, render) keep running behind the end screen.
   */
  public gameFinished: boolean = false;

  /**
   * @deprecated INT: remove. The effective sim scale this tick
   * (0 while frozen); read `clock.simScale` instead.
   */
  public get activeTimeScale(): number {
    return this.clock.simScale;
  }

  /** @deprecated INT: remove (03 E8: escalation reads the encounter phase). */
  public get activeProfile(): ArenaProfile {
    const factor = Math.min(1.0, this.altitude / 1000.0);
    return {
      scrollSpeed: ARENA_CONFIG.SCROLL_SPEED.BASE + factor * 4.5,
      projectileSpeed: 15.0 + factor * 8.0,
      reloadTime: Math.max(1.2, 2.4 - factor * 0.8),
      weaverSpeed: 4.5 + factor * 3.5
    };
  }

  /** Resets run state. The clock, readouts, settings and profile are not touched. */
  public reset(): void {
    this.currentScrollSpeed = ARENA_CONFIG.SCROLL_SPEED.BASE;
    this.timeScale = 1.0;
    this.hitLagTimer = 0.0;
    this.hitLagScale = 1.0;
    this.altitude = 0.0;
    this.gameStarted = false;
    this.wallBugsSpawningAllowed = true;
    this.healthBugsSpawningAllowed = true;
    this.tetherDamagePauseTimer = 0.0;
    this.weaverDamageCount = 0;
    this.gameFinished = false;
  }
}
