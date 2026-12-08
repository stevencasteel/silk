/**
 * Player cocoon: "spun silk, a living thing" (02 §7.1). Owner: WP7.
 *
 * - Spindle-shaped silk shell (PEARL, sheen, anisotropy along the wrap,
 *   PEARL × 0.08 inner candle emissive) with a RimPlugin whose colour the
 *   dressing system drives from `POWER_VISUALS[attackReadout.power]`.
 * - Exactly three wound bands, seeded from SILK_SEED (no Math.random), tilted
 *   ±8°, replacing the old 30 random tori.
 * - A silk knot at the crown where the thread ties on.
 * - The ARC strike trail (05 §7.6): 0.5 u, ~0.12 s, emissive 3.5, glow.
 *
 * Textures: a neutral procedural weave is generated once (works with
 * `public/textures/` empty); the dressing system swaps in authored T09 via
 * `services.textures` when present (02 D19 tint rule either way).
 *
 * The signature is frozen (EntityAssembler is WP1's).
 */
import * as BABYLON from "@babylonjs/core";
import { applyProceduralTextures, removeMeshFromShadows } from "../../core/utils/EngineUtils";
import { ProceduralTextureGenerator } from "../scene/ProceduralTextureGenerator";
import { ACTOR_MATERIALS, ACTOR_TEXTURE, COCOON_SHAPE } from "../../core/config/actors";
import { SIGNAL_EMISSIVE, palLinear, palLinearScaled } from "../../core/engine/Palette";
import { SeededRng } from "../../core/utils/SeededRng";
import { markGlow, markSignal, SignalRole } from "../meshMeta";
import { RimPlugin } from "../materials/RimPlugin";

/** What the dressing system needs, cached on `pMesh.metadata.cocoon` (no per-frame lookups). */
export interface CocoonParts {
  shellMat: BABYLON.PBRMaterial;
  bandMat: BABYLON.PBRMaterial;
  shellRim: RimPlugin;
  bandRim: RimPlugin;
  trail: BABYLON.TrailMesh;
  trailMat: BABYLON.PBRMaterial;
  shell: BABYLON.Mesh;
}

const SILK = ACTOR_MATERIALS.PLAYER_SILK;

export async function createPlayerVisualMesh(
  scene: BABYLON.Scene,
  height: number,
  radius: number,
  subdivisions: number
): Promise<BABYLON.Mesh> {
  const pMesh = BABYLON.MeshBuilder.CreateCapsule("playerVisual", { height, radius, subdivisions }, scene);
  await decoratePlayerSilkVisual(scene, pMesh, height, radius);
  return pMesh;
}

function tintFor(mat: BABYLON.PBRMaterial): void {
  palLinear(SILK.albedo, mat.albedoColor);
  mat.albedoColor.scaleInPlace(1 / ACTOR_TEXTURE.PROC_NEUTRAL_LUMA);
}

function silkMaterial(name: string, scene: BABYLON.Scene, anisoDir: BABYLON.Vector2): BABYLON.PBRMaterial {
  const mat = new BABYLON.PBRMaterial(name, scene);
  tintFor(mat);
  // ORM texture carries metal/roughness; scalars stay 1 (multipliers).
  mat.metallic = 1;
  mat.roughness = 1;
  mat.sheen.isEnabled = true;
  palLinear(SILK.sheen.token, mat.sheen.color);
  mat.sheen.intensity = SILK.sheen.intensity;
  mat.sheen.roughness = SILK.sheen.roughness;
  mat.sheen.albedoScaling = SILK.sheen.albedoScaling;
  mat.anisotropy.isEnabled = true;
  mat.anisotropy.intensity = SILK.anisotropy.intensity;
  mat.anisotropy.direction.copyFrom(anisoDir);
  palLinearScaled(SILK.emissive.token, SIGNAL_EMISSIVE.PLAYER_BASE, mat.emissiveColor);
  mat.enableSpecularAntiAliasing = true;
  mat.forceIrradianceInFragment = true;
  return mat;
}

/** Spindle taper: radius × (1 − (1 − TAPER) |t|^BULGE_POW), t = y / half height. */
function taperSpindle(mesh: BABYLON.Mesh, halfH: number): void {
  const pos = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  const idx = mesh.getIndices();
  if (!pos || !idx) return;
  for (let i = 0; i < pos.length; i += 3) {
    const t = Math.min(1, Math.abs(pos[i + 1]) / halfH);
    const k = 1 - (1 - COCOON_SHAPE.TAPER) * Math.pow(t, COCOON_SHAPE.BULGE_POW);
    pos[i] *= k;
    pos[i + 2] *= k;
  }
  const normals: number[] = [];
  BABYLON.VertexData.ComputeNormals(pos, idx, normals);
  mesh.setVerticesData(BABYLON.VertexBuffer.PositionKind, pos);
  mesh.setVerticesData(BABYLON.VertexBuffer.NormalKind, normals);
}

