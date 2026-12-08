/**
 * The Weaver: "lacquered chitin, an ancient machine-animal" (02 §7.3).
 * Owner: WP7.
 *
 * - Chitin: CHITIN albedo (D19 tint over a neutral procedural texture, or the
 *   authored T06 when present), metallic 0 / roughness 0.45, clear-coat
 *   1.0 / 0.08 / IOR 1.5, iridescence 0.6 / IOR 1.3 / 260–380 nm (the range
 *   `?debug=matlab` verifies). No body emissive: the silhouette is carried by
 *   value against the Halo and the rig's MERCURY rim.
 * - WeaverChitinPlugin on the body: hourglass sigil (abdomen), vein filigree
 *   and the 3-level crack network opened per phase. RimPlugin on every chitin
 *   material: PEARL_RIM hit rims and the MERCURY thrust rim (never whole-body
 *   white).
 * - 8 legs as 3-segment 10-sided tapered tubes (femur `coxa_*`, `tibia_*`,
 *   metatarsus) with CHITIN_JOINT bands; unlit tarsi (no foot glow);
 *   chelicerae with fangs; pedipalps; spinneret.
 * - 8-eye cluster: 2 anterior median eyes at 0.5 u, 6 at 0.3 u.
 *
 * Node names `weaver_abdomen`, `leg_root_*`, `coxa_*`, `tibia_*` are a
 * contract (WP1 tip helpers, LegJointAnimationSystem). The signature of
 * `createWeaverVisualMesh` is frozen (EntityAssembler is WP1's).
 */
import * as BABYLON from "@babylonjs/core";
import { applyProceduralTextures, removeMeshFromShadows } from "../../core/utils/EngineUtils";
import { ProceduralTextureGenerator } from "../scene/ProceduralTextureGenerator";
import { ACTOR_MATERIALS, ACTOR_TEXTURE, WEAVER_EYES, WEAVER_SHAPE } from "../../core/config/actors";
import { palLinear } from "../../core/engine/Palette";
import { markGlow, markSignal, SignalRole } from "../meshMeta";
import { getQualityTier } from "../scene/QualityTier";
import { RimPlugin } from "../materials/RimPlugin";
import { WeaverChitinPlugin } from "../weaver/WeaverChitinPlugin";
import { EyeIrisPlugin } from "../weaver/WeaverEyes";

const CHITIN = ACTOR_MATERIALS.WEAVER_CHITIN;
const EYE = ACTOR_MATERIALS.WEAVER_EYE;

/** Cached on `wMesh.metadata.weaver` for the dressing system (no per-frame lookups). */
export interface WeaverParts {
  /** Every chitin material (body + legs), for tint, iridescence and rims. */
  chitinMats: BABYLON.PBRMaterial[];
  rims: RimPlugin[];
  /** Body materials that carry sigil / veins / cracks. */
  chitinFx: WeaverChitinPlugin[];
  /** Iridescent materials (EXPOSED scales intensity ×0.3). */
  iridMats: BABYLON.PBRMaterial[];
  eyeMat: BABYLON.PBRMaterial;
  eyes: BABYLON.Mesh[];
  abdomen: BABYLON.Mesh;
  cephalothorax: BABYLON.Mesh;
  head: BABYLON.Mesh;
  legRoots: BABYLON.TransformNode[];
}

interface LegPose {
  hipX: number;
  hipY: number;
  kneeX: number;
  kneeY: number;
  footX: number;
  footY: number;
  coxaWidth: number;
  tibiaWidth: number;
}

const LEG_POSES: readonly LegPose[] = [
  { hipX: 0.38, hipY: 0.32, kneeX: 0.96, kneeY: 0.86, footX: 1.7, footY: 1.02, coxaWidth: 0.15, tibiaWidth: 0.062 },
  { hipX: 0.5, hipY: 0.1, kneeX: 1.2, kneeY: 0.42, footX: 1.95, footY: 0.26, coxaWidth: 0.16, tibiaWidth: 0.066 },
  { hipX: 0.5, hipY: -0.12, kneeX: 1.2, kneeY: -0.1, footX: 1.92, footY: -0.52, coxaWidth: 0.155, tibiaWidth: 0.064 },
  { hipX: 0.36, hipY: -0.34, kneeX: 0.96, kneeY: -0.5, footX: 1.68, footY: -1.08, coxaWidth: 0.14, tibiaWidth: 0.058 }
];

