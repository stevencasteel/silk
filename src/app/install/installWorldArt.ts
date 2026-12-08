/**
 * World art, lighting and rendering (owner: WP6). Provides `textures`,
 * `postFx` and `fxLight` (07 §4.2), wires the shaft registry shared by the
 * render, scroll, phase-lighting and Signal Assist systems, and starts the
 * TEXTURES preload so it overlaps the earlier init phases.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { LightingSystem } from "../../visual/lighting/LightingSystem";
import { ParallaxScrollSystem } from "../../visual/systems/ParallaxScrollSystem";
import { getQualityTier } from "../../visual/scene/QualityTier";
import { TextureLibrary, WORLD_TEXTURE_IDS, registerWorldFallbacks } from "../../visual/textures/TextureLibrary";
import { PostFxController } from "../../visual/scene/PostFxController";
import { ShaftRegistry } from "../../visual/scene/ShaftRegistry";
import { PhaseLightingSystem } from "../../visual/scene/PhaseLightingSystem";
import { SignalAssistSystem } from "../../visual/scene/SignalAssistSystem";
import { installLegacyGlowTagger } from "../../visual/scene/LegacyGlowTagger";
import { installArtDebugViews } from "../../visual/debug/ArtDebugViews";

function urlFlag(name: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

export function install({ context, renderSystem }: InstallContext): SystemEntry[] {
  const tier = getQualityTier();
  const textures = new TextureLibrary({
    tier: tier.name === "high" ? "HIGH" : "LOW",
    authoredDisabled: urlFlag("textures") === "off",
  });
  registerWorldFallbacks(textures);
  context.services.provide("textures", textures);

  const postFx = new PostFxController(context.runtime, () => context.services.flash);
  context.services.provide("postFx", postFx);

  const lighting = new LightingSystem(context);
  context.services.provide("fxLight", lighting.fxService);

  const registry = new ShaftRegistry();
  const scene = renderSystem.getScene();
  let progress = 0;
  const texturePreload = scene
    ? textures.preload(scene, WORLD_TEXTURE_IDS, (p) => {
        progress = p;
      })
    : Promise.resolve();
  renderSystem.attachWorld({
    runtime: context.runtime,
    services: context.services,
    textures,
    postFx,
    registry,
    texturePreload,
    texturePreloadProgress: () => progress,
  });
  if (scene) installLegacyGlowTagger(scene, context.services);
  installArtDebugViews(renderSystem, context, textures, registry);

  return [
    { name: "RenderSystem", slot: "RENDER", system: renderSystem },
    { name: "LightingSystem", slot: "LIGHTING", system: lighting },
    { name: "ParallaxScrollSystem", slot: "PARALLAX_SCROLL", system: new ParallaxScrollSystem(context, registry) },
    {
      name: "PhaseLightingSystem",
      slot: "PHASE_LIGHTING",
      system: new PhaseLightingSystem(context, registry, renderSystem, lighting, postFx),
    },
    { name: "SignalAssistSystem", slot: "SIGNAL_ASSIST", system: new SignalAssistSystem(context, registry) },
  ];
}
