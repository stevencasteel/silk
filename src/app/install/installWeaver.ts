/** Weaver brain, attacks and projectiles (owner: WP2). */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { WeaverBrainSystem } from "../../gameplay/weaver/WeaverBrainSystem";
import { WeaverPatrollingState } from "../../gameplay/weaver/states/WeaverPatrollingState";
import { WeaverAimedShotState } from "../../gameplay/weaver/states/WeaverAimedShotState";
import { WeaverFanShotState } from "../../gameplay/weaver/states/WeaverFanShotState";
import { WeaverDropLineState } from "../../gameplay/weaver/states/WeaverDropLineState";
import { WeaverLungeState } from "../../gameplay/weaver/states/WeaverLungeState";
import { WeaverShockwaveState } from "../../gameplay/weaver/states/WeaverShockwaveState";
import { WeaverWebRainState } from "../../gameplay/weaver/states/WeaverWebRainState";
import { WeaverGatherState } from "../../gameplay/weaver/states/WeaverGatherState";
import { WeaverExposedState } from "../../gameplay/weaver/states/WeaverExposedState";
import { WeaverStaggerState } from "../../gameplay/weaver/states/WeaverStaggerState";
import { WeaverFlinchState } from "../../gameplay/weaver/states/WeaverFlinchState";
import { WeaverPhaseShiftState } from "../../gameplay/weaver/states/WeaverPhaseShiftState";
import { WeaverIntroState } from "../../gameplay/weaver/states/WeaverIntroState";
import { WeaverDyingState } from "../../gameplay/weaver/states/WeaverDyingState";
import { WeaverWrapState } from "../../gameplay/weaver/states/WeaverWrapState";
import { WeaverIdleState } from "../../gameplay/weaver/states/WeaverIdleState";
import { WeaverTraversalSystem } from "../../gameplay/weaver/WeaverTraversalSystem";
import { WeaverActionSystem } from "../../gameplay/weaver/WeaverActionSystem";
import { ProjectileSystem } from "../../gameplay/combat/ProjectileSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  const projectiles = new ProjectileSystem(context);
  const brain = new WeaverBrainSystem(context, projectiles);
  brain.registerState(new WeaverIntroState());
  brain.registerState(new WeaverPatrollingState());
  brain.registerState(new WeaverAimedShotState());
  brain.registerState(new WeaverFanShotState());
  brain.registerState(new WeaverDropLineState());
  brain.registerState(new WeaverLungeState());
  brain.registerState(new WeaverShockwaveState());
  brain.registerState(new WeaverWebRainState());
  brain.registerState(new WeaverGatherState());
  brain.registerState(new WeaverExposedState());
  brain.registerState(new WeaverStaggerState());
  brain.registerState(new WeaverFlinchState());
  brain.registerState(new WeaverPhaseShiftState());
  brain.registerState(new WeaverDyingState());
  brain.registerState(new WeaverWrapState());
  brain.registerState(new WeaverIdleState());

  if (import.meta.env.DEV) {
    // `?weaverdebug`: live brain state, phrase, telegraph log and reaction buttons (dev builds only).
    void import("../../debug/weaver/installWeaverDebug").then((m) => m.installWeaverDebug(brain, context));
  }

  return [
    { name: "WeaverBrainSystem", slot: "WEAVER_BRAIN", system: brain },
    { name: "WeaverTraversalSystem", slot: "WEAVER_TRAVERSAL", system: new WeaverTraversalSystem(context) },
    { name: "WeaverActionSystem", slot: "WEAVER_ACTION", system: new WeaverActionSystem(context) },
    { name: "ProjectileSystem", slot: "PROJECTILE", system: projectiles },
  ];
}
