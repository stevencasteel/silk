/**
 * Player settings and profile snapshot (07 §4.9, 04 §10.2).
 *
 * Types are frozen (WP0). WP8 owns the default values and persistence:
 * its stores publish SETTINGS_CHANGED / PROFILE_CHANGED at boot and on change,
 * and WP0's SettingsSync applies them to `runtime.settings` / `runtime.profile`.
 * No game system reads localStorage.
 */

export type Difficulty = "STORY" | "NORMAL" | "HARD";

export interface Settings {
  difficulty: Difficulty;
  tutorialTips: boolean;
  chargeMeter: "AUTO" | "ALWAYS" | "OFF";
  damageNumbers: boolean;
  depthReadout: boolean;
  fireMode: "RELEASE" | "BUTTON";
  aimAssist: "OFF" | "LOW" | "HIGH";
  perfectWindow: "TIGHT" | "STANDARD" | "WIDE";
  timingAssist: boolean;
  autoLoose: boolean;
  touchZones: "TUTORIAL" | "ALWAYS" | "OFF";
  haptics: "OFF" | "LOW" | "FULL";
  controllerGlyphs: "AUTO" | "XBOX" | "PLAYSTATION" | "GENERIC";
  /** 0..1 each. */
  volume: { master: number; music: number; sfx: number; ui: number; ambience: number };
  muteUnfocused: boolean;
  monoAudio: boolean;
  nightMode: boolean;
  quality: "AUTO" | "HIGH" | "LOW";
  renderScale: "AUTO" | 1 | 0.75 | 0.5;
  fullscreen: boolean;
  signalAssist: "OFF" | "ON" | "TRITAN";
  reduceFlashing: boolean;
  reducedMotion: "SYSTEM" | "ON" | "OFF";
  /** 0..1 multiplier on camera shake. */
  screenShake: number;
  textScale: 1 | 1.15 | 1.3;
  hudBacking: boolean;
  calloutDuration: "STANDARD" | "LONG";
  soundCaptions: boolean;
  /** derived by SettingsSync: reducedMotion === 'ON' || (=== 'SYSTEM' && matchMedia) */
  readonly reducedMotionEffective: boolean;
}

/** What a settings store publishes: everything but the derived field. */
export type SettingsInput = Omit<Settings, "reducedMotionEffective">;

export interface ProfileSnapshot {
  firstThreadDone: boolean;
  seenCoach: Record<string, number>;
  retiredCallouts: Record<string, number>;
  checkpoint: 0 | 1 | 2 | 3;
  seenFirstStrained: boolean;
}

/** 04 §10.2 defaults. */
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  difficulty: "NORMAL",
  tutorialTips: true,
  chargeMeter: "AUTO",
  damageNumbers: true,
  depthReadout: true,
  fireMode: "RELEASE",
  aimAssist: "OFF",
  perfectWindow: "STANDARD",
  timingAssist: false,
  autoLoose: false,
  touchZones: "TUTORIAL",
  haptics: "FULL",
  controllerGlyphs: "AUTO",
  volume: Object.freeze({ master: 0.8, music: 0.7, sfx: 0.8, ui: 0.6, ambience: 0.7 }),
  muteUnfocused: true,
  monoAudio: false,
  nightMode: false,
  quality: "AUTO",
  renderScale: "AUTO",
  fullscreen: false,
  signalAssist: "OFF",
  reduceFlashing: false,
  reducedMotion: "SYSTEM",
  screenShake: 1,
  textScale: 1,
  hudBacking: false,
  calloutDuration: "STANDARD",
  soundCaptions: false,
  reducedMotionEffective: false,
} as Settings);

export const DEFAULT_PROFILE: Readonly<ProfileSnapshot> = Object.freeze({
  firstThreadDone: false,
  seenCoach: Object.freeze({}) as Record<string, number>,
  retiredCallouts: Object.freeze({}) as Record<string, number>,
  checkpoint: 0,
  seenFirstStrained: false,
} as ProfileSnapshot);
