/**
 * WP5 late events (T4). INT folds these into GameEvents.ts.
 * "wp5:CAPTION": a sound caption for players who cannot hear the cue
 * (03 §10). WP8 renders it under the boss bar while `settings.soundCaptions`.
 */
declare module "../core/events/GameEvents" {
  interface GameEventMap {
    "wp5:CAPTION": { text: string; cueId: string };
  }
}
export {};
