import type { GameEventMap } from "./GameEvents";
import { IEventBroker, EventCallback } from "../../contracts/ICore";

/**
 * Synchronous typed pub/sub. Generic over `keyof GameEventMap`, so late
 * events declared by module augmentation (T4) work without touching the enum.
 * Delivery order is subscription order.
 */
export class EventBroker implements IEventBroker {
  private listeners = new Map<keyof GameEventMap, Set<EventCallback<unknown>>>();

  public subscribe<K extends keyof GameEventMap>(event: K, cb: EventCallback<GameEventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set<EventCallback<unknown>>();
      this.listeners.set(event, set);
    }
    set.add(cb as EventCallback<unknown>);
    return () => {
      this.listeners.get(event)?.delete(cb as EventCallback<unknown>);
    };
  }

  public publish<K extends keyof GameEventMap>(event: K, payload: GameEventMap[K]): void {
    const set = this.listeners.get(event);
    if (set) {
      set.forEach((cb) => {
        (cb as EventCallback<GameEventMap[K]>)(payload);
      });
    }
  }

  public getTraffic(): Map<string, number> {
    return new Map<string, number>();
  }

  public clearTraffic(): void {}

  public clear(): void {
    this.listeners.clear();
  }
}
