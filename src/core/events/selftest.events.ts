/**
 * T4 proof (07 §4.12): a late event declared by module augmentation with a
 * domain-prefixed string key publishes and subscribes type-safely through
 * the broker. Copy this pattern for your WP's late events.
 */
import type { IEventBroker } from "../../contracts/ICore";

declare module "./GameEvents" {
  interface GameEventMap {
    "wp0:SELFTEST": { nonce: number };
  }
}

/** Publishes "wp0:SELFTEST" and returns true when the subscriber received it intact. */
export function runEventSelfTest(broker: IEventBroker): boolean {
  let received = -1;
  const nonce = 0x5117;
  const off = broker.subscribe("wp0:SELFTEST", (p) => {
    received = p.nonce; // p is typed { nonce: number }
  });
  broker.publish("wp0:SELFTEST", { nonce });
  off();
  return received === nonce;
}