export async function decoratePlayerSilkVisual(
  scene: BABYLON.Scene,
  pMesh: BABYLON.Mesh,
  height: number,
  radius: number
): Promise<void> {
  pMesh.isVisible = false;
  const old = pMesh.getChildMeshes();
  for (let i = 0; i < old.length; i++) old[i].dispose();
  removeMeshFromShadows(pMesh, scene);

  const shellMat = silkMaterial("playerSilkMat", scene, new BABYLON.Vector2(1, 0));
  const bandMat = silkMaterial("playerBandMat", scene, new BABYLON.Vector2(1, 0));
  // Bands are the freshest silk: a touch brighter and glossier than the shell.
  bandMat.sheen.intensity = Math.min(1, SILK.sheen.intensity * 1.3);

  const gen = new ProceduralTextureGenerator();
  const neutral = BABYLON.Color3.White();
  await Promise.all([
    applyProceduralTextures(gen, "wp7SilkWeave", scene, shellMat, {
      resolution: 512, noiseScale: 40, bumpStrength: 2.6, baseColor: neutral,
      roughnessMin: SILK.roughness - 0.05, roughnessMax: SILK.roughness + 0.1, metallic: SILK.metallic,
      ridgeStrength: 0.22, ridgeScale: 2.4, ridgeDirectionX: 1, ridgeDirectionY: 0.12, colorVariation: 0.08
    }),
    applyProceduralTextures(gen, "wp7SilkBand", scene, bandMat, {
      resolution: 256, noiseScale: 30, bumpStrength: 2.2, baseColor: neutral,
      roughnessMin: SILK.roughness - 0.1, roughnessMax: SILK.roughness, metallic: SILK.metallic,
      ridgeStrength: 0.3, ridgeScale: 3.2, ridgeDirectionX: 1, ridgeDirectionY: 0, colorVariation: 0.05
    })
  ]);

  const shellRim = new RimPlugin(shellMat);
  shellRim.power = SILK.rim.power;
  const bandRim = new RimPlugin(bandMat);
  bandRim.power = SILK.rim.power;

  // ---- shell -----------------------------------------------------------------
  const shell = BABYLON.MeshBuilder.CreateCapsule(
    "player_cocoon_shell",
    { height: height * 0.96, radius: radius * 1.02, subdivisions: 6, tessellation: 24, capSubdivisions: 8 },
    scene
  );
  taperSpindle(shell, height * 0.48);
  shell.material = shellMat;
  shell.parent = pMesh;
  markGlow(shell, SILK.glow);
  markSignal(shell, SignalRole.PLAYER);

  // ---- three seeded wound bands (02 §7.1) ----------------------------------------
  const rng = new SeededRng().fork("cocoon-bands");
  const halfH = height * 0.48;
  const tilt = (COCOON_SHAPE.BAND_TILT_DEG * Math.PI) / 180;
  for (let i = 0; i < SILK.woundBands.count; i++) {
    const at = SILK.woundBands.at[i];
    const y = (at - 0.5) * 2 * halfH;
    const t = Math.min(1, Math.abs(y) / halfH);
    const r = radius * 1.02 * (1 - (1 - COCOON_SHAPE.TAPER) * Math.pow(t, COCOON_SHAPE.BULGE_POW));
    const band = BABYLON.MeshBuilder.CreateTorus(
      `player_wound_band_${i}`,
      { diameter: r * 2 * COCOON_SHAPE.BAND_PUFF, thickness: SILK.woundBands.radius * 2, tessellation: 32 },
      scene
    );
    band.position.set(0, y, 0);
    const axis = rng.range(0, Math.PI * 2);
    const amount = rng.jitter(tilt);
    band.rotation.set(Math.cos(axis) * amount, rng.range(0, Math.PI), Math.sin(axis) * amount);
    band.material = bandMat;
    band.parent = pMesh;
    markGlow(band, SILK.glow);
  }

  // ---- crown knot (where the thread ties on) -------------------------------------
  const knot = BABYLON.MeshBuilder.CreateSphere(
    "player_knot",
    { diameterX: COCOON_SHAPE.KNOT_R * 2.4, diameterY: COCOON_SHAPE.KNOT_R * 1.8, diameterZ: COCOON_SHAPE.KNOT_R * 2.4, segments: 10 },
    scene
  );
  knot.position.set(0, halfH * (1 - 0.05), 0);
  knot.material = bandMat;
  knot.parent = pMesh;

  // ---- ARC strike trail (05 §7.6) -------------------------------------------------
  const trail = new BABYLON.TrailMesh("playerTrail", pMesh, scene, COCOON_SHAPE.TRAIL.DIAMETER, COCOON_SHAPE.TRAIL.SEGMENTS, true);
  const trailMat = new BABYLON.PBRMaterial("playerTrailMat", scene);
  trailMat.albedoColor.set(0, 0, 0);
  trailMat.metallic = 0;
  trailMat.roughness = 1;
  palLinear("ARC", trailMat.emissiveColor);
  trailMat.emissiveIntensity = COCOON_SHAPE.TRAIL.EMISSIVE;
  trailMat.disableLighting = true;
  trailMat.alpha = 0;
  trailMat.backFaceCulling = false;
  trail.material = trailMat;
  trail.isPickable = false;
  markGlow(trail, 1);

  const children = pMesh.getChildMeshes();
  for (let i = 0; i < children.length; i++) children[i].receiveShadows = true;

  const parts: CocoonParts = { shellMat, bandMat, shellRim, bandRim, trail, trailMat, shell };
  if (!pMesh.metadata || typeof pMesh.metadata !== "object") pMesh.metadata = {};
  pMesh.metadata.trailMesh = trail;
  pMesh.metadata.cocoon = parts;
}

/** Cached cocoon parts on the player root (null before the factory ran). */
export function cocoonPartsOf(node: BABYLON.Node | null): CocoonParts | null {
  const meta = node?.metadata as { cocoon?: CocoonParts } | null | undefined;
  return meta?.cocoon ?? null;
}
