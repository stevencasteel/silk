import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { HealthComponent, InvulnerabilityComponent, TransformComponent } from "../../core/ecs/Components";
import type { DamageRequestCommand } from "./CombatCommands";
import { GameEvent } from "../../core/events/GameEvents";
import { GAMEPLAY_TUNING } from "../../core/engine/ArenaConfig";
import { applyPhaseClamp, phaseThresholdsHp } from "../player/attack/AttackTuning";

/**
 * The only place HP changes (DAMAGE_REQUEST). Player: i-frames are checked
 * first; damage they absorb publishes PLAYER_DAMAGED {blocked: true} (05
 * IFRAME_BLOCK) and changes nothing else; zero-damage hits (gauze webs) keep
 * their knockback and publish amount 0. Weaver: INVULNERABLE takes nothing,
 * and the phase clamp (03 E3) makes a phase break unskippable whatever the
 * source. Feedback (sparks, rims, vignettes) is FeedbackDirector's, driven
 * by these events (05 §3.4): nothing visual is spawned here. Owner: WP1.
 */
export class HealthSystem implements ISystem {
  readonly phase = SystemPhase.Gameplay;
  private readonly thresholds: number[] = [];

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    this.context.commands.register<DamageRequestCommand>("DAMAGE_REQUEST", (cmd) => this.handleDamageRequest(cmd));
  }

  private handleDamageRequest(cmd: DamageRequestCommand): void {
    const ctx = this.context;
    const health = ctx.stores.get<HealthComponent>("health").get(cmd.targetId);
    if (!health || health.current <= 0) return;

    const trans = ctx.stores.get<TransformComponent>("transform").get(cmd.targetId);
    const x = cmd.x ?? trans?.x;
    const y = cmd.y ?? trans?.y;

    if (cmd.targetId === ctx.refs.player) {
      const iframe = ctx.stores.get<InvulnerabilityComponent>("iframe").get(cmd.targetId);
      if (iframe && iframe.timeRemaining > 0 && cmd.amount > 0) {
        ctx.broker.publish(GameEvent.PLAYER_DAMAGED, {
          amount: cmd.amount,
          source: cmd.source,
          x,
          y,
          dirX: cmd.dirX,
          dirY: cmd.dirY,
          blocked: true
        });
        return;
      }
      health.current = Math.max(0, health.current - cmd.amount);
      if (iframe && cmd.amount > 0) iframe.timeRemaining = GAMEPLAY_TUNING.COMBAT.PLAYER_IFRAME_DURATION;
      if (cmd.knockbackX !== undefined && cmd.knockbackY !== undefined) {
        ctx.commands.dispatch({ type: "APPLY_IMPULSE", entityId: cmd.targetId, x: cmd.knockbackX, y: cmd.knockbackY, z: 0 });
      }
      ctx.broker.publish(GameEvent.PLAYER_DAMAGED, {
        amount: cmd.amount,
        source: cmd.source,
        x,
        y,
        dirX: cmd.dirX ?? (cmd.knockbackX !== undefined ? Math.sign(cmd.knockbackX) : undefined),
        dirY: cmd.dirY,
        blocked: false
      });
      ctx.broker.publish(GameEvent.PLAYER_HEALTH_CHANGED, { hp: health.current, maxHp: health.max });
      if (health.current <= 0) ctx.broker.publish(GameEvent.PLAYER_DIED, undefined);
      return;
    }

    if (cmd.targetId === ctx.refs.weaver) {
      if (ctx.runtime.weaverReadout.vuln === "INVULNERABLE") return;
      const amount = applyPhaseClamp(health.current, Math.max(0, cmd.amount), phaseThresholdsHp(health.max, this.thresholds));
      if (amount <= 0) return;
      health.current = Math.max(0, health.current - amount);
      ctx.broker.publish(GameEvent.WEAVER_DAMAGED, {
        amount,
        source: cmd.source,
        zone: cmd.zone ?? null,
        hpFraction: health.max > 0 ? health.current / health.max : 0
      });
      ctx.broker.publish(GameEvent.WEAVER_HEALTH_CHANGED, { hp: health.current, maxHp: health.max });
      if (health.current <= 0) ctx.broker.publish(GameEvent.WEAVER_DIED, undefined);
      return;
    }

    // Any other entity with health.
    health.current = Math.max(0, health.current - cmd.amount);
  }

  public update(dt: number): void {
    const iframe = this.context.stores.get<InvulnerabilityComponent>("iframe").get(this.context.refs.player);
    if (iframe && iframe.timeRemaining > 0) iframe.timeRemaining = Math.max(0, iframe.timeRemaining - dt);
  }
}
