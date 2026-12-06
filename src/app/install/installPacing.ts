/**
 * Encounter flow, pacing, spawning and hazards (owner: WP3). Replace the
 * `attackGate` and `lanes` service stubs here with `context.services.provide`.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { EntitySpawnerSystem } from "../../gameplay/EntitySpawnerSystem";
import { WallBugSystem } from "../../gameplay/player/WallBugSystem";
import { HealthBugSystem } from "../../gameplay/player/HealthBugSystem";
import { SpikeBugSystem } from "../../gameplay/player/SpikeBugSystem";
import { GameDirectorSystem } from "../../gameplay/combat/GameDirectorSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  const spawner = new EntitySpawnerSystem(context);
  return [
    { name: "EntitySpawnerSystem", slot: "ENTITY_SPAWNER", system: spawner },
    { name: "WallBugSystem", slot: "WALL_BUG", system: new WallBugSystem(context) },
    { name: "HealthBugSystem", slot: "HEALTH_BUG", system: new HealthBugSystem(context) },
    { name: "SpikeBugSystem", slot: "SPIKE_BUG", system: new SpikeBugSystem(context) },
    { name: "GameDirectorSystem", slot: "GAME_DIRECTOR", system: new GameDirectorSystem(context, spawner) },
  ];
}
