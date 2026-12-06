/** Weaver brain, attacks and projectiles (owner: WP2). */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { WeaverBrainSystem } from "../../gameplay/weaver/WeaverBrainSystem";
import { WeaverPatrollingState } from "../../gameplay/weaver/states/WeaverPatrollingState";
import { WeaverStrikingState } from "../../gameplay/weaver/states/WeaverStrikingState";
import { WeaverAscendingState } from "../../gameplay/weaver/states/WeaverAscendingState";
import { WeaverDefeatedState } from "../../gameplay/weaver/states/WeaverDefeatedState";
import { WeaverShockwaveState } from "../../gameplay/weaver/states/WeaverShockwaveState";
import { WeaverTraversalSystem } from "../../gameplay/weaver/WeaverTraversalSystem";
import { WeaverActionSystem } from "../../gameplay/weaver/WeaverActionSystem";
import { ProjectileSystem } from "../../gameplay/combat/ProjectileSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  const weaverBrain = new WeaverBrainSystem(context);
  weaverBrain.registerState(new WeaverPatrollingState());
  weaverBrain.registerState(new WeaverStrikingState());
  weaverBrain.registerState(new WeaverAscendingState());
  weaverBrain.registerState(new WeaverDefeatedState());
  weaverBrain.registerState(new WeaverShockwaveState());

  return [
    { name: "WeaverBrainSystem", slot: "WEAVER_BRAIN", system: weaverBrain },
    { name: "WeaverTraversalSystem", slot: "WEAVER_TRAVERSAL", system: new WeaverTraversalSystem(context) },
    { name: "WeaverActionSystem", slot: "WEAVER_ACTION", system: new WeaverActionSystem(context) },
    { name: "ProjectileSystem", slot: "PROJECTILE", system: new ProjectileSystem(context) },
  ];
}
