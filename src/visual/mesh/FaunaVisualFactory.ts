/**
 * Fauna meshes (02 §7.5–7.7, owner WP3): lantern mite (health bug), pillar
 * grub (wall bug) and climber (spike bug).
 *
 * Rules this file keeps:
 * - Colours come from palette tokens only (FAUNA_MATERIALS names them).
 * - Grub and lantern materials are shared per scene; climbers get one small
 *   material set per POOL slot (built once at init, never during play) so the
 *   disarm can lerp to ASH without touching the armed bugs.
 * - Danger direction is carried by geometry (barbs, sawtooth cones vs rounded
 *   rung pads), never by a red/green split. The lantern core stays HEAL.
 * - Signal meshes are tagged with `markGlow` / `markSignal` (07 §4.7); the
 *   legacy glow regex names (`spike*`, `ring*`, `eye*`) are kept as well.
 * - Node names WP7's LegJointAnimationSystem reads (`leg_joint_left_*`,
 *   `tibia_joint_*`) are unchanged.
 */
import * as BABYLON from "@babylonjs/core";
import { FAUNA_MATERIALS, PACING_RUNTIME } from "../../core/engine/ArenaConfig";
import { palLinear, palLinearScaled, SIGNAL_EMISSIVE, type PaletteToken } from "../../core/engine/Palette";
import { markGlow, markSignal, SignalRole } from "../meshMeta";
import { getQualityTier } from "../scene/QualityTier";

const M = FAUNA_MATERIALS;

export type { HealthBugVariant } from "../../core/ecs/components/hazards/HazardComponents";

export interface HealthBugVisual {
  root: BABYLON.TransformNode;
  rotors: BABYLON.TransformNode;
  /** Caged (barbed hemisphere) or plain. */
  setCaged(caged: boolean): void;
  /** Barb hemisphere direction, radians clockwise from up (0 = barbs facing up, π/2 = right). */
  setCageAngle(rad: number): void;
}

export interface WallBugVisual {
  root: BABYLON.TransformNode;
  leftSpikes: BABYLON.TransformNode;
  rightSpikes: BABYLON.TransformNode;
  leftSafety: BABYLON.TransformNode;
  rightSafety: BABYLON.TransformNode;
}

export interface SpikeBugVisual {
  root: BABYLON.TransformNode;
  spikes: BABYLON.TransformNode;
  legJoints: BABYLON.TransformNode[];
  setSide(side: "LEFT" | "RIGHT"): void;
  /** 02 §7.7 disarm presentation, `t` = seconds since disarm (< 0 = armed). Zero allocation. */
  applyDisarm(t: number): void;
  /** Bind an authored T17 shell (or null to keep the flat token). */
  setShellTexture(texture: BABYLON.BaseTexture | null, gain: number): void;
}

/** Linear colour scratch (never escapes this module). */
const SCRATCH_A = new BABYLON.Color3();
const SCRATCH_B = new BABYLON.Color3();

function pbr(
  scene: BABYLON.Scene,
  name: string,
  albedo: PaletteToken,
  roughness: number,
  metallic = 0
): BABYLON.PBRMaterial {
  const m = new BABYLON.PBRMaterial(name, scene);
  palLinear(albedo, m.albedoColor);
  m.roughness = roughness;
  m.metallic = metallic;
  return m;
}

function emissivePbr(scene: BABYLON.Scene, name: string, token: PaletteToken, intensity: number): BABYLON.PBRMaterial {
  const m = new BABYLON.PBRMaterial(name, scene);
  palLinear("CLIMBER_SHELL", m.albedoColor);
  palLinear(token, m.emissiveColor);
  m.emissiveIntensity = intensity;
  m.metallic = 0;
  m.roughness = 0.6;
  return m;
}

function unlit(scene: BABYLON.Scene, name: string, token: PaletteToken, intensity: number): BABYLON.StandardMaterial {
  const m = new BABYLON.StandardMaterial(name, scene);
  palLinearScaled(token, intensity, m.emissiveColor);
  palLinear("VOID", m.diffuseColor);
  m.specularColor.set(0, 0, 0);
  m.disableLighting = true;
  return m;
}

/** Merges `parts` into one mesh named `name` under `parent` (fewer draw calls); keeps metadata hooks. */
function merge(name: string, parts: BABYLON.Mesh[], parent: BABYLON.Node): BABYLON.Mesh {
  const merged = BABYLON.Mesh.MergeMeshes(parts, true, true, undefined, false, false);
  const mesh = merged ?? parts[0];
  mesh.name = name;
  mesh.parent = parent;
  mesh.isPickable = false;
  return mesh;
}