function angleFromLocalY(dx: number, dy: number): number {
  return Math.atan2(-dx, dy);
}

function tint(mat: BABYLON.PBRMaterial, token: "CHITIN" | "CHITIN_JOINT"): void {
  palLinear(token, mat.albedoColor);
  mat.albedoColor.scaleInPlace(1 / ACTOR_TEXTURE.PROC_NEUTRAL_LUMA);
}

function chitinMaterial(name: string, scene: BABYLON.Scene, iridescent: boolean): BABYLON.PBRMaterial {
  const mat = new BABYLON.PBRMaterial(name, scene);
  tint(mat, "CHITIN");
  mat.metallic = 1; // ORM texture carries metal (0) and roughness (0.45 ± 0.15)
  mat.roughness = 1;
  mat.clearCoat.isEnabled = true;
  mat.clearCoat.intensity = CHITIN.clearCoat.intensity;
  mat.clearCoat.roughness = CHITIN.clearCoat.roughness;
  mat.clearCoat.indexOfRefraction = CHITIN.clearCoat.ior;
  // 02 §18: iridescence is HIGH tier only (clear-coat kept on LOW).
  if (iridescent && getQualityTier().name !== "low") {
    mat.iridescence.isEnabled = true;
    mat.iridescence.intensity = CHITIN.iridescence.intensity;
    mat.iridescence.indexOfRefraction = CHITIN.iridescence.ior;
    mat.iridescence.minimumThickness = CHITIN.iridescence.minNm;
    mat.iridescence.maximumThickness = CHITIN.iridescence.maxNm;
  }
  mat.emissiveColor.set(0, 0, 0);
  mat.enableSpecularAntiAliasing = true;
  mat.forceIrradianceInFragment = true;
  return mat;
}

function legSegment(
  scene: BABYLON.Scene,
  name: string,
  length: number,
  dTop: number,
  dBottom: number,
  material: BABYLON.Material
): BABYLON.Mesh {
  const seg = BABYLON.MeshBuilder.CreateCylinder(
    name,
    { height: length, diameterTop: dTop, diameterBottom: dBottom, tessellation: WEAVER_SHAPE.LEG_SIDES, subdivisions: 2 },
    scene
  );
  seg.bakeTransformIntoVertices(BABYLON.Matrix.Translation(0, length / 2, 0));
  seg.material = material;
  return seg;
}

function jointBand(scene: BABYLON.Scene, name: string, diameter: number, width: number, mat: BABYLON.Material): BABYLON.Mesh {
  const band = BABYLON.MeshBuilder.CreateCylinder(name, { height: width, diameter, tessellation: WEAVER_SHAPE.LEG_SIDES }, scene);
  band.material = mat;
  return band;
}

/** Tapered tube through 3 points (chelicerae, pedipalps). */
function limb(
  scene: BABYLON.Scene,
  name: string,
  a: BABYLON.Vector3,
  b: BABYLON.Vector3,
  c: BABYLON.Vector3,
  r0: number,
  r1: number,
  mat: BABYLON.Material
): BABYLON.Mesh {
  const path: BABYLON.Vector3[] = [];
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    path.push(
      new BABYLON.Vector3(
        u * u * a.x + 2 * u * t * b.x + t * t * c.x,
        u * u * a.y + 2 * u * t * b.y + t * t * c.y,
        u * u * a.z + 2 * u * t * b.z + t * t * c.z
      )
    );
  }
  const tube = BABYLON.MeshBuilder.CreateTube(
    name,
    { path, radiusFunction: (i: number) => r0 + (r1 - r0) * (i / n), tessellation: 10, cap: BABYLON.Mesh.CAP_ALL },
    scene
  );
  tube.material = mat;
  return tube;
}

