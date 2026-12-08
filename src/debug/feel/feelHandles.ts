/**
 * Dev-only handles from installFeel to the `?feeldebug` overlay (T11: debug
 * code never reaches into src/ui). Set once in dev builds.
 */
import type { FeedbackDirector } from "../../gameplay/juice/feedback/FeedbackDirector";
import type { ShakeChannel } from "../../gameplay/juice/feedback/ShakeChannel";
import type { Haptics } from "../../gameplay/juice/feedback/Haptics";
import type { CinematicDirector } from "../../gameplay/combat/CinematicDirector";
import type { SoftParticleSystem } from "../../visual/vfx/SoftParticleSystem";
import type { RingFxSystem } from "../../visual/vfx/RingFxSystem";
import type { StrandDebrisSystem } from "../../visual/vfx/StrandDebrisSystem";
import type { DecalSystem } from "../../visual/vfx/DecalSystem";
import type { WeaverShatterSystem } from "../../gameplay/juice/WeaverShatterSystem";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import type { IHitStop } from "../../contracts/IServices";

export interface FeelHandles {
  runtime: RuntimeState;
  hitStop: IHitStop & {
    recentRequests?: ReadonlyArray<{ t: number; duration: number; reason: string }>;
    describeLayers?: () => Array<{ id: string; value: number }>;
  };
  director: FeedbackDirector;
  shake: ShakeChannel;
  haptics: Haptics;
  cinematic: CinematicDirector;
  particles: SoftParticleSystem;
  rings: RingFxSystem;
  strands: StrandDebrisSystem;
  decals: DecalSystem;
  shatter: WeaverShatterSystem;
}

declare global {
  interface Window {
    /** Dev builds only: WP4 feel handles (console tuning). */
    __silkFeel?: FeelHandles;
  }
}

let handles: FeelHandles | null = null;

export function setFeelHandles(h: FeelHandles | null): void {
  handles = h;
  if (typeof window !== "undefined") {
    if (h) window.__silkFeel = h;
    else delete window.__silkFeel;
  }
}

export function getFeelHandles(): FeelHandles | null {
  return handles;
}
