/**
 * The UI's single handle on the running game (04 §14.2 rule 4). Attached by
 * HudBridgeSystem when the composition root builds the engine; every UI → game
 * message goes through `uiPublish` as a typed broker event.
 */
import type { IEventBroker } from "../../contracts/ICore";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import type { ServiceRegistry } from "../../core/engine/ServiceRegistry";
import type { GameEventKey, GameEventMap } from "../../core/events/GameEvents";
import type { FlashGrant } from "../../contracts/IServices";

export interface UiBridge {
  broker: IEventBroker;
  runtime: RuntimeState;
  services: ServiceRegistry;
}

let bridge: UiBridge | null = null;
const attachListeners = new Set<(b: UiBridge) => void>();

export function attachUiBridge(b: UiBridge): void {
  bridge = b;
  attachListeners.forEach((fn) => fn(b));
}

export function detachUiBridge(b: UiBridge): void {
  if (bridge === b) bridge = null;
}

export function getUiBridge(): UiBridge | null {
  return bridge;
}

/** Runs `fn` now if attached, and again on every later attach (engine rebuilds). */
export function onUiBridge(fn: (b: UiBridge) => void): () => void {
  attachListeners.add(fn);
  if (bridge) fn(bridge);
  return () => attachListeners.delete(fn);
}

export function uiPublish<K extends GameEventKey>(event: K, payload: GameEventMap[K]): void {
  bridge?.broker.publish(event, payload);
}

/** Every DOM luminance step goes through the shared FlashLimiter (TD10, 04 §4.5). */
export function requestUiFlash(areaFrac: number, intensity = 1): FlashGrant {
  const b = bridge;
  if (!b || b.runtime.settings.reduceFlashing) return "DENIED";
  return b.services.flash.request("UI", areaFrac, intensity);
}
