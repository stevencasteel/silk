/**
 * Actor art and player-power readouts (owner: WP7). Provides
 * `services.glyphAtlas` and registers the cocoon / Weaver / tether / ring /
 * reticle / telegraph systems in their WP7 slots.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { PlayerAnimationSystem } from "../../gameplay/player/PlayerAnimationSystem";
import { VisualStateDressingSystem } from "../../visual/systems/VisualStateDressingSystem";
import { LegJointAnimationSystem } from "../../visual/systems/LegJointAnimationSystem";
import { TetherVisualizerSystem } from "../../gameplay/juice/TetherVisualizerSystem";
import { glyphAtlas } from "../../visual/palette/GlyphAtlas";
import { PowerReadoutBridgeSystem } from "../../visual/player/PowerReadout";
import { WeaverVisualStateSystem } from "../../visual/weaver/WeaverVisualStateSystem";
import { CocoonRingSystem } from "../../visual/player/CocoonRingSystem";
import { StrikeReticleSystem } from "../../visual/player/StrikeReticleSystem";
import { TelegraphVfxSystem } from "../../visual/telegraph/TelegraphVfxSystem";
import { createActorLab, createMaterialLabOverlay } from "../../visual/debug/MaterialLab";
import { DebugOverlayRegistry } from "../../debug/DebugOverlayRegistry";

export function install({ context }: InstallContext): SystemEntry[] {
  context.services.provide("glyphAtlas", glyphAtlas);
  if (import.meta.env.DEV) {
    // ?debug=matlab: iridescence sweep + actor-art test bench (02 §7.3).
    const lab = createActorLab(context.broker, context.runtime);
    if (typeof window !== "undefined") window.__silkActorLab = lab;
    DebugOverlayRegistry.register("matlab", createMaterialLabOverlay(lab));
  }
  return [
    { name: "PlayerAnimationSystem", slot: "PLAYER_ANIMATION", system: new PlayerAnimationSystem(context) },
    // Legacy bridge until WP1's readout is live (INT deletes it).
    { name: "PowerReadoutBridgeSystem", slot: "WP7_GAP", order: 7110, domain: "sim", system: new PowerReadoutBridgeSystem(context) },
    { name: "WeaverVisualStateSystem", slot: "WEAVER_VISUAL_STATE", system: new WeaverVisualStateSystem(context) },
    { name: "VisualStateDressingSystem", slot: "VISUAL_STATE_DRESSING", system: new VisualStateDressingSystem(context) },
    { name: "LegJointAnimationSystem", slot: "LEG_JOINT_ANIMATION", system: new LegJointAnimationSystem(context) },
    { name: "TetherVisualizerSystem", slot: "TETHER_VISUALIZER", system: new TetherVisualizerSystem(context) },
    { name: "TelegraphVfxSystem", slot: "TELEGRAPH_VFX", system: new TelegraphVfxSystem(context) },
    { name: "CocoonRingSystem", slot: "COCOON_RING", system: new CocoonRingSystem(context) },
    { name: "StrikeReticleSystem", slot: "STRIKE_RETICLE", system: new StrikeReticleSystem(context) },
  ];
}
