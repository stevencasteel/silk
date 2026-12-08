/**
 * @deprecated INT: remove (with the legacy particle-request path).
 *
 * Legacy particle strategies, kept so un-migrated owners (HealthSystem,
 * ProjectileSystem, the bug systems, PlayerStateUtils, …) still compile and
 * still look right during the merge window (07 T3). Every strategy now maps
 * to a palette-correct WP4 recipe through the LegacyFeedbackAdapter; none
 * carries a colour literal or draws randomness.
 *
 * Strategies whose beat the FeedbackDirector already covers from an event
 * (damage sparks, landing dust, wall grip) are deliberately silent here, so
 * nothing doubles and zero-damage hits never spray DANGER (05 §3.4).
 */
import type * as BABYLON from "@babylonjs/core";
import type { ParticleRecipeId, RingRecipeId, StrandRecipeId } from "../../core/config/feedback";

export interface IParticleEmitContext {
  emitRecipe(recipe: ParticleRecipeId, x: number, y: number, z: number, dirX: number, dirY: number, count: number): void;
  emitStrands(recipe: StrandRecipeId, x: number, y: number, z: number, dirX: number, dirY: number, count: number): void;
  spawnRing(recipe: RingRecipeId, x: number, y: number): void;
}

export interface IParticleEmitterStrategy {
  emit(context: IParticleEmitContext, position: BABYLON.Vector3): void;
}

/** Player damage sparks: covered by the gated HURT_* presets (PLAYER_DAMAGED). */
export class PlayerSparkStrategy implements IParticleEmitterStrategy {
  constructor(private count?: number) {}
  public emit(): void {
    void this.count;
  }
}

/** Boss damage sparks: covered by the HIT_* presets. */
export class WeaverSparkStrategy implements IParticleEmitterStrategy {
  constructor(private count?: number) {}
  public emit(): void {
    void this.count;
  }
}

/** Landing dust: covered by the LANDING preset (PLAYER_LANDED). */
export class LandingDustStrategy implements IParticleEmitterStrategy {
  public emit(): void {}
}

/** Grip / bug-grab puff (the wall grip itself is the GRIP preset). */
export class WallSparksStrategy implements IParticleEmitterStrategy {
  constructor(private wallNormalX: number) {}
  public emit(ctx: IParticleEmitContext, p: BABYLON.Vector3): void {
    ctx.emitRecipe("GRIP_PUFF", p.x, p.y, p.z, this.wallNormalX, 0, 3);
  }
}

/** Web splat: gauze fibres (SPOILED_FRESH strands, 02 §11.1). */
export class WebSplatStrategy implements IParticleEmitterStrategy {
  public emit(ctx: IParticleEmitContext, p: BABYLON.Vector3): void {
    ctx.emitStrands("WEB_SPLAT_FIBRE", p.x, p.y, p.z, 0, 0, 4);
  }
}

/** One pearl spark per call along the old fling trail. */
export class LaunchTrailStrategy implements IParticleEmitterStrategy {
  public emit(ctx: IParticleEmitContext, p: BABYLON.Vector3): void {
    ctx.emitRecipe("PEARL_SPARK", p.x, p.y, p.z, 0, 0, 1);
  }
}

/**
 * Wall-stick fibres while clinging under tension (05 WALL_FIBRE, continuous
 * pool). Rate 12/s × tension; above 0.85 tension the band frays (DANGER
 * flecks), matching the STRAINED grammar. Deterministic accumulator.
 */
export class WallStickSparksStrategy implements IParticleEmitterStrategy {
  private acc = 0;
  private flecks = 0;

  constructor(
    public wallNormalX: number,
    public tension: number,
    public dt: number
  ) {}

  public emit(ctx: IParticleEmitContext, p: BABYLON.Vector3): void {
    const t = Math.max(0, Math.min(1, this.tension));
    this.acc += 12 * t * this.dt;
    while (this.acc >= 1) {
      this.acc -= 1;
      ctx.emitRecipe("WALL_FIBRE", p.x - this.wallNormalX * 0.35, p.y, p.z, this.wallNormalX, 1, 1);
    }
    if (t > 0.85) {
      this.flecks += 10 * ((t - 0.85) / 0.15) * this.dt;
      while (this.flecks >= 1) {
        this.flecks -= 1;
        ctx.emitRecipe("FRAY_FLECKS", p.x, p.y, p.z, 0, 0, 1);
      }
    } else {
      this.flecks = 0;
    }
  }
}

export const PLAYER_SPARK_STRATEGY = new PlayerSparkStrategy();
export const WEAVER_SPARK_STRATEGY = new WeaverSparkStrategy();
export const LANDING_DUST_STRATEGY = new LandingDustStrategy();
export const WEB_SPLAT_STRATEGY = new WebSplatStrategy();
export const LAUNCH_TRAIL_STRATEGY = new LaunchTrailStrategy();

/** Shot release (02 §11.1 MUZZLE): CAUTION streaks along the shot plus a muzzle ring. */
export class MuzzleFlashStrategy implements IParticleEmitterStrategy {
  constructor(private dirX: number, private dirY: number) {}
  public emit(ctx: IParticleEmitContext, p: BABYLON.Vector3): void {
    ctx.emitRecipe("MUZZLE", p.x, p.y, p.z, this.dirX, this.dirY, 10);
    ctx.spawnRing("MUZZLE_RING", p.x, p.y);
  }
}

/**
 * Spawn materialize (02 §11.1): BROOD for Weaver-spawned hazards, HEAL for
 * lantern mites. The legacy callers pass a colour; only its dominant channel
 * is read to pick the token (no colour is rendered from it).
 */
export class MaterializeImplosionStrategy implements IParticleEmitterStrategy {
  private readonly heal: boolean;

  constructor(color?: { r: number; g: number; b: number }) {
    this.heal = !!color && color.g > color.r && color.g > color.b * 0.9 && color.g > 0.5;
  }

  public emit(ctx: IParticleEmitContext, p: BABYLON.Vector3): void {
    if (this.heal) {
      ctx.emitRecipe("MATERIALIZE_HEAL", p.x, p.y, p.z, 0, 0, 12);
      ctx.spawnRing("MATERIALIZE_RING_HEAL", p.x, p.y);
    } else {
      ctx.emitRecipe("MATERIALIZE_BROOD", p.x, p.y, p.z, 0, 0, 16);
      ctx.spawnRing("MATERIALIZE_RING_BROOD", p.x, p.y);
    }
  }
}
