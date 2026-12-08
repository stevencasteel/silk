/**
 * Feel and VFX (owner: WP4; 07 §5 WP4, 05 §1–7, §10, §13).
 *
 * Provides the `shake` service (ShakeChannel). FeedbackDirector presets are
 * the only event-driven freezes (TD7), so WP0's FreezeStubSystem is gone;
 * CameraSystem writes `runtime.cameraReadout` itself, so the readout shim is
 * gone too. The legacy particle-request path survives only as a shim routed
 * through the LegacyFeedbackAdapter (INT deletes it). Web break strands are
 * the WEB_BREAK preset (PLAYER_WEB_BROKEN); the old WebShatterSystem is gone.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import type { HitStopDirector } from "../../core/engine/HitStopDirector";
import { CameraSystem } from "../../visual/cameras/CameraSystem";
import { JuiceSystem } from "../../gameplay/juice/JuiceSystem";
import { WeaverShatterSystem } from "../../gameplay/juice/WeaverShatterSystem";
import { ShakeChannel } from "../../gameplay/juice/feedback/ShakeChannel";
import { Haptics } from "../../gameplay/juice/feedback/Haptics";
import { FeedbackDirector } from "../../gameplay/juice/feedback/FeedbackDirector";
import { LegacyFeedbackAdapter } from "../../gameplay/juice/feedback/LegacyFeedbackAdapter";
import { CinematicDirector } from "../../gameplay/combat/CinematicDirector";
import { SoftParticleSystem } from "../../visual/vfx/SoftParticleSystem";
import { RingFxSystem } from "../../visual/vfx/RingFxSystem";
import { StrandDebrisSystem } from "../../visual/vfx/StrandDebrisSystem";
import { DecalSystem } from "../../visual/vfx/DecalSystem";
import { DebugOverlayRegistry } from "../../debug/DebugOverlayRegistry";
import { FeelDebugOverlay } from "../../debug/feel/FeelDebugOverlay";
import { setFeelHandles } from "../../debug/feel/feelHandles";

export function install({ context }: InstallContext): SystemEntry[] {
  const shake = new ShakeChannel(context.runtime);
  context.services.provide("shake", shake);

  const particles = new SoftParticleSystem(context);
  const rings = new RingFxSystem(context);
  const strands = new StrandDebrisSystem(context);
  const decals = new DecalSystem(context);
  const haptics = new Haptics(context);
  const director = new FeedbackDirector(context, shake, particles, rings, strands, decals, haptics);
  const camera = new CameraSystem(context, shake);
  const shatter = new WeaverShatterSystem(context);
  const cinematic = new CinematicDirector(context, director, shake, camera, shatter, particles, rings, strands, decals, haptics);
  const adapter = new LegacyFeedbackAdapter(particles, rings, strands);

  if (import.meta.env.DEV) {
    setFeelHandles({
      runtime: context.runtime,
      hitStop: context.services.hitStop as HitStopDirector,
      director,
      shake,
      haptics,
      cinematic,
      particles,
      rings,
      strands,
      decals,
      shatter
    });
    DebugOverlayRegistry.register("feeldebug", FeelDebugOverlay);
  }

  return [
    { name: "FeedbackDirector", slot: "FEEDBACK_DIRECTOR", system: director },
    { name: "CinematicDirector", slot: "CINEMATIC_DIRECTOR", system: cinematic },
    { name: "CameraSystem", slot: "CAMERA", system: camera },
    { name: "JuiceSystem", slot: "JUICE", system: new JuiceSystem(context, adapter) },
    { name: "SoftParticleSystem", slot: "SOFT_PARTICLES", system: particles },
    { name: "RingFxSystem", slot: "RING_FX", system: rings },
    { name: "StrandDebrisSystem", slot: "STRAND_DEBRIS", system: strands },
    { name: "DecalSystem", slot: "DECALS", system: decals },
    { name: "WeaverShatterSystem", slot: "WEAVER_SHATTER", system: shatter },
    { name: "Haptics", slot: "HAPTICS", system: haptics }
  ];
}