export class FaunaVisualFactory {
  /**
   * Materials shared by every bug of a kind, one set per scene. Spawning
   * compiles nothing new; fades use mesh.visibility.
   */
  private static sharedMaterials = new WeakMap<BABYLON.Scene, Map<string, BABYLON.Material>>();

  private static shared<T extends BABYLON.Material>(scene: BABYLON.Scene, key: string, create: () => T): T {
    let byKey = this.sharedMaterials.get(scene);
    if (!byKey) {
      byKey = new Map();
      this.sharedMaterials.set(scene, byKey);
      scene.onDisposeObservable.addOnce(() => this.sharedMaterials.delete(scene));
    }
    let mat = byKey.get(key) as T | undefined;
    if (!mat) {
      mat = create();
      byKey.set(key, mat);
    }
    return mat;
  }

  /** Shared materials other systems update in place (heal breathe, Signal Assist swap, T17 shell). */
  public static material<T extends BABYLON.Material>(scene: BABYLON.Scene, key: string): T | null {
    return (this.sharedMaterials.get(scene)?.get(key) as T | undefined) ?? null;
  }

  // -------------------------------------------------------------------------
  // Lantern mite (02 §7.5)
  // -------------------------------------------------------------------------

  public static buildHealthBug(id: number, scene: BABYLON.Scene): HealthBugVisual {
    const root = new BABYLON.TransformNode(`health_bug_root_${id}`, scene);
    const r = PACING_RUNTIME.LANTERN.RADIUS;
    const tier = getQualityTier();

    const glassMat = this.shared(scene, "hb_glass", () => {
      const m = pbr(scene, "lantern_glass", M.LANTERN_GLASS.albedo, M.LANTERN_GLASS.roughness);
      // LOW and HIGH both use the alpha path: true refraction needs an
      // environment the shaft does not have, and would read as a dark ball.
      m.alpha = tier.name === "high" ? 0.24 : M.LANTERN_GLASS.refraction.LOW.alpha;
      m.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      m.clearCoat.isEnabled = true;
      m.clearCoat.intensity = 1.0;
      m.clearCoat.roughness = 0.05;
      m.indexOfRefraction = M.LANTERN_GLASS.refraction.HIGH.ior;
      m.backFaceCulling = true;
      return m;
    });
    const coreMat = this.shared(scene, "hb_core", () => {
      const m = new BABYLON.PBRMaterial("lantern_core", scene);
      palLinear(M.LANTERN_CORE.emissive, m.albedoColor);
      palLinear(M.LANTERN_CORE.emissive, m.emissiveColor);
      m.emissiveIntensity = M.LANTERN_CORE.intensity;
      m.roughness = 0.4;
      m.metallic = 0;
      return m;
    });
    const plusMat = this.shared(scene, "hb_plus", () =>
      unlit(scene, "lantern_plus", M.LANTERN_CORE.plus.token, M.LANTERN_CORE.plus.intensity)
    );
    const steelMat = this.shared(scene, "hb_steel", () => pbr(scene, "lantern_steel", "STEEL", 0.5, 0.85));
    const barbTipMat = this.shared(scene, "hb_barb_tip", () =>
      emissivePbr(scene, "lantern_barb_tip", "DANGER", SIGNAL_EMISSIVE.DANGER * 0.8)
    );

    const glass = BABYLON.MeshBuilder.CreateSphere(`health_bug_glass_${id}`, { diameter: r * 2, segments: 20 }, scene);
    glass.material = glassMat;
    glass.parent = root;
    glass.isPickable = false;

    const core = BABYLON.MeshBuilder.CreateSphere(
      `health_bug_core_${id}`,
      { diameter: M.LANTERN_CORE.radius * 2, segments: 14 },
      scene
    );
    core.material = coreMat;
    core.parent = root;
    core.isPickable = false;
    markGlow(core, 1.0);
    markSignal(core, SignalRole.HEAL);

    // White "+" inside the glass, facing the camera (z−). Shape cue for HEAL (R: not hue alone).
    const plusH = BABYLON.MeshBuilder.CreateBox(`heal_plus_h_${id}`, { width: 0.78, height: 0.17, depth: 0.04 }, scene);
    const plusV = BABYLON.MeshBuilder.CreateBox(`heal_plus_v_${id}`, { width: 0.17, height: 0.78, depth: 0.04 }, scene);
    const plus = merge(`heal_plus_${id}`, [plusH, plusV], root);
    plus.position.set(0, 0, -M.LANTERN_CORE.radius - 0.06);
    plus.material = plusMat;
    markGlow(plus, 0.6);
    markSignal(plus, SignalRole.HEAL);

    // Lantern caps: a steel crown and foot read as "lantern" and frame the glass.
    const crown = BABYLON.MeshBuilder.CreateCylinder(
      `lantern_crown_${id}`,
      { height: 0.28, diameterTop: 0.7, diameterBottom: 1.25, tessellation: 12 },
      scene
    );
    crown.position.y = r - 0.05;
    const foot = BABYLON.MeshBuilder.CreateCylinder(
      `lantern_foot_${id}`,
      { height: 0.22, diameterTop: 1.05, diameterBottom: 0.55, tessellation: 12 },
      scene
    );
    foot.position.y = -r + 0.04;
    const caps = merge(`lantern_caps_${id}`, [crown, foot], root);
    caps.material = steelMat;

    const rotors = new BABYLON.TransformNode(`health_bug_rotors_${id}`, scene);
    rotors.parent = root;
    rotors.position.set(0, r + 0.32, 0);
    const stem = BABYLON.MeshBuilder.CreateCylinder(`rotor_stem_${id}`, { height: 0.4, diameter: 0.12 }, scene);
    stem.position.y = -0.12;
    const blade1 = BABYLON.MeshBuilder.CreateBox(`blade1_${id}`, { width: 2.4, height: 0.04, depth: 0.26 }, scene);
    const blade2 = BABYLON.MeshBuilder.CreateBox(`blade2_${id}`, { width: 0.26, height: 0.04, depth: 2.4 }, scene);
    const rotor = merge(`rotor_${id}`, [stem, blade1, blade2], rotors);
    rotor.material = steelMat;

    // Cage: three steel meridians + barbs on one hemisphere (direction by geometry only).
    const cage = new BABYLON.TransformNode(`lantern_cage_${id}`, scene);
    cage.parent = root;
    const meridians: BABYLON.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const ring = BABYLON.MeshBuilder.CreateTorus(
        `cage_ring_${id}_${i}`,
        { diameter: r * 2 + 0.12, thickness: 0.07, tessellation: 28 },
        scene
      );
      ring.rotation.set(Math.PI / 2, (i * Math.PI) / 3, 0);
      meridians.push(ring);
    }
    const equator = BABYLON.MeshBuilder.CreateTorus(
      `cage_eq_${id}`,
      { diameter: r * 2 + 0.16, thickness: 0.09, tessellation: 28 },
      scene
    );
    equator.rotation.x = Math.PI / 2;
    meridians.push(equator);
    const cageMesh = merge(`lantern_cage_mesh_${id}`, meridians, cage);
    cageMesh.material = steelMat;

