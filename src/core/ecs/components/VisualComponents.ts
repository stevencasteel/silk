import type { IParticleEmitterStrategy } from "../../../gameplay/juice/ParticleStrategies";

/**
 * @deprecated INT: remove. Legacy particle request, drained each sim tick by
 * the juice shim and routed through WP4's LegacyFeedbackAdapter. New
 * code publishes a semantic event; FeedbackDirector picks the VFX.
 */
export interface ParticleRequestComponent {
  strategy: IParticleEmitterStrategy;
  x: number;
  y: number;
  z: number;
}
