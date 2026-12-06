/**
 * World art, lighting and rendering (owner: WP6). Replace the `postFx`,
 * `fxLight` and `textures` service stubs here with `context.services.provide`.
 */
import type { InstallContext, SystemEntry } from "./SystemSlots";
import { LightingSystem } from "../../visual/lighting/LightingSystem";
import { ParallaxScrollSystem } from "../../visual/systems/ParallaxScrollSystem";

export function install({ context, renderSystem }: InstallContext): SystemEntry[] {
  return [
    { name: "RenderSystem", slot: "RENDER", system: renderSystem },
    { name: "LightingSystem", slot: "LIGHTING", system: new LightingSystem(context) },
    { name: "ParallaxScrollSystem", slot: "PARALLAX_SCROLL", system: new ParallaxScrollSystem(context) },
  ];
}
