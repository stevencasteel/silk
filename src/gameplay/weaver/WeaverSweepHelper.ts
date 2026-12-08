/**
 * Ceiling sweep (03 §3.2): SWEEP at the phase's patrol speed, HOLD at a wall
 * (the core loop's crit window), LAUNCH back with a short burst. The sweep
 * owns vel.x only while `WeaverAIComponent.sweepActive` is set (PATROL);
 * attack states own velocity otherwise, and the sweep resumes from the
 * current x afterwards.
 */
import {
  WeaverSweepComponent,
  KinematicVelocityComponent,
  TransformComponent
} from "../../core/ecs/Components";

export class WeaverSweepHelper {
  public static updateSweepPhase(
    dt: number,
    sweep: WeaverSweepComponent,
    speed: number,
    vel: KinematicVelocityComponent,
    trans: TransformComponent
  ): void {
    if (sweep.phase === "SWEEP") {
      vel.x = sweep.direction * speed;
    } else if (sweep.phase === "LAUNCH") {
      const targetVel = sweep.direction * speed;
      vel.x = vel.x + (targetVel - vel.x) * Math.min(1, 5.0 * dt);
      if (Math.abs(vel.x) <= speed * 1.05) {
        sweep.phase = "SWEEP";
        vel.x = targetVel;
      }
    } else {
      sweep.timer -= dt;
      vel.x = 0;
      if (sweep.timer <= 0) {
        sweep.phase = "LAUNCH";
        vel.x = sweep.direction * speed * 2.0;
        if (trans.scaleVelX !== undefined) {
          trans.scaleVelX += 4.5;
          trans.scaleVelY = (trans.scaleVelY ?? 0) - 3.5;
          trans.scaleVelZ = (trans.scaleVelZ ?? 0) - 3.5;
        }
      }
    }
  }

  public static handleWallImpact(
    sweep: WeaverSweepComponent,
    vel: KinematicVelocityComponent,
    trans: TransformComponent,
    wallNormal: number,
    hold: number
  ): void {
    sweep.phase = "HOLD";
    sweep.timer = hold;
    sweep.direction = wallNormal;
    vel.x = 0;
    if (trans.scaleVelX !== undefined) {
      trans.scaleVelX += -3.5;
      trans.scaleVelY = (trans.scaleVelY ?? 0) + 2.5;
      trans.scaleVelZ = (trans.scaleVelZ ?? 0) + 2.5;
    }
  }
}
