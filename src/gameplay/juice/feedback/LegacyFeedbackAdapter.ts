/**
 * @deprecated INT: remove with the legacy particle-request path.
 *
 * Merge-window adapter (07 §5 WP4): routes legacy `ParticleRequest`
 * strategies onto the WP4 VFX pools, so un-migrated code still looks sane
 * (and palette-correct) until its owner switches to semantic events.
 * The legacy shake event is mapped to a shake voice inside
 * FeedbackDirector (it needs the per-tick preset arbitration there).
 */
import type { IParticleEmitContext } from "../ParticleStrategies";
import type { ParticleRecipeId, RingRecipeId, StrandRecipeId } from "../../../core/config/feedback";
import type { SoftParticleSystem } from "../../../visual/vfx/SoftParticleSystem";
import type { RingFxSystem } from "../../../visual/vfx/RingFxSystem";
import type { StrandDebrisSystem } from "../../../visual/vfx/StrandDebrisSystem";

export class LegacyFeedbackAdapter implements IParticleEmitContext {
  constructor(
    private readonly particles: SoftParticleSystem,
    private readonly rings: RingFxSystem,
    private readonly strands: StrandDebrisSystem
  ) {}

  public emitRecipe(recipe: ParticleRecipeId, x: number, y: number, z: number, dirX: number, dirY: number, count: number): void {
    this.particles.emit(recipe, x, y, z, dirX, dirY, count);
  }

  public emitStrands(recipe: StrandRecipeId, x: number, y: number, z: number, dirX: number, dirY: number, count: number): void {
    this.strands.emit(recipe, x, y, z, dirX, dirY, count);
  }

  public spawnRing(recipe: RingRecipeId, x: number, y: number): void {
    this.rings.spawn(recipe, x, y);
  }
}
