import { getWeaverAbdomenTip, getDistance2D } from "../../core/utils/EngineUtils";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import type {
  TetherComponent,
  KinematicTargetComponent,
  TraversalStateComponent,
  TransformComponent,
  HealthComponent,
  KinematicVelocityComponent,
  InputIntentComponent
} from "../../core/ecs/Components";
import type { ApplyImpulseCommand } from "../../physics/commands/PhysicsCommands";
import type { IPlayerState } from "./IPlayerState";
import { PlayerStateUtils } from "./states/PlayerStateUtils";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { ATTACK_MOTION } from "../../core/config/attack";
import type { AttackStateSystem } from "./attack/AttackStateSystem";

/**
 * Player movement executor. The attack controller (AttackStateSystem, which
 * runs just before) owns phases; this system ties the tether to the Weaver's
 * SPINNERET (the abdomen tip: the thread visibly ties to the thing you aim
 * at, 01 §6.1), runs the traversal state for the current phase and applies
 * the rope: pendulum in the air, whip-catch after a MISS. Owner: WP1.
 */
export class PlayerKinematicsSystem implements ISystem {
  readonly phase = SystemPhase.Kinematics;

  private states = new Map<string, IPlayerState>();
  private lastTraversalState = "";
  private readonly statePayload: { state: string; launchPower?: number; flingStage?: number } = { state: "" };

  constructor(
    private readonly context: SystemContext,
    private readonly controller: AttackStateSystem
  ) {}

  public registerState(state: IPlayerState): void {
    this.states.set(state.type, state);
  }

  public init(): void {
    this.context.commands.register<ApplyImpulseCommand>("APPLY_IMPULSE", (cmd) => {
      if (cmd.entityId !== this.context.refs.player) return;
      const vel = this.context.stores.get<KinematicVelocityComponent>("velocity").get(this.context.refs.player);
      if (vel) {
        vel.x += cmd.x;
        vel.y += cmd.y;
      }
    });
    this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
      this.lastTraversalState = "";
    });
  }

  public update(dt: number): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const tether = ctx.stores.get<TetherComponent>("tether").get(pid);
    const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    const vel = ctx.stores.get<KinematicVelocityComponent>("velocity").get(pid);
    const wTrans = ctx.stores.get<TransformComponent>("transform").get(ctx.refs.weaver);
    if (!tether || !target || !trav || !vel) return;

    const pHealth = ctx.stores.get<HealthComponent>("health").get(pid);
    if (pHealth && pHealth.current <= 0 && !tether.externalReel.active) {
      // Dead and nobody is reeling the cocoon: hold still for the death beat.
      vel.x = 0;
      vel.y = 0;
      return;
    }

    if (tether.isAttached && wTrans) {
      const radius = ARENA_CONFIG.ENTITY.WEAVER_RADIUS * (wTrans.scaleX || 1);
      const tip = getWeaverAbdomenTip(wTrans.x, wTrans.y, wTrans.z, wTrans.qx, wTrans.qy, wTrans.qz, wTrans.qw, radius);
      tether.anchorX = tip.x;
      tether.anchorY = tip.y;
      tether.anchorZ = tip.z;
    }
    tether.currentLength = getDistance2D(target.x, target.y, tether.anchorX, tether.anchorY);

    const input = ctx.stores.get<InputIntentComponent>("input").get(pid);
    if (input) PlayerStateUtils.updateWebStruggle(ctx, target, input, trav);

    if (trav.safeLaunchTimer !== undefined && trav.safeLaunchTimer > 0) {
      trav.safeLaunchTimer = Math.max(0, trav.safeLaunchTimer - dt);
    }
    if (trav.recoilTimer !== undefined && trav.recoilTimer > 0) {
      trav.recoilTimer = Math.max(0, trav.recoilTimer - dt);
      const speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
      if (speed > 0.01) {
        const k = Math.max(0, speed - ATTACK_MOTION.RECOIL_FRICTION * dt) / speed;
        vel.x *= k;
        vel.y *= k;
      }
    }

    const stateObj = this.states.get(trav.state);
    if (stateObj) {
      const next = stateObj.update(ctx, dt);
      if (next) trav.state = next;
    }

    const a = this.controller.attack;
    if (trav.state === "AIRBORNE") {
      PlayerStateUtils.enforcePendulumConstraint(target, vel, tether);
    } else if (trav.state === "LAUNCHING" && a && a.phase === "MISS") {
      PlayerStateUtils.enforceWhipCatch(target, vel, tether, this.controller);
    }

    tether.currentLength = getDistance2D(target.x, target.y, tether.anchorX, tether.anchorY);

    if (trav.state !== this.lastTraversalState) {
      this.lastTraversalState = trav.state;
      // launchPower / flingStage: @deprecated mirrors for not-yet-migrated listeners (DEAD KEYS).
      this.statePayload.state = trav.state;
      this.statePayload.launchPower = trav.launchPower;
      this.statePayload.flingStage = trav.state === "LAUNCHING" ? 3 : 0;
      ctx.broker.publish(GameEvent.PLAYER_STATE_CHANGE, this.statePayload);
    }
  }
}
