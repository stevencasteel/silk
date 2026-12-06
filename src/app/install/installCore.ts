/**
 * Core systems (WP0, frozen): transform history, interpolation, settings
 * sync and the Babylon clock bridge.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { TransformHistorySystem } from "../../visual/systems/TransformHistorySystem";
import { EntityInterpolationSystem } from "../../visual/systems/EntityInterpolationSystem";
import { SettingsSync } from "../../core/engine/SettingsSync";
import { ClockBridgeSystem } from "../../core/engine/ClockBridgeSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  return [
    { name: "TransformHistorySystem", slot: "TRANSFORM_HISTORY", system: new TransformHistorySystem(context) },
    { name: "SettingsSync", slot: "SETTINGS_SYNC", system: new SettingsSync(context) },
    { name: "EntityInterpolationSystem", slot: "ENTITY_INTERPOLATION", system: new EntityInterpolationSystem(context) },
    { name: "ClockBridgeSystem", slot: "CLOCK_BRIDGE", system: new ClockBridgeSystem(context) },
  ];
}