function deformCone(mesh: BABYLON.Mesh, halfY: number): void {
  const positions = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  if (!positions || !indices) return;
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1];
    if (y >= 0) continue;
    const ny = y / halfY;
    const rs = Math.sqrt(Math.max(0, 1 - ny * ny));
    if (rs > 0.05) {
      const k = Math.min((1 + ny) / rs, 4);
      positions[i] *= k;
      positions[i + 2] *= k;
    } else {
      positions[i] = 0;
      positions[i + 2] = 0;
    }
  }
  const normals: number[] = [];
  BABYLON.VertexData.ComputeNormals(positions, indices, normals);
  mesh.setVerticesData(BABYLON.VertexBuffer.PositionKind, positions);
  mesh.setVerticesData(BABYLON.VertexBuffer.NormalKind, normals);
}

export async function createWeaverVisualMesh(
  scene: BABYLON.Scene,
  radius: number,
  subdivisions: number,
  registerShadowCaster?: (mesh: BABYLON.AbstractMesh) => void
): Promise<BABYLON.Mesh> {
  // Invisible root (bounds/picking); every visible part is a child.
  const wMesh = BABYLON.MeshBuilder.CreateIcoSphere("weaverVisual", { radius, subdivisions }, scene);
  await decorateWeaverVisual(scene, wMesh, radius, registerShadowCaster);
  return wMesh;
}

