import { ATTACK } from "../../core/config/attack";
import type { ISystem, IInitializable, IDisposable } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import type {
  AttackStateComponent,
  HealthComponent,
  HitboxComponent,
  KinematicVelocityComponent,
  TransformComponent,
  TraversalStateComponent,
  WeaverAIComponent
} from "../../core/ecs/Components";
import type { SystemContext } from "../../core/engine/SystemContext";

/**
 * Non-strike contact with the Weaver: the GLANCE (01 §7.2). Strikes are
 * resolved by AttackResolverSystem; this system only handles lazy body
 * contact in any phase other than LOOSE / STRIKE / HIT / REBOUND:
 *   - the cocoon is pushed out along the contact normal at GLANCE_PUSH by
 *     setting its velocity (never by writing the transform, so interpolation
 *     survives; a gripping cocoon is not pushed);
 *   - WEAVER_BOUNCED {source: PLAYER_GLANCE} at most once per contact entry
 *     and per GLANCE_EVENT_COOLDOWN; the Weaver decides about the shockwave
 *     (its 4.0 s cooldown is the Weaver's);
 *   - callout GLANCE ("ONLY A STRIKE HURTS IT").
 * It also arms the Weaver's legacy lunge hitbox while it thrusts (WP2
 * replaces lunges with DAMAGE_REQUEST {source LUNGE}). Owner: WP1.
 */
export class CombatSystem implements ISystem, IInitializable, IDisposable {
  readonly phase = SystemPhase.Gameplay;

  private readonly glanceR = ATTACK.BODY_RADIUS + ATTACK.PLAYER_STRIKE_RADIUS;
  private inContact = false;
  private lastGlanceSim = Number.NEGATIVE_INFINITY;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    this.unsubscribe = this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
      this.inContact = false;
      this.lastGlanceSim = Number.NEGATIVE_INFINITY;
    });
  }

  public dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  public update(): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const wid = ctx.refs.weaver;
    const transforms = ctx.stores.get<TransformComponent>("transform");
    const pTrans = transforms.get(pid);
    const wTrans = transforms.get(wid);
    if (!pTrans || !wTrans) return;

    // Legacy lunge hitbox (WeaverStrikingState) until WP2's LUNGE lands.
    const wHb = ctx.stores.get<HitboxComponent>("hitbox").get(wid);
    const wAI = ctx.stores.get<WeaverAIComponent>("weaverAI").get(wid);
    if (wHb && wAI) {
      wHb.isActive = wAI.state === "STRIKING" && wAI.isThrusting === true;
      wHb.source = "LUNGE";
    }

    const a = ctx.stores.get<AttackStateComponent>("attackState").get(pid);
    const wHealth = ctx.stores.get<HealthComponent>("health").get(wid);
    if (!a || !wHealth || wHealth.current <= 0) {
      this.inContact = false;
      return;
    }
    const p = a.phase;
    if (p === "LOOSE" || p === "STRIKE" || p === "HIT" || p === "REBOUND") {
      this.inContact = false;
      return;
    }

    let dx = pTrans.x - wTrans.x;
    let dy = pTrans.y - wTrans.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist >= this.glanceR) {
      this.inContact = false;
      return;
    }
    if (dist > 1e-4) {
      dx /= dist;
      dy /= dist;
    } else {
      dx = 0;
      dy = -1;
    }

    // While the lunge hitbox is live the contact is a hit, not a glance (CollisionResolution).
    const lunging = !!wHb && wHb.isActive;
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    const pVel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(pid);
    if (!lunging && pVel && trav && trav.state !== "WALL_STICKING") {
      const along = pVel.x * dx + pVel.y * dy;
      if (along < ATTACK.GLANCE_PUSH) {
        pVel.x += (ATTACK.GLANCE_PUSH - along) * dx;
        pVel.y += (ATTACK.GLANCE_PUSH - along) * dy;
      }
    }

    const now = ctx.runtime.clock.simTime;
    if (!this.inContact && !lunging && now - this.lastGlanceSim >= ATTACK.GLANCE_EVENT_COOLDOWN) {
      this.lastGlanceSim = now;
      ctx.broker.publish(GameEvent.WEAVER_BOUNCED, {
        source: "PLAYER_GLANCE",
        x: wTrans.x + dx * ATTACK.BODY_RADIUS,
        y: wTrans.y + dy * ATTACK.BODY_RADIUS,
        nx: dx,
        ny: dy
      });
      ctx.broker.publish(GameEvent.CALLOUT_REQUESTED, { id: "GLANCE", anchor: "COCOON" });
    }
    this.inContact = true;
  }
}
