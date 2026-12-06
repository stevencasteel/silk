import type { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";
import type { SignalRole } from "../../../contracts/GameplayTypes";
import type { PaletteToken } from "../../engine/Palette";

export interface TransformComponent {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  prevQx: number;
  prevQy: number;
  prevQz: number;
  prevQw: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  prevScaleX?: number;
  prevScaleY?: number;
  prevScaleZ?: number;
  scaleVelX?: number;
  scaleVelY?: number;
  scaleVelZ?: number;
}

export interface ActorCosmeticComponent {
  emissiveR?: number;
  emissiveG?: number;
  emissiveB?: number;
  /** @deprecated INT: remove (colour comes from visualState + palette tokens). */
  emissiveHue?: string;
  targetScaleX: number;
  targetScaleY: number;
  targetScaleZ: number;
  springStiffness: number;
  springDamping: number;
  rotationAngle: number;
  slerpFactor?: number;
  rotationVel?: number;
  currentRotation?: number;
  visualOffsetY?: number;
  visualOffsetVelocityY?: number;
  wobbleAngle?: number;
  currentWobble?: number;
  wobbleVel?: number;
  currentRoll?: number;
  rollVel?: number;
  rotationSpeed?: number;
  gaitAmplitude?: number;
  gaitFrequency?: number;
  gaitTuck?: number;
  hitFlashTimer?: number;
  // ---- WP0 contract fields (07 §4.6) ----------------------------------------
  /** Weaver: written by WP2, drawn by WP7. */
  visualState?: WeaverVisualState;
  /** Weaver: active telegraph kind (WP2), drawn by WP7. */
  telegraph?: TelegraphKind | null;
  /** Semantic role (Signal Assist outlines). */
  signal?: SignalRole;
  /** Rim flash requested by WP4 presets, decayed on sim time by WP7 dressing. */
  rimFlashToken?: PaletteToken;
  rimFlashTimer?: number;
  rimFlashIntensity?: number;
}
