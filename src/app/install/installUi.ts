/**
 * UI bridge systems (owner: WP8). Replace the `hudAnchors` service stub here
 * with `context.services.provide`.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { HudSyncSystem } from "../../ui/hud/HudSyncSystem";
import { ProfilePersistenceSystem } from "../../core/systems/ProfilePersistenceSystem";

export function install({ context }: InstallContext): SystemEntry[] {
  return [
    { name: "HudSyncSystem", slot: "HUD_SYNC", system: new HudSyncSystem(context) },
    { name: "ProfilePersistenceSystem", slot: "PROFILE_PERSISTENCE", system: new ProfilePersistenceSystem(context) },
  ];
}
