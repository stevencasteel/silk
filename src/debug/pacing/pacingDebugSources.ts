/** `?pacingdebug` data: the nominal curve and the live sources (dev only). */
import type { PacingDirector } from "../../gameplay/pacing/PacingDirector";
import type { EncounterFlow } from "../../gameplay/pacing/EncounterFlow";
import type { AttackGate } from "../../gameplay/pacing/AttackGate";

/** 03 §9.2, I(t) for t = 0..285 s (nominal median run, Normal). */
export const NOMINAL_INTENSITY: readonly number[] = [
  0, 1, 3, 4, 6, 8, 10, 12, 19, 14, 11, 10, 11, 11, 11, 12, 12, 12, 13, 13,
  13, 14, 14, 2, 7, 14, 20, 21, 22, 23, 24, 25, 26, 12, 13, 18, 25, 31, 32, 33,
  34, 35, 35, 36, 25, 25, 30, 35, 41, 42, 42, 42, 27, 27, 28, 13, 13, 25, 31, 37,
  50, 13, 14, 16, 25, 34, 26, 27, 32, 38, 44, 44, 45, 45, 46, 47, 47, 48, 36, 37,
  41, 47, 53, 53, 53, 53, 38, 38, 38, 39, 39, 46, 47, 47, 50, 58, 39, 41, 48, 40,
  34, 27, 25, 27, 29, 41, 42, 43, 44, 44, 45, 46, 47, 33, 34, 39, 45, 51, 52, 53,
  54, 66, 30, 31, 34, 43, 40, 47, 51, 57, 63, 63, 64, 48, 48, 49, 49, 56, 57, 43,
  43, 48, 54, 60, 61, 61, 74, 38, 38, 41, 50, 59, 51, 51, 56, 62, 68, 69, 72, 73,
  73, 73, 74, 74, 74, 44, 44, 48, 54, 67, 67, 80, 43, 44, 46, 55, 49, 56, 61, 67,
  73, 74, 74, 75, 74, 60, 28, 12, 10, 52, 54, 57, 22, 24, 26, 28, 30, 57, 58, 59,
  60, 60, 61, 47, 48, 53, 59, 65, 66, 67, 68, 81, 48, 48, 50, 44, 53, 64, 70, 76,
  60, 60, 61, 61, 69, 70, 70, 56, 57, 62, 68, 74, 75, 88, 52, 53, 55, 64, 58, 68,
  73, 78, 84, 84, 85, 85, 85, 70, 80, 80, 81, 83, 87, 90, 90, 96, 78, 71, 72, 79,
  86, 93, 93, 94, 94, 100, 80, 60, 40, 48, 55, 38, 20, 18, 16, 14, 12, 10, 8, 6,
  6, 5, 5, 5, 4, 4
];

export interface PacingDebugSources {
  director: PacingDirector;
  flow: EncounterFlow;
  gate: AttackGate;
}

let sources: PacingDebugSources | null = null;

export function getPacingDebugSources(): PacingDebugSources | null {
  return sources;
}

export function setPacingDebugSources(s: PacingDebugSources): void {
  sources = s;
}

