/**
 * Encounter flow, pacing, spawning and hazards (owner: WP3). Provides the
 * real `attackGate` and `lanes` services (replacing the WP0 stubs) and, in
 * dev builds, the `?pacingdebug` overlay.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { EntitySpawnerSystem } from "../../gameplay/EntitySpawnerSystem";
import { WallBugSystem } from "../../gameplay/player/WallBugSystem";
import { HealthBugSystem } from "../../gameplay/player/HealthBugSystem";
import { SpikeBugSystem } from "../../gameplay/player/SpikeBugSystem";
import { GameDirectorSystem } from "../../gameplay/combat/GameDirectorSystem";
import { LaneMap } from "../../gameplay/pacing/LaneMap";
import { PacingDirector } from "../../gameplay/pacing/PacingDirector";
import { EncounterFlow } from "../../gameplay/pacing/EncounterFlow";
import { AttackGate } from "../../gameplay/pacing/AttackGate";

export function install({ context }: InstallContext): SystemEntry[] {
  const lanes = new LaneMap(context.runtime);
  const spawner = new EntitySpawnerSystem(context);
  const grubs = new WallBugSystem(context, lanes);
  const lanterns = new HealthBugSystem(context, lanes);
  const climbers = new SpikeBugSystem(context, lanes);
  const director = new PacingDirector(context, lanes, grubs, climbers, lanterns);
  const flow = new EncounterFlow(context);
  const gate = new AttackGate(context, director, climbers);

  context.services.provide("lanes", lanes);
  context.services.provide("attackGate", gate);

  if (import.meta.env.DEV) {
    void import("../../debug/pacing/registerPacingDebug").then((m) => m.registerPacingDebug({ director, flow, gate }));
  }

  return [
    { name: "EntitySpawnerSystem", slot: "ENTITY_SPAWNER", system: spawner },
    { name: "PacingDirector", slot: "PACING_DIRECTOR", system: director },
    { name: "EncounterFlow", slot: "ENCOUNTER_FLOW", system: flow },
    { name: "WallBugSystem", slot: "WALL_BUG", system: grubs },
    { name: "HealthBugSystem", slot: "HEALTH_BUG", system: lanterns },
    { name: "SpikeBugSystem", slot: "SPIKE_BUG", system: climbers },
    { name: "GameDirectorSystem", slot: "GAME_DIRECTOR", system: new GameDirectorSystem(context, spawner, flow) },
  ];
}
