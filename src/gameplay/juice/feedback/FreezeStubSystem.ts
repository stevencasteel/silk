import type { ISystem } from "../../../contracts/ISystem";
import { SystemPhase } from "../../../contracts/SystemPhase";
import type { SystemContext } from "../../../core/engine/SystemContext";
import { GameEvent } from "../../../core/events/GameEvents";
import { ATTACK } from "../../../core/config/attack";
import { TIME } from "../../../core/config/time";

/**
 * TD7 stand-in: maps the player attack events to the 01 §7.3 freeze values so
 * WP1 can tune feel before WP4's FeedbackDirector lands. Owned by WP4, which
 * deletes it (and its slot in installFeel) when FeedbackDirector presets take
 * over every event-driven freeze. Silent until WP1 publishes these events.
 */
export class FreezeStubSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;

  private readonly unsubscribes: Array<() => void> = [];

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const { broker, services } = this.context;
    const H = ATTACK.HITSTOP;
    this.unsubscribes.push(
      broker.subscribe(GameEvent.ATTACK_GRIPPED, () => {
        services.hitStop.request(H.GRIP, "GRIP");
      }),
      broker.subscribe(GameEvent.ATTACK_LOOSED, (p) => {
        const d = p.from === "STRAINED"
          ? ATTACK.LOOSE_FREEZE_STRAINED
          : p.perfect
            ? ATTACK.LOOSE_FREEZE_PERFECT
            : ATTACK.LOOSE_FREEZE_READY;
        if (d > 0) services.hitStop.request(d, "LOOSE");
      }),
      broker.subscribe(GameEvent.ATTACK_RESOLVED, (p) => {
        if (p.outcome === "MISS") return;
        if (p.killing) {
          services.hitStop.request(H.KILL, "KILL");
          return;
        }
        const base = p.outcome === "CRIT" ? H.CRIT : H.BODY;
        const d = base + (p.perfect ? H.PERFECT_ADD : 0);
        services.hitStop.request(p.phaseBreak ? Math.max(d, TIME.HITSTOP_EXTRA.PHASE) : d, p.outcome === "CRIT" ? "HIT_CRIT" : "HIT_BODY");
      }),
      broker.subscribe(GameEvent.TETHER_FRAYED, () => {
        services.hitStop.request(H.FRAY, "FRAY");
      })
    );
  }

  public dispose(): void {
    for (const u of this.unsubscribes) u();
    this.unsubscribes.length = 0;
  }
}
