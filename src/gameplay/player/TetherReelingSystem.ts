import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import type {
  TetherComponent,
  TraversalStateComponent,
  InputIntentComponent,
  KinematicTargetComponent
} from "../../core/ecs/Components";
import { GAMEPLAY_TUNING } from "../../core/engine/ArenaConfig";
import { ATTACK } from "../../core/config/attack";
import type { AttackStateSystem } from "./attack/AttackStateSystem";

/**
 * Rope length (01 §3, §4). Rope length no longer sets power: it sets flight
 * time, and flight time sets crit odds.
 *   FREE / TUMBLE / DROP / HOP / FRAY: W reels in at 16 u/s, S pays out at 10.
 *   Gripping: the rest length is frozen at the grip (the wall state tows).
 *   LOOSE / STRIKE: the rope reels in behind the strike (ratchet), so a miss
 *     snaps taut just past the anchor (whip-catch).
 *   REBOUND: auto-reel toward REBOUND_REEL_TARGET at REBOUND_REEL_SPEED.
 *   `externalReel` (Weaver GATHER, defeat wrap) overrides everything (07 §4.6).
 * Owner: WP1.
 */
export class TetherReelingSystem implements ISystem {
  readonly phase = SystemPhase.Kinematics;

  constructor(
    private readonly context: SystemContext,
    private readonly controller: AttackStateSystem
  ) {}

  public update(dt: number): void {
    const ctx = this.context;
    const pid = ctx.refs.player;
    const tether = ctx.stores.get<TetherComponent>("tether").get(pid);
    const trav = ctx.stores.get<TraversalStateComponent>("traversal").get(pid);
    const a = this.controller.attack;
    if (!tether || !trav || !a || !tether.isAttached) return;

    const reel = GAMEPLAY_TUNING.REEL;
    const ext = tether.externalReel;
    if (ext.active) {
      const L = Math.max(ext.min, tether.maxLength - ext.speed * dt);
      tether.maxLength = L;
      tether.desiredLength = L;
      tether.reelVelocity = -ext.speed;
      a.restLength = L;
      return;
    }

    let L = tether.maxLength;
    let v = 0;
    switch (a.phase) {
      case "DRAW":
      case "READY":
      case "STRAINED":
      case "HIT":
      case "MISS":
      case "TRAPPED":
        break;
      case "LOOSE":
      case "STRIKE":
        if (tether.currentLength < L) {
          v = (tether.currentLength - L) / Math.max(dt, 1e-6);
          L = Math.max(reel.MIN_LENGTH, tether.currentLength);
        }
        break;
      case "REBOUND": {
        const goal = ATTACK.REBOUND_REEL_TARGET;
        const step = ATTACK.REBOUND_REEL_SPEED * dt;
        if (L < goal) {
          L = Math.min(goal, L + step);
          v = ATTACK.REBOUND_REEL_SPEED;
        } else if (L > goal) {
          L = Math.max(goal, L - step);
          v = -ATTACK.REBOUND_REEL_SPEED;
        }
        break;
      }
      default: {
        if (this.controller.inputLocked()) break;
        const input = ctx.stores.get<InputIntentComponent>("input").get(pid);
        const target = ctx.stores.get<KinematicTargetComponent>("target").get(pid);
        if (!input || !target) break;
        if (input.y > 0) {
          const minLen = Math.max(reel.MIN_LENGTH, Math.abs(target.x - tether.anchorX) + reel.MIN_LENGTH_OFFSET);
          if (L > minLen) {
            L = Math.max(minLen, L - ATTACK.AIR_REEL_IN * input.y * dt);
            v = -ATTACK.AIR_REEL_IN;
          }
        } else if (input.y < 0) {
          L = Math.min(reel.MAX_LENGTH, L - ATTACK.AIR_PAY_OUT * input.y * dt);
          v = ATTACK.AIR_PAY_OUT;
        }
        break;
      }
    }
    tether.maxLength = Math.max(reel.MIN_LENGTH, Math.min(reel.MAX_LENGTH, L));
    tether.desiredLength = tether.maxLength;
    tether.reelVelocity = v;
  }
}
