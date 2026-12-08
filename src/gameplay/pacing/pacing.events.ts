/**
 * WP3 late events (T4). INT folds these into GameEvents.ts.
 *
 * - `wp3:SPAWN_WARNING`: every spawn warning, with the semantic role the
 *   frozen TELEGRAPH_STARTED payload cannot carry. Hazards and perches also
 *   publish TELEGRAPH_STARTED {kind: SPAWN_WARNING} (variant THORNWEB =
 *   damaging hazard, CAUTION filled + tick; GAUZE = perch, PEARL outline, no
 *   tick). Lantern mites publish only this event (HEAL "+" at the bottom
 *   edge, no sound).
 * - `wp3:HAZARD_SPAWNED`: an entity entered from the visible edge (WP4 plays
 *   the materialize burst there; WP5 may tick).
 * - `wp3:TIP`: one-shot encounter tips that have no CalloutId yet
 *   (CONTRACT REQUEST: add `CLIMBER_TIP` to CalloutId).
 * - `wp3:SKIP_INTRO`: UI / gamepad request to skip the intro (honoured after
 *   WEAVER_ENCOUNTER.INTRO.SKIP_AFTER).
 * - `wp3:PACING_LOG`: dev log line for `?pacingdebug` (beats, gate answers).
 */
import type { EncounterBeatId } from "../../contracts/GameplayTypes";

export type SpawnRole = "HAZARD" | "PERCH" | "HEAL";
export type SpawnEdge = "TOP" | "BOTTOM";
export type HazardKind = "CLIMBER" | "GRUB" | "LANTERN";

declare module "../../core/events/GameEvents" {
  interface GameEventMap {
    "wp3:SPAWN_WARNING": {
      id: number;
      role: SpawnRole;
      kind: HazardKind;
      edge: SpawnEdge;
      /** Wall side for climbers (-1 left, 1 right), 0 for lane spawns. */
      wall: -1 | 0 | 1;
      x: number;
      /** World y of the visible edge the chevrons sit on. */
      y: number;
      duration: number;
    };
    "wp3:HAZARD_SPAWNED": { id: number; kind: HazardKind; role: SpawnRole; x: number; y: number; caged: boolean };
    "wp3:TIP": { id: "CLIMBER_TIP"; text: string };
    "wp3:SKIP_INTRO": void;
    "wp3:PACING_LOG": { t: number; text: string; beat?: EncounterBeatId };
  }
}

export {};
