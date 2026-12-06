/**
 * Actor art and player-power readouts (owner: WP7). Replace the
 * `glyphAtlas` service stub here with `context.services.provide`.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { PlayerAnimationSystem } from "../../gameplay/player/PlayerAnimationSystem";
import { VisualStateDressingSystem } from "../../visual/systems/VisualStateDressingSystem";
import { LegJointAnimationSystem } from "../../visual/systems/LegJointAnimationSystem";
import { TetherVisualizerSystem } from "../../gameplay/juice/TetherVisualizerSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  return [
    { name: "PlayerAnimationSystem", slot: "PLAYER_ANIMATION", system: new PlayerAnimationSystem(context) },
    { name: "VisualStateDressingSystem", slot: "VISUAL_STATE_DRESSING", system: new VisualStateDressingSystem(context) },
    { name: "LegJointAnimationSystem", slot: "LEG_JOINT_ANIMATION", system: new LegJointAnimationSystem(context) },
    { name: "TetherVisualizerSystem", slot: "TETHER_VISUALIZER", system: new TetherVisualizerSystem(context) },
  ];
}