export async function decorateWeaverVisual(
  scene: BABYLON.Scene,
  wMesh: BABYLON.Mesh,
  radius: number,
  registerShadowCaster?: (mesh: BABYLON.AbstractMesh) => void
): Promise<void> {
  wMesh.isVisible = false;
  const old = wMesh.getChildren();
  for (let i = 0; i < old.length; i++) old[i].dispose();
  removeMeshFromShadows(wMesh, scene);

  const R = radius;
  const shellMat = chitinMaterial("weaverChitinMat", scene, true);
  const abdomenMat = chitinMaterial("weaverAbdomenMat", scene, true);
  const legMat = chitinMaterial("weaverLegMat", scene, false);
  const jointMat = new BABYLON.PBRMaterial("weaverJointMat", scene);
  tint(jointMat, "CHITIN_JOINT");
  jointMat.metallic = 0;
  jointMat.roughness = 0.6;
  jointMat.albedoColor.scaleInPlace(ACTOR_TEXTURE.PROC_NEUTRAL_LUMA); // untextured: plain token
  const fangMat = new BABYLON.PBRMaterial("weaverFangMat", scene);
  palLinear(CHITIN.jointToken, fangMat.albedoColor);
  fangMat.metallic = 0;
  fangMat.roughness = 0.2;
  fangMat.clearCoat.isEnabled = true;
  fangMat.clearCoat.intensity = 1;
  fangMat.clearCoat.roughness = 0.05;

  const gen = new ProceduralTextureGenerator();
  const neutral = BABYLON.Color3.White();
  const shellTex = {
    resolution: 512, noiseScale: 18, bumpStrength: 1.7, baseColor: neutral,
    roughnessMin: CHITIN.roughness - CHITIN.roughnessNrRange, roughnessMax: CHITIN.roughness + CHITIN.roughnessNrRange,
    metallic: CHITIN.metallic, ridgeStrength: 0.14, ridgeScale: 0.54, ridgeDirectionX: 0.25, ridgeDirectionY: 1, colorVariation: 0.12
  };
  await Promise.all([
    applyProceduralTextures(gen, "wp7Chitin", scene, shellMat, shellTex),
    applyProceduralTextures(gen, "wp7Chitin", scene, abdomenMat, shellTex),
    applyProceduralTextures(gen, "wp7ChitinLeg", scene, legMat, {
      resolution: 256, noiseScale: 26, bumpStrength: 1.5, baseColor: neutral,
      roughnessMin: CHITIN.roughness - CHITIN.roughnessNrRange, roughnessMax: CHITIN.roughness + CHITIN.roughnessNrRange,
      metallic: CHITIN.metallic, ridgeStrength: 0.22, ridgeScale: 1.15, ridgeDirectionX: 0.08, ridgeDirectionY: 1, colorVariation: 0.1
    })
  ]);

  const rims: RimPlugin[] = [];
  const chitinMats = [shellMat, abdomenMat, legMat];
  for (let i = 0; i < chitinMats.length; i++) {
    const rim = new RimPlugin(chitinMats[i]);
    rim.power = 2.4;
    rims.push(rim);
  }
  const shellFx = new WeaverChitinPlugin(shellMat, { sigil: false, invRadius: 1 / R, seed: 0 });
  const abdomenFx = new WeaverChitinPlugin(abdomenMat, { sigil: true, invRadius: 1 / R, seed: 3.7 });

  // ---- body ------------------------------------------------------------------
  const abdomen = BABYLON.MeshBuilder.CreateSphere(
    "weaver_abdomen",
    { diameterX: R * 1.38, diameterY: R * 1.55, diameterZ: R * 0.64, segments: 32 },
    scene
  );
  abdomen.position.set(0, -R * 0.42, -R * 0.035);
  deformCone(abdomen, R * 0.75);
  abdomen.material = abdomenMat;
  abdomen.parent = wMesh;
  markGlow(abdomen, 0.6);
  markSignal(abdomen, SignalRole.BROOD);

  const spinneret = BABYLON.MeshBuilder.CreateCylinder(
    "weaver_spinneret",
    { height: R * WEAVER_SHAPE.SPINNERET_LEN, diameterTop: R * WEAVER_SHAPE.SPINNERET_R * 2, diameterBottom: R * WEAVER_SHAPE.SPINNERET_R * 0.6, tessellation: 10 },
    scene
  );
  spinneret.position.set(0, -R * 0.42 - R * 0.775 + R * WEAVER_SHAPE.SPINNERET_LEN * 0.35, -R * 0.035);
  spinneret.material = jointMat;
  spinneret.parent = wMesh;

  const cephalothorax = BABYLON.MeshBuilder.CreateSphere(
    "weaver_cephalothorax",
    { diameterX: R * 1.06, diameterY: R * 0.84, diameterZ: R * 0.5, segments: 24 },
    scene
  );
  cephalothorax.position.set(0, R * 0.08, -R * 0.055);
  cephalothorax.material = shellMat;
  cephalothorax.parent = wMesh;

  const pedicel = BABYLON.MeshBuilder.CreateCylinder("weaver_pedicel", { height: R * 0.2, diameter: R * 0.22, tessellation: 12 }, scene);
  pedicel.position.set(0, -R * 0.3, -R * 0.04);
  pedicel.material = jointMat;
  pedicel.parent = wMesh;

  const head = BABYLON.MeshBuilder.CreateSphere(
    "weaver_head",
    { diameterX: R * 0.76, diameterY: R * 0.48, diameterZ: R * 0.45, segments: 24 },
    scene
  );
  head.position.set(0, R * 0.42, -R * 0.08);
  head.material = shellMat;
  head.parent = wMesh;

  // ---- eyes: 2 AME (0.5 u) + 6 secondary (0.3 u), on the head's front face ------
  const eyeMat = new BABYLON.PBRMaterial("weaverEyeMat", scene);
  palLinear(EYE.albedo, eyeMat.albedoColor);
  eyeMat.albedoColor.scaleInPlace(0.25);
  eyeMat.metallic = 0;
  eyeMat.roughness = 0.08;
  eyeMat.clearCoat.isEnabled = true;
  eyeMat.clearCoat.intensity = EYE.clearCoat.intensity;
  eyeMat.clearCoat.roughness = EYE.clearCoat.roughness;
  new EyeIrisPlugin(eyeMat);

  const a = R * 0.38;
  const b = R * 0.24;
  const c = R * 0.225;
  // (x, y) in world units on the head's face; r = eye radius. Pairs are adjacent (open in pairs).
  const eyeLayout: ReadonlyArray<readonly [number, number, number]> = [
    [-0.52, 0.02, WEAVER_EYES.AME_R], [0.52, 0.02, WEAVER_EYES.AME_R],
    [-0.38, 0.62, WEAVER_EYES.SECONDARY_R], [0.38, 0.62, WEAVER_EYES.SECONDARY_R],
    [-1.08, 0.14, WEAVER_EYES.SECONDARY_R], [1.08, 0.14, WEAVER_EYES.SECONDARY_R],
    [-0.98, 0.58, WEAVER_EYES.SECONDARY_R], [0.98, 0.58, WEAVER_EYES.SECONDARY_R]
  ];
  const eyes: BABYLON.Mesh[] = [];
  for (let i = 0; i < eyeLayout.length; i++) {
    const [ex, ey, er] = eyeLayout[i];
    const q = Math.max(0, 1 - (ex * ex) / (a * a) - (ey * ey) / (b * b));
    const ez = -Math.sqrt(q) * c;
    let nx = ex / (a * a);
    let ny = ey / (b * b);
    let nz = ez / (c * c);
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const eye = BABYLON.MeshBuilder.CreateSphere(`weaver_eye_${i}`, { diameter: er * 2, segments: 16 }, scene);
    const recess = er * 0.42;
    eye.position.set(ex - nx * recess, ey - ny * recess, ez - nz * recess);
    eye.material = eyeMat;
    eye.parent = head;
    markGlow(eye, 1);
    markSignal(eye, SignalRole.BROOD);
    eyes.push(eye);
  }

  // ---- chelicerae + fangs, pedipalps (head-local) ----------------------------------
  const cl = R * WEAVER_SHAPE.CHELICERA_LEN;
  const cr = R * WEAVER_SHAPE.CHELICERA_R;
  const pl = R * WEAVER_SHAPE.PALP_LEN;
  const pr = R * WEAVER_SHAPE.PALP_R;
  for (let s = -1; s <= 1; s += 2) {
    const ch = limb(
      scene,
      `weaver_chelicera_${s}`,
      new BABYLON.Vector3(s * 0.42, -b * 0.55, -c * 0.6),
      new BABYLON.Vector3(s * 0.46, -b * 0.55 - cl * 0.55, -c * 0.95),
      new BABYLON.Vector3(s * 0.36, -b * 0.55 - cl, -c * 0.85),
      cr,
      cr * 0.7,
      legMat
    );
    ch.parent = head;
    const fang = BABYLON.MeshBuilder.CreateCylinder(
      `weaver_fang_${s}`,
      { height: R * WEAVER_SHAPE.FANG_LEN, diameterTop: 0, diameterBottom: cr * 1.1, tessellation: 8 },
      scene
    );
    fang.position.set(s * 0.3, -b * 0.55 - cl - R * WEAVER_SHAPE.FANG_LEN * 0.35, -c * 0.85);
    fang.rotation.set(Math.PI, 0, s * 0.55);
    fang.material = fangMat;
    fang.parent = head;

    const palp = limb(
      scene,
      `weaver_pedipalp_${s}`,
      new BABYLON.Vector3(s * a * 0.72, -b * 0.4, -c * 0.4),
      new BABYLON.Vector3(s * (a * 0.72 + pl * 0.5), -b * 0.4 - pl * 0.35, -c * 0.7),
      new BABYLON.Vector3(s * (a * 0.72 + pl * 0.35), -b * 0.4 - pl, -c * 0.82),
      pr,
      pr * 0.75,
      legMat
    );
    palp.parent = head;
  }

  // ---- legs: femur (coxa_*), tibia (tibia_*), metatarsus; joint bands; unlit tarsi ----
  const legRoots: BABYLON.TransformNode[] = [];
  const m = WEAVER_SHAPE.META_FRAC;
  for (let side = 0; side < 2; side++) {
    const sideSign = side === 0 ? -1 : 1;
    for (let l = 0; l < LEG_POSES.length; l++) {
      const pose = LEG_POSES[l];
      const hipX = sideSign * pose.hipX * R;
      const hipY = pose.hipY * R;
      const kneeX = sideSign * pose.kneeX * R;
      const kneeY = pose.kneeY * R;
      const footX = sideSign * pose.footX * R;
      const footY = pose.footY * R;

      const legRoot = new BABYLON.TransformNode(`leg_root_${sideSign}_${l}`, scene);
      legRoot.parent = wMesh;
      legRoot.position.set(hipX, hipY, R * -0.15);

      const cdx = kneeX - hipX;
      const cdy = kneeY - hipY;
      const coxaLength = Math.sqrt(cdx * cdx + cdy * cdy);
      const coxaW = pose.coxaWidth * R;
      const coxa = legSegment(scene, `coxa_${sideSign}_${l}`, coxaLength, coxaW * 0.82, coxaW * 1.2, legMat);
      coxa.rotation.z = angleFromLocalY(cdx, cdy);
      coxa.rotation.x = -0.4;
      coxa.parent = legRoot;
      const knee = jointBand(scene, `weaver_joint_k_${sideSign}_${l}`, coxaW * 0.95, R * WEAVER_SHAPE.JOINT_BAND_W, jointMat);
      knee.position.set(0, coxaLength, 0);
      knee.parent = coxa;

      // Chord from knee to foot = tibia + bent metatarsus (03-segment leg).
      const tdx = footX - kneeX;
      const tdy = footY - kneeY;
      const chord = Math.sqrt(tdx * tdx + tdy * tdy);
      const bend = -sideSign * WEAVER_SHAPE.META_BEND;
      const cx = -Math.sin(bend) * m;
      const cy = 1 + Math.cos(bend) * m;
      const unit = Math.sqrt(cx * cx + cy * cy);
      const tibiaLength = chord / unit;
      const metaLength = tibiaLength * m;
      const chordOffset = angleFromLocalY(cx, cy);
      const tibW = pose.tibiaWidth * R;

      const tibia = legSegment(scene, `tibia_${sideSign}_${l}`, tibiaLength, tibW * 0.9, coxaW * 0.78, legMat);
      tibia.position.set(0, coxaLength, 0);
      tibia.rotation.z = angleFromLocalY(tdx, tdy) - coxa.rotation.z - chordOffset;
      tibia.rotation.x = 0.9;
      tibia.parent = coxa;
      const ankle = jointBand(scene, `weaver_joint_a_${sideSign}_${l}`, tibW * 1.05, R * WEAVER_SHAPE.JOINT_BAND_W * 0.78, jointMat);
      ankle.position.set(0, tibiaLength, 0);
      ankle.parent = tibia;

      const meta = legSegment(scene, `weaver_meta_${sideSign}_${l}`, metaLength, tibW * WEAVER_SHAPE.LEG_TAPER, tibW * 0.92, legMat);
      meta.position.set(0, tibiaLength, 0);
      meta.rotation.z = bend;
      meta.parent = tibia;
      const tarsus = BABYLON.MeshBuilder.CreateCylinder(
        `weaver_tarsus_${sideSign}_${l}`,
        { height: R * 0.09, diameterTop: 0, diameterBottom: tibW * WEAVER_SHAPE.LEG_TAPER, tessellation: 8 },
        scene
      );
      tarsus.position.set(0, metaLength + R * 0.045, 0);
      tarsus.material = jointMat;
      tarsus.parent = meta;

      legRoot.metadata = {
        sideSign,
        index: l,
        baseRootZ: 0,
        basePositionZ: legRoot.position.z,
        coxaLength,
        tibiaLength: chord,
        chordOffset,
        baseFootLocal: new BABYLON.Vector3(footX - hipX, footY - hipY, 0)
      };
      coxa.metadata = { baseRotationZ: coxa.rotation.z, baseRotationX: coxa.rotation.x };
      tibia.metadata = { baseRotationZ: tibia.rotation.z, baseRotationX: tibia.rotation.x, chordOffset };
      legRoots.push(legRoot);
    }
  }

  const children = wMesh.getChildMeshes();
  for (let i = 0; i < children.length; i++) {
    const mesh = children[i];
    if (mesh.name.startsWith("weaver_eye")) {
      mesh.receiveShadows = false;
    } else {
      mesh.receiveShadows = true;
      if (registerShadowCaster) registerShadowCaster(mesh);
    }
  }

  const parts: WeaverParts = {
    chitinMats,
    rims,
    chitinFx: [shellFx, abdomenFx],
    iridMats: [shellMat, abdomenMat],
    eyeMat,
    eyes,
    abdomen,
    cephalothorax,
    head,
    legRoots
  };
  if (!wMesh.metadata || typeof wMesh.metadata !== "object") wMesh.metadata = {};
  wMesh.metadata.weaver = parts;
  // Invalidate any caches built against a previous decoration.
  delete wMesh.metadata.cachedParts;
  delete wMesh.metadata.cachedBodyParts;
}

/** Cached Weaver parts on the root (null before the factory ran). */
export function weaverPartsOf(node: BABYLON.Node | null): WeaverParts | null {
  const meta = node?.metadata as { weaver?: WeaverParts } | null | undefined;
  return meta?.weaver ?? null;
}
