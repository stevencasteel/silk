/**
 * `?weaverdebug` (owner WP2, dev builds only): registers the overlay and
 * exposes the brain to it. Until WP1 lands, its buttons publish the player
 * events the boss reacts to (ATTACK_RESOLVED, PLAYER_WHIFFED, WEAVER_BOUNCED).
 */
import type { SystemContext } from "../../core/engine/SystemContext";
import type { WeaverBrainSystem } from "../../gameplay/weaver/WeaverBrainSystem";
import { DebugOverlayRegistry } from "../DebugOverlayRegistry";
import { WeaverDebugOverlay } from "./WeaverDebugOverlay";
import { setWeaverDebugHandles } from "./weaverDebugHandles";

export function installWeaverDebug(brain: WeaverBrainSystem, context: SystemContext): void {
  setWeaverDebugHandles({ brain, context });
  // Console access for playtests: `__silkWeaver.kit`, `__silkWeaver.selector`.
  (window as unknown as { __silkWeaver?: WeaverBrainSystem }).__silkWeaver = brain;
  DebugOverlayRegistry.register("weaverdebug", WeaverDebugOverlay);
}