    const barbs = new BABYLON.TransformNode(`lantern_barbs_${id}`, scene);
    barbs.parent = cage;
    const barbBases: BABYLON.Mesh[] = [];
    const barbTips: BABYLON.Mesh[] = [];
    const BARBS = 7;
    for (let s = 0; s < BARBS; s++) {
      // Fan across the upper hemisphere (−80°..+80° from straight up).
      const theta = -1.4 + (s / (BARBS - 1)) * 2.8;
      const dirX = Math.sin(theta);
      const dirY = Math.cos(theta);
      const base = BABYLON.MeshBuilder.CreateCylinder(
        `barb_base_${id}_${s}`,
        { height: 0.55, diameterTop: 0.16, diameterBottom: 0.3, tessellation: 6 },
        scene
      );
      base.position.set(dirX * (r + 0.24), dirY * (r + 0.24), 0);
      base.rotation.z = -theta;
      barbBases.push(base);
      const tip = BABYLON.MeshBuilder.CreateCylinder(
        `spike_barb_${id}_${s}`,
        { height: 0.5, diameterTop: 0, diameterBottom: 0.16, tessellation: 6 },
        scene
      );
      tip.position.set(dirX * (r + 0.76), dirY * (r + 0.76), 0);
      tip.rotation.z = -theta;
      barbTips.push(tip);
    }
    const barbBaseMesh = merge(`lantern_barb_base_${id}`, barbBases, barbs);
    barbBaseMesh.material = steelMat;
    const barbTipMesh = merge(`spike_lantern_${id}`, barbTips, barbs);
    barbTipMesh.material = barbTipMat;
    markGlow(barbTipMesh, 1.0);
    markSignal(barbTipMesh, SignalRole.DANGER);

