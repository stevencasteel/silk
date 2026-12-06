import * as BABYLON from "@babylonjs/core";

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

  // Graded dome: violet floor bounce, near-black walls, a cool zenith.
  const dome = BABYLON.MeshBuilder.CreateSphere(
    "studio_dome",
    { diameter: 100, segments: 32, sideOrientation: BABYLON.Mesh.BACKSIDE },
    scene
  );
  const positions = dome.getVerticesData(BABYLON.VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1] / 50; // -1 bottom .. 1 top
    const z = positions[i + 2] / 50;
    const ground = Math.max(0, -y);
    const sky = Math.max(0, y);
    const behind = Math.max(0, z) * 0.35;
    colors.push(
      0.012 + ground * 0.16 + sky * 0.05 + behind * 0.04,
      0.01 + ground * 0.035 + sky * 0.075 + behind * 0.05,
      0.025 + ground * 0.3 + sky * 0.14 + behind * 0.09,
      1
    );
  }
  dome.setVerticesData(BABYLON.VertexBuffer.ColorKind, colors);
  // Unlit: albedo (white) times vertex colour is the output colour.
  dome.material = emissive("studio_dome_mat", BABYLON.Color3.Black(), BABYLON.Color3.White());
  dome.useVertexColors = true;
  meshes.push(dome);

  // Softboxes: shape the highlights that slide across glossy surfaces.
  const strip = (
    name: string,
    w: number,
    h: number,
    pos: BABYLON.Vector3,
    color: BABYLON.Color3
  ): void => {
    const p = BABYLON.MeshBuilder.CreatePlane(name, { width: w, height: h }, scene);
    p.position.copyFrom(pos);
    p.lookAt(BABYLON.Vector3.Zero());
    p.material = emissive(`${name}_mat`, color);
    meshes.push(p);
  };
  // Tall cool key strip, front-left (matches the key light's direction).
  strip("studio_key", 4, 26, new BABYLON.Vector3(-24, 14, -26), new BABYLON.Color3(2.6, 2.55, 2.8));
  // Magenta-violet kicker, front-right.
  strip("studio_kick", 3, 20, new BABYLON.Vector3(28, 2, -18), new BABYLON.Color3(1.8, 0.4, 2.1));
  // Overhead panel: the warm "hatch" at the top of the shaft.
  strip("studio_top", 26, 10, new BABYLON.Vector3(0, 42, 4), new BABYLON.Color3(3.6, 3.0, 2.4));
  // Cyan back-rim strips, behind the subject.
  strip("studio_rim_l", 3, 36, new BABYLON.Vector3(-14, 6, 40), new BABYLON.Color3(0.6, 2.6, 3.4));
  strip("studio_rim_r", 3, 36, new BABYLON.Vector3(16, 6, 40), new BABYLON.Color3(0.6, 2.6, 3.4));
  // Acid-green floor glow that echoes the HUD.
  strip("studio_floor", 30, 8, new BABYLON.Vector3(0, -40, -6), new BABYLON.Color3(0.3, 1.4, 0.45));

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
