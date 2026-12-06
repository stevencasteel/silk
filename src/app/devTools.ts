/**
 * Dev-only wiring (never in production builds; the composition root calls
 * this behind `import.meta.env.DEV`): `window.__silk` handles, the
 * `?clockdebug` overlay and the T4 event self-test.
 */
import type { Engine } from "../core/engine/Engine";
import type { HitStopDirector } from "../core/engine/HitStopDirector";
import type { RuntimeState } from "../core/engine/RuntimeState";
import type { ServiceRegistry } from "../core/engine/ServiceRegistry";
import type { SystemManager } from "../core/systems/SystemManager";
import type { IEventBroker } from "../contracts/ICore";
import { setDevHandles } from "../debug/core/devHandles";
import { DebugOverlayRegistry } from "../debug/DebugOverlayRegistry";
import { ClockDebugOverlay } from "../debug/core/ClockDebugOverlay";
import { runEventSelfTest } from "../core/events/selftest.events";

export interface DevToolsDeps {
  runtime: RuntimeState;
  hitStop: HitStopDirector;
  services: ServiceRegistry;
  broker: IEventBroker;
  systemManager: SystemManager;
  engine: Engine;
}

export function installDevTools({ runtime, hitStop, services, broker, systemManager }: DevToolsDeps): void {
  setDevHandles({
    runtime,
    hitStop,
    services,
    broker,
    flash: (kind = "FX_LIGHT", areaFrac = 0.1, intensity = 20) => services.flash.request(kind, areaFrac, intensity),
    freeze: (seconds = 0.25) => hitStop.request(seconds, "DEBUG"),
    systems: () => systemManager.describe()
  });
  DebugOverlayRegistry.register("clockdebug", ClockDebugOverlay);
  if (!runEventSelfTest(broker)) {
    console.error("[silk] wp0:SELFTEST event did not round-trip through the broker.");
  }
}