    const visual: HealthBugVisual = {
      root,
      rotors,
      setCaged: (caged) => {
        cage.setEnabled(caged);
      },
      setCageAngle: (rad) => {
        // Babylon's +z rotation turns up toward −x on screen; barbs are laid out clockwise.
        cage.rotation.z = -rad;
      }
    };
    visual.setCaged(false);
    return visual;
  }

  // -------------------------------------------------------------------------
  // Pillar grub (02 §7.6): shared materials, sawtooth vs rounded rung pads
  // -------------------------------------------------------------------------

  public static buildWallBug(id: number, scene: BABYLON.Scene): WallBugVisual {
    const root = new BABYLON.TransformNode(`wall_bug_root_${id}`, scene);
    const H = PACING_RUNTIME.GRUB.HEIGHT;
    const bodyR = PACING_RUNTIME.GRUB.WIDTH * 0.5;

    const shellMat = this.shared(scene, "grub_shell", () => {
      const m = pbr(scene, "grub_shell", M.GRUB_SHELL.albedo, M.GRUB_SHELL.roughness);
      m.clearCoat.isEnabled = true;
      m.clearCoat.intensity = M.GRUB_SHELL.clearCoat;
      m.clearCoat.roughness = 0.25;
      return m;
    });
    const rungMat = this.shared(scene, "grub_rung", () => {
      const m = pbr(scene, "grub_rung", M.GRUB_RUNG.albedo, M.GRUB_RUNG.roughness);
      palLinear(M.GRUB_RUNG.emissive, m.emissiveColor);
      m.emissiveIntensity = M.GRUB_RUNG.intensity;
      return m;
    });
    const spikeBaseMat = this.shared(scene, "grub_spike_base", () => pbr(scene, "grub_spike_base", M.GRUB_SPIKE.base, 0.6));
    const spikeTipMat = this.shared(scene, "grub_spike_tip", () =>
      emissivePbr(scene, "grub_spike_tip", M.GRUB_SPIKE.tip, M.GRUB_SPIKE.tipEmissive)
    );
    const eyeMat = this.shared(scene, "grub_eye", () => unlit(scene, "grub_eye", "BROOD", 1.0));

    const body = BABYLON.MeshBuilder.CreateCapsule(
      `wall_bug_capsule_${id}`,
      { height: H, radius: bodyR, subdivisions: 2, tessellation: 16 },
      scene
    );
    body.material = shellMat;
    body.parent = root;
    body.isPickable = false;

    // Segmented carapace: overlapping plates down the body.
    const plates: BABYLON.Mesh[] = [];
    for (let i = 0; i < 7; i++) {
      const plate = BABYLON.MeshBuilder.CreateCylinder(
        `grub_plate_${id}_${i}`,
        { height: 0.46, diameterTop: bodyR * 2 + 0.04, diameterBottom: bodyR * 2 + 0.16, tessellation: 16 },
        scene
      );
      plate.position.y = -2.7 + i * 0.9;
      plates.push(plate);
    }
    merge(`grub_plates_${id}`, plates, root).material = shellMat;

    for (const ex of [-0.22, 0.22]) {
      const eye = BABYLON.MeshBuilder.CreateSphere(`eye_grub_${id}_${ex}`, { diameter: 0.17, segments: 8 }, scene);
      eye.position.set(ex, -H * 0.5 + 0.35, -bodyR + 0.06);
      eye.material = eyeMat;
      eye.parent = root;
      markGlow(eye, 0.8);
      markSignal(eye, SignalRole.BROOD);
    }

    const buildSpikes = (side: -1 | 1, node: BABYLON.TransformNode): void => {
      const bases: BABYLON.Mesh[] = [];
      const tips: BABYLON.Mesh[] = [];
      for (let s = 0; s < 11; s++) {
        const y = -3.0 + s * 0.6;
        const base = BABYLON.MeshBuilder.CreateCylinder(
          `grub_spike_base_${id}_${side}_${s}`,
          { height: 0.62, diameterTop: 0.14, diameterBottom: 0.38, tessellation: 6 },
          scene
        );
        base.position.set(side * (bodyR + 0.28), y, 0);
        base.rotation.z = -side * (Math.PI / 2);
        bases.push(base);
        const tip = BABYLON.MeshBuilder.CreateCylinder(
          `grub_spike_tip_${id}_${side}_${s}`,
          { height: 0.42, diameterTop: 0, diameterBottom: 0.14, tessellation: 6 },
          scene
        );
        tip.position.set(side * (bodyR + 0.79), y, 0);
        tip.rotation.z = -side * (Math.PI / 2);
        tips.push(tip);
      }
      merge(`grub_spike_bases_${id}_${side}`, bases, node).material = spikeBaseMat;
      const tipMesh = merge(side < 0 ? `spikeL_${id}` : `spikeR_${id}`, tips, node);
      tipMesh.material = spikeTipMat;
      markGlow(tipMesh, 1.0);
      markSignal(tipMesh, SignalRole.DANGER);
    };

    const buildPad = (side: -1 | 1, node: BABYLON.TransformNode): void => {
      // Rounded rib pad wrapped in horizontal RUNG silk rungs every 0.6 u (never barbed).
      const pad = BABYLON.MeshBuilder.CreateCapsule(
        `grub_pad_${id}_${side}`,
        { height: 6.6, radius: 0.16, subdivisions: 1, tessellation: 10 },
        scene
      );
      pad.position.set(side * (bodyR + 0.04), 0, 0);
      pad.parent = node;
      pad.material = shellMat;
      const rungs: BABYLON.Mesh[] = [];
      for (let h = 0; h < 11; h++) {
        const rung = BABYLON.MeshBuilder.CreateTorus(
          `grub_rung_${id}_${side}_${h}`,
          { diameter: 0.44, thickness: 0.1, tessellation: 12 },
          scene
        );
        rung.position.set(side * (bodyR + 0.06), -3.0 + h * 0.6, 0);
        rung.rotation.x = Math.PI / 2;
        rung.scaling.set(1, 1, 0.75);
        rungs.push(rung);
      }
      merge(`grub_rungs_${id}_${side}`, rungs, node).material = rungMat;
    };

    const leftSpikes = new BABYLON.TransformNode("left_spikes", scene);
    leftSpikes.parent = root;
    buildSpikes(-1, leftSpikes);
    const rightSpikes = new BABYLON.TransformNode("right_spikes", scene);
    rightSpikes.parent = root;
    buildSpikes(1, rightSpikes);
    const leftSafety = new BABYLON.TransformNode("left_safety", scene);
    leftSafety.parent = root;
    buildPad(-1, leftSafety);
    const rightSafety = new BABYLON.TransformNode("right_safety", scene);
    rightSafety.parent = root;
    buildPad(1, rightSafety);

    for (let leg = 0; leg < 4; leg++) {
      const legY = -2.0 + leg * 1.35;
      for (const side of [-1, 1] as const) {
        const tag = side < 0 ? "left" : "right";
        const joint = new BABYLON.TransformNode(`leg_joint_${tag}_${id}_${leg}`, scene);
        joint.position.set(side * 0.45, legY, 0.18);
        joint.parent = root;
        const coxa = BABYLON.MeshBuilder.CreateCylinder(
          `coxa_${tag}_${id}_${leg}`,
          { height: 0.7, diameterTop: 0.11, diameterBottom: 0.08, tessellation: 6 },
          scene
        );
        coxa.position.set(side * 0.35, 0, 0);
        coxa.rotation.z = -side * (Math.PI / 2);
        coxa.material = shellMat;
        coxa.parent = joint;
        const tibiaJoint = new BABYLON.TransformNode(`tibia_joint_${tag}_${id}_${leg}`, scene);
        tibiaJoint.position.set(side * 0.7, 0, 0);
        tibiaJoint.rotation.z = -side * (Math.PI / 4);
        tibiaJoint.parent = joint;
        const tibia = BABYLON.MeshBuilder.CreateCylinder(
          `tibia_${tag}_${id}_${leg}`,
          { height: 0.62, diameterTop: 0.08, diameterBottom: 0.03, tessellation: 6 },
          scene
        );
        tibia.position.set(0, -0.31, 0);
        tibia.material = shellMat;
        tibia.parent = tibiaJoint;
      }
    }

    return { root, leftSpikes, rightSpikes, leftSafety, rightSafety };
  }

  // -------------------------------------------------------------------------
  // Climber (02 §7.7): BROOD eyes, DANGER rings and tips, disarm to ASH
  // -------------------------------------------------------------------------

  /**
   * Builds a climber with spikes on its RIGHT side; a LEFT climber is the
   * same model mirrored through `body.scaling.x = -1` (see setSide).
   */
  public static buildSpikeBug(id: number, scene: BABYLON.Scene): SpikeBugVisual {
    const root = new BABYLON.TransformNode(`spike_bug_root_${id}`, scene);
    const body = new BABYLON.TransformNode(`spike_bug_body_${id}`, scene);
    body.parent = root;
    const H = PACING_RUNTIME.CLIMBER.HEIGHT;
    const bodyR = 0.52;

    // Per-slot (built once): the disarm lerps these without touching other climbers.
    const shellMat = pbr(scene, `climber_shell_${id}`, M.CLIMBER_SHELL.albedo, M.CLIMBER_SHELL.roughness);
    shellMat.clearCoat.isEnabled = true;
    shellMat.clearCoat.intensity = 0.35;
    shellMat.clearCoat.roughness = 0.3;
    const ringMat = emissivePbr(scene, `climber_ring_${id}`, M.CLIMBER_RING.emissive, M.CLIMBER_RING.intensity);
    const eyeMat = unlit(scene, `climber_eye_${id}`, M.CLIMBER_EYE.emissive, M.CLIMBER_EYE.intensity);
    const spikeBaseMat = this.shared(scene, "climber_spike_base", () =>
      pbr(scene, "climber_spike_base", M.GRUB_SPIKE.base, 0.6)
    );
    const spikeTipMat = this.shared(scene, "climber_spike_tip", () =>
      emissivePbr(scene, "climber_spike_tip", "DANGER", M.GRUB_SPIKE.tipEmissive)
    );

    const capsule = BABYLON.MeshBuilder.CreateCapsule(
      `spike_bug_capsule_${id}`,
      { height: H, radius: bodyR, subdivisions: 2, tessellation: 18 },
      scene
    );
    capsule.material = shellMat;
    capsule.parent = body;
    capsule.isPickable = false;

    const ringParts: BABYLON.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const ring = BABYLON.MeshBuilder.CreateTorus(
        `ring_climber_${id}_${i}`,
        { diameter: bodyR * 2 + 0.1, thickness: 0.1, tessellation: 16 },
        scene
      );
      ring.position.y = -1.8 + i * 1.2;
      ring.rotation.x = Math.PI / 2;
      ringParts.push(ring);
    }
    const rings = merge(`ring_climber_${id}`, ringParts, body);
    rings.material = ringMat;
    markGlow(rings, 1.0);
    markSignal(rings, SignalRole.DANGER);

    for (const ex of [-0.22, 0.22]) {
      const eye = BABYLON.MeshBuilder.CreateSphere(`eye_climber_${id}_${ex}`, { diameter: 0.17, segments: 8 }, scene);
      eye.position.set(ex, H * 0.5 - 0.45, -bodyR + 0.08);
      eye.material = eyeMat;
      eye.parent = body;
      markGlow(eye, 0.8);
      markSignal(eye, SignalRole.BROOD);
    }

    const spikes = new BABYLON.TransformNode(`spikes_${id}`, scene);
    spikes.parent = body;
    const bases: BABYLON.Mesh[] = [];
    const tips: BABYLON.Mesh[] = [];
    const spikeCount = 8;
    const spacing = (H / spikeCount) * 0.85;
    for (let s = 0; s < spikeCount; s++) {
      const y = -2.0 + s * spacing;
      const base = BABYLON.MeshBuilder.CreateCylinder(
        `climber_spike_base_${id}_${s}`,
        { height: 0.7, diameterTop: 0.12, diameterBottom: 0.34, tessellation: 6 },
        scene
      );
      base.position.set(bodyR + 0.3, y, 0);
      base.rotation.z = -Math.PI / 2;
      bases.push(base);
      const tip = BABYLON.MeshBuilder.CreateCylinder(
        `climber_spike_tip_${id}_${s}`,
        { height: 0.45, diameterTop: 0, diameterBottom: 0.12, tessellation: 6 },
        scene
      );
      tip.position.set(bodyR + 0.86, y, 0);
      tip.rotation.z = -Math.PI / 2;
      tips.push(tip);
    }
    const headBase = BABYLON.MeshBuilder.CreateCylinder(
      `climber_head_base_${id}`,
      { height: 0.75, diameterTop: 0.16, diameterBottom: 0.46, tessellation: 6 },
      scene
    );
    headBase.position.set(0, H * 0.5 + 0.2, 0);
    bases.push(headBase);
    const headTip = BABYLON.MeshBuilder.CreateCylinder(
      `climber_head_tip_${id}`,
      { height: 0.5, diameterTop: 0, diameterBottom: 0.16, tessellation: 6 },
      scene
    );
    headTip.position.set(0, H * 0.5 + 0.8, 0);
    tips.push(headTip);
    merge(`climber_spike_bases_${id}`, bases, spikes).material = spikeBaseMat;
    const tipMesh = merge(`spike_climber_${id}`, tips, spikes);
    tipMesh.material = spikeTipMat;
    markGlow(tipMesh, 1.0);
    markSignal(tipMesh, SignalRole.DANGER);

    const legJoints: BABYLON.TransformNode[] = [];
    for (let leg = 0; leg < 4; leg++) {
      const joint = new BABYLON.TransformNode(`leg_joint_${id}_${leg}`, scene);
      joint.position.set(-0.45, -1.6 + leg * 1.1, 0.15);
      joint.parent = body;
      legJoints.push(joint);
      const coxa = BABYLON.MeshBuilder.CreateCylinder(
        `coxa_${id}_${leg}`,
        { height: 0.65, diameterTop: 0.1, diameterBottom: 0.08, tessellation: 6 },
        scene
      );
      coxa.position.set(-0.3, 0, 0);
      coxa.rotation.z = -Math.PI / 2;
      coxa.material = shellMat;
      coxa.parent = joint;
      const tibiaJoint = new BABYLON.TransformNode(`tibia_joint_${id}_${leg}`, scene);
      tibiaJoint.position.set(-0.6, 0, 0);
      tibiaJoint.rotation.z = -Math.PI / 4;
      tibiaJoint.parent = joint;
      const tibia = BABYLON.MeshBuilder.CreateCylinder(
        `tibia_${id}_${leg}`,
        { height: 0.58, diameterTop: 0.08, diameterBottom: 0.03, tessellation: 6 },
        scene
      );
      tibia.position.set(0, -0.29, 0);
      tibia.material = shellMat;
      tibia.parent = tibiaJoint;
    }

    const D = PACING_RUNTIME.DISARM;
    let shellGain = 1;
    let lastT = Number.NaN;
    const applyDisarm = (t: number): void => {
      if (t === lastT) return;
      lastT = t;
      const ring01 = t < 0 ? 1 : Math.max(0, 1 - t / D.RING_FADE);
      const spike01 = t < 0 ? 1 : Math.max(0, 1 - t / D.SPIKE_RETRACT);
      const ash01 = t < 0 ? 0 : Math.min(1, t / D.ASH_LERP);
      const eye01 = t < 0 ? 0 : Math.min(1, t / D.EYE_DIM);
      ringMat.emissiveIntensity = M.CLIMBER_RING.intensity * ring01;
      spikes.scaling.set(Math.max(0.001, spike01), Math.max(0.001, spike01), 1);
      spikes.setEnabled(spike01 > 0.002);
      palLinear(M.CLIMBER_SHELL.albedo, SCRATCH_A);
      palLinear(M.CLIMBER_DISARMED.albedo, SCRATCH_B);
      BABYLON.Color3.LerpToRef(SCRATCH_A, SCRATCH_B, ash01, shellMat.albedoColor);
      shellMat.albedoColor.scaleToRef(shellGain, shellMat.albedoColor);
      const eyeK = M.CLIMBER_EYE.intensity + (M.CLIMBER_EYE.disarmedIntensity - M.CLIMBER_EYE.intensity) * eye01;
      palLinearScaled(M.CLIMBER_EYE.emissive, eyeK, eyeMat.emissiveColor);
    };
    applyDisarm(-1);

    return {
      root,
      spikes,
      legJoints,
      setSide: (side) => {
        body.scaling.x = side === "RIGHT" ? 1 : -1;
      },
      applyDisarm,
      setShellTexture: (texture, gain) => {
        shellMat.albedoTexture = texture;
        shellGain = texture ? gain : 1;
        lastT = Number.NaN;
        applyDisarm(-1);
      }
    };
  }
}
