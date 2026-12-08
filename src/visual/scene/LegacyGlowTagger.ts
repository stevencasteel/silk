import type * as BABYLON from "@babylonjs/core";
import type { ServiceRegistry } from "../../core/engine/ServiceRegistry";
import { markGlow, readMeshMeta } from "../meshMeta";

/**
 * @deprecated INT: delete once WP3 (fauna) and WP7 (actors) tag their meshes
 * with `markGlow` (DEAD KEYS: LegacyGlowTagger).
 *
 * The glow layer now includes exactly the meshes with `metadata.glow`
 * (02 pillar 5). Until the factory owners land, this one-shot bridge writes
 * that metadata for today's glowing parts so the interim build keeps its
 * eyes, spikes and tether glow. It never touches a mesh whose metadata
 * already decides glow, and it switches itself off per domain as soon as the
 * owning WP's service is installed (WP3: attackGate, WP7: glyphAtlas).
 */
const ACTOR_PARTS = ["eye", "eyeL", "eyeR", "weaver_eye", "tether"];
const FAUNA_PARTS = ["spike", "head_spike", "spikeL", "spikeR", "ring", "stripL", "stripR", "hLineL", "hLineR", "heal_particle"];

function matches(name: string, parts: readonly string[]): boolean {
  for (let i = 0; i < parts.length; i++) {
    if (name.startsWith(parts[i])) return true;
  }
  return false;
}

export function installLegacyGlowTagger(scene: BABYLON.Scene, services: ServiceRegistry): void {
  const pending: BABYLON.AbstractMesh[] = [];
  // Installers run before every service is provided: decide on first use.
  let actors: boolean | null = null;
  let fauna = false;
  const added = scene.onNewMeshAddedObservable.add((m) => pending.push(m));
  const before = scene.onBeforeRenderObservable.add(() => {
    if (actors === null) {
      actors = !services.isProvided("glyphAtlas");
      fauna = !services.isProvided("attackGate");
      if (!actors && !fauna) {
        scene.onNewMeshAddedObservable.remove(added);
        scene.onBeforeRenderObservable.remove(before);
        pending.length = 0;
        return;
      }
    }
    if (pending.length === 0) return;
    for (let i = 0; i < pending.length; i++) {
      const m = pending[i];
      const meta = readMeshMeta(m);
      if (m.isDisposed() || (meta && ("glow" in meta || "noGlow" in meta))) continue;
      if ((actors && matches(m.name, ACTOR_PARTS)) || (fauna && matches(m.name, FAUNA_PARTS))) markGlow(m, 1);
    }
    pending.length = 0;
  });
}
