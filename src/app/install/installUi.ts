/**
 * UI bridge systems (owner: WP8): the HUD bridge (broker → stores, per-frame
 * projection), run stats, and the real `services.hudAnchors`.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { HudBridgeSystem } from "../../ui/bridge/HudBridgeSystem";
import { HudAnchorsService } from "../../ui/bridge/hudAnchors";
import { RunStatsSystem } from "../../gameplay/stats/RunStatsSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  context.services.provide("hudAnchors", new HudAnchorsService(context.runtime));
  return [
    { name: "RunStatsSystem", slot: "RUN_STATS", system: new RunStatsSystem(context) },
    { name: "HudBridgeSystem", slot: "HUD_BRIDGE", system: new HudBridgeSystem(context) }
  ];
}
