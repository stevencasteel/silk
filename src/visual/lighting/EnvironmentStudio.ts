import * as BABYLON from "@babylonjs/core";
import { ENV_STUDIO } from "../../core/config/world";
import { palLinear, type PaletteToken } from "../../core/engine/Palette";

/** Layer used only by the studio meshes; the game camera never sees it. */
const STUDIO_LAYER = 0x10000000;

/**
 * Builds the image-based lighting for the scene without loading anything.
 *
 * A tiny invisible "photo studio" (a graded dome plus a few HDR softbox
 * strips in the game's palette) is captured once by a reflection probe, then
 * GGX-prefiltered so rough and glossy materials each get the right blur.
 * The result drives reflections on the silk, carapace and metal, and its
 * spherical harmonics drive ambient irradiance. The studio meshes are
 * disposed after capture, so it costs nothing per frame.
 */
export async function createStudioEnvironment(
  scene: BABYLON.Scene,
  size = 256
): Promise<BABYLON.BaseTexture | null> {
  const engine = scene.getEngine();
  const caps = engine.getCaps();
  const canFloat = caps.textureHalfFloatRender || caps.textureFloatRender;

  const meshes: BABYLON.Mesh[] = [];
  const materials: BABYLON.Material[] = [];

  // Unlit PBR keeps HDR values (StandardMaterial clamps emissive to 1), and
  // a disabled image-processing config keeps the capture linear and untonemapped.
  const linear = new BABYLON.ImageProcessingConfiguration();
  linear.isEnabled = false;
  const emissive = (name: string, color: BABYLON.Color3, albedo = BABYLON.Color3.Black()): BABYLON.PBRMaterial => {
    const m = new BABYLON.PBRMaterial(name, scene);
    m.unlit = true;
    m.albedoColor = albedo;
    m.emissiveColor = color;
    m.backFaceCulling = false;
    m.fogEnabled = false;
    m.imageProcessingConfiguration = linear;
    materials.push(m);
    return m;
  };

  // Graded dome (02 §8 ENV_STUDIO): VOID at the bottom → FAR_WALL at the top.
  const bottom = palLinear(ENV_STUDIO.DOME.bottom, { r: 0, g: 0, b: 0 });
  const top = palLinear(ENV_STUDIO.DOME.top, { r: 0, g: 0, b: 0 });
  const dome = BABYLON.MeshBuilder.CreateSphere(
    "studio_dome",
    { diameter: 100, segments: 32, sideOrientation: BABYLON.Mesh.BACKSIDE },
    scene
  );
  const positions = dome.getVerticesData(BABYLON.VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const t = Math.min(1, Math.max(0, positions[i + 1] / 100 + 0.5)); // 0 bottom .. 1 top
    colors.push(bottom.r + (top.r - bottom.r) * t, bottom.g + (top.g - bottom.g) * t, bottom.b + (top.b - bottom.b) * t, 1);
  }
  dome.setVerticesData(BABYLON.VertexBuffer.ColorKind, colors);
  // Unlit: albedo (white) times vertex colour is the output colour.
  dome.material = emissive("studio_dome_mat", BABYLON.Color3.Black(), BABYLON.Color3.White());
  dome.useVertexColors = true;
  meshes.push(dome);

  // Softboxes shape the highlights that slide across glossy surfaces. The
  // magenta kicker and the acid-green floor strip are gone (02 §8).
  const strip = (name: string, w: number, h: number, pos: BABYLON.Vector3, token: PaletteToken, hdr: number): void => {
    const p = BABYLON.MeshBuilder.CreatePlane(name, { width: w, height: h }, scene);
    p.position.copyFrom(pos);
    p.lookAt(BABYLON.Vector3.Zero());
    const c = palLinear(token, new BABYLON.Color3());
    p.material = emissive(`${name}_mat`, c.scaleInPlace(hdr));
    meshes.push(p);
  };
  const placement: Record<string, { w: number; h: number; pos: BABYLON.Vector3 }> = {
    TOP_LEFT: { w: 5, h: 22, pos: new BABYLON.Vector3(-26, 22, -14) },
    RIGHT: { w: 4, h: 26, pos: new BABYLON.Vector3(30, 4, -6) },
    TOP: { w: 26, h: 8, pos: new BABYLON.Vector3(0, 44, 6) },
    BACK: { w: 30, h: 6, pos: new BABYLON.Vector3(0, 12, 44) },
    LOW_FRONT: { w: 20, h: 6, pos: new BABYLON.Vector3(0, -18, -40) },
  };
  ENV_STUDIO.STRIPS.forEach((s, i) => {
    const at = placement[s.at];
    strip(`studio_strip_${i}`, at.w, at.h, at.pos, s.token, s.hdr);
  });

  for (const m of meshes) {
    m.layerMask = STUDIO_LAYER;
    m.isPickable = false;
  }

  const probe = new BABYLON.ReflectionProbe("studioProbe", size, scene, true, canFloat);
  probe.position.set(0, 0, 0);
  probe.refreshRate = BABYLON.RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
  for (const m of meshes) probe.renderList!.push(m);
  const cube = probe.cubeTexture;
  cube.gammaSpace = false;

  try {
    await new Promise<void>((resolve) => {
      cube.onAfterRenderObservable.addOnce(() => resolve());
      // Render the probe now rather than waiting for the game loop.
      cube.render();
      engine.flushFramebuffer?.();
      // Some drivers only resolve on the next frame; guard with a timeout.
      setTimeout(resolve, 500);
    });

    if (engine._features?.allowTexturePrefiltering) {
      const filtering = new BABYLON.HDRFiltering(engine, { hdrScale: 1, quality: 4096 });
      await filtering.prefilter(cube);
    }

    // Detach from the probe so disposing the studio keeps the texture alive.
    probe.renderList!.length = 0;
    scene.customRenderTargets = scene.customRenderTargets.filter((t) => t !== cube);
    const index = scene.reflectionProbes.indexOf(probe);
    if (index >= 0) scene.reflectionProbes.splice(index, 1);
    for (const m of meshes) m.dispose();
    for (const m of materials) m.dispose();
    return cube;
  } catch (err) {
    console.warn("[EnvironmentStudio] Capture failed; continuing without IBL.", err);
    for (const m of meshes) m.dispose();
    for (const m of materials) m.dispose();
    probe.dispose();
    return null;
  }
}
