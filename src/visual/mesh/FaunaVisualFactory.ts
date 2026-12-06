import * as BABYLON from "@babylonjs/core";
import { VISUAL_JUICE_CONFIG } from "../../core/engine/ArenaConfig";

export class FaunaVisualFactory {
  /**
   * Materials shared by every bug of a kind, one set per scene. Bugs never
   * mutate their materials (fades use mesh.visibility), so pooled bugs can
   * share them and spawning compiles nothing new.
   */
  private static sharedMaterials = new WeakMap<BABYLON.Scene, Map<string, BABYLON.Material>>();

  private static shared<T extends BABYLON.Material>(
    scene: BABYLON.Scene,
    key: string,
    create: () => T
  ): T {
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

  /**
   * Builds one health bug that can wear every variant. Spikes are laid out
   * for SPIKED_TOP; other variants rotate the spike ring and the core.
   */
  public static buildHealthBug(id: number, scene: BABYLON.Scene): HealthBugVisual {
    const root = new BABYLON.TransformNode(`health_bug_root_${id}`, scene);

    const glassMat = this.shared(scene, "hb_glass", () => {
      const m = new BABYLON.PBRMaterial("health_bug_glass_mat", scene);
      m.metallic = 0.0;
      m.roughness = 0.04;
      m.alpha = 0.28;
      m.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      m.albedoColor = new BABYLON.Color3(0.85, 0.95, 1.0);
      m.clearCoat.isEnabled = true;
      m.clearCoat.intensity = 1.0;
      m.clearCoat.roughness = 0.02;
      // Fresnel-driven opacity: edges read as glass, centre stays clear.
      m.subSurface.isRefractionEnabled = false;
      m.indexOfRefraction = 1.45;
      return m;
    });

    const greenColor = new BABYLON.Color3(0.0, 1.0, 0.05);
    const spikeColor = VISUAL_JUICE_CONFIG.WALL_BUG_COLORS.SPIKE_RED;

    const coreNormalMat = this.shared(scene, "hb_core_normal", () => {
      const m = new BABYLON.PBRMaterial("health_bug_core_normal", scene);
      m.roughness = 0.15;
      m.metallic = 0.02;
      m.albedoColor = greenColor.clone();
      m.emissiveColor = greenColor.scale(1.5);
      return m;
    });

    const coreSpikedMat = this.shared(scene, "hb_core_spiked", () => {
      const res = 128;
      const tex = new BABYLON.DynamicTexture("health_bug_core_split", res, scene, true);
      const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
      ctx.fillStyle = `rgb(${Math.floor(spikeColor.r * 255)}, ${Math.floor(spikeColor.g * 255)}, ${Math.floor(spikeColor.b * 255)})`;
      ctx.fillRect(0, 0, res, res / 2);
      ctx.fillStyle = "rgb(0, 255, 13)";
      ctx.fillRect(0, res / 2, res, res / 2);
      tex.update();
      const m = new BABYLON.PBRMaterial("health_bug_core_spiked", scene);
      m.roughness = 0.15;
      m.metallic = 0.02;
      m.albedoTexture = tex;
      m.emissiveTexture = tex;
      m.emissiveColor = new BABYLON.Color3(1, 1, 1);
      return m;
    });

    const metalMat = this.shared(scene, "hb_metal", () => {
      const m = new BABYLON.PBRMaterial("health_bug_metal_mat", scene);
      m.metallic = 0.95;
      m.roughness = 0.18;
      m.albedoColor = new BABYLON.Color3(0.5, 0.53, 0.58);
      return m;
    });

    const spikeMat = this.shared(scene, "hb_spike", () => {
      const m = new BABYLON.PBRMaterial("health_bug_spike_mat", scene);
      m.albedoColor = new BABYLON.Color3(0.02, 0.0, 0.0);
      m.emissiveColor = new BABYLON.Color3(spikeColor.r, spikeColor.g, spikeColor.b);
      m.metallic = 0.0;
      m.roughness = 0.6;
      return m;
    });

    const glass = BABYLON.MeshBuilder.CreateSphere(
      `health_bug_glass_${id}`,
      { diameter: 4.0, segments: 20 },
      scene
    );
    glass.material = glassMat;
    glass.parent = root;

    const core = BABYLON.MeshBuilder.CreateSphere(
      `health_bug_core_${id}`,
      { diameter: 2.5, segments: 16 },
      scene
    );
    core.material = coreNormalMat;
    core.parent = root;
    core.rotationQuaternion = BABYLON.Quaternion.Identity();

    const rotors = new BABYLON.TransformNode(`health_bug_rotors_${id}`, scene);
    rotors.parent = root;
    rotors.position.set(0, 2.2, 0);

    const stem = BABYLON.MeshBuilder.CreateCylinder(
      `rotor_stem_${id}`,
      { height: 0.55, diameter: 0.2 },
      scene
    );
    stem.position.set(0, -0.25, 0);
    stem.material = metalMat;
    stem.parent = rotors;

    const blade1 = BABYLON.MeshBuilder.CreateBox(
      `blade1_${id}`,
      { width: 3.25, height: 0.05, depth: 0.375 },
      scene
    );
    blade1.material = metalMat;
    blade1.parent = rotors;

    const blade2 = BABYLON.MeshBuilder.CreateBox(
      `blade2_${id}`,
      { width: 0.375, height: 0.05, depth: 3.25 },
      scene
    );
    blade2.material = metalMat;
    blade2.parent = rotors;

    const spikes = new BABYLON.TransformNode(`spikes_container_${id}`, scene);
    spikes.parent = root;
    const spikeCount = 11;
    const baseDist = 2.1;
    const spikeProto = BABYLON.MeshBuilder.CreateCylinder(
      `spike_${id}_0`,
      { height: 1.8, diameterTop: 0.0, diameterBottom: 0.75, tessellation: 6 },
      scene
    );
    spikeProto.material = spikeMat;
    for (let s = 0; s < spikeCount; s++) {
      const theta = -Math.PI / 2 + (s / (spikeCount - 1)) * Math.PI;
      const spike = s === 0 ? spikeProto : spikeProto.clone(`spike_${id}_${s}`);
      spike.parent = spikes;
      spike.position.set(Math.sin(theta) * baseDist, Math.cos(theta) * baseDist, 0);
      spike.rotation.z = -theta;
    }

    const visual: HealthBugVisual = {
      root,
      rotors,
      setVariant: (variant) => {
        if (variant === "NORMAL") {
          core.material = coreNormalMat;
          core.rotationQuaternion!.set(0, 0, 0, 1);
          spikes.setEnabled(false);
          return;
        }
        core.material = coreSpikedMat;
        spikes.setEnabled(true);
        const coreAngle = HEALTH_BUG_CORE_ANGLE[variant];
        BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, coreAngle, core.rotationQuaternion!);
        spikes.rotation.z = HEALTH_BUG_SPIKE_ANGLE[variant];
      }
    };
    visual.setVariant("NORMAL");
    return visual;
  }

  public static buildWallBug(
    id: number,
    scene: BABYLON.Scene,
    bugMaterial: BABYLON.Material,
    eyeMaterial: BABYLON.Material
  ): BABYLON.TransformNode {
    const bugRoot = new BABYLON.TransformNode(`wall_bug_root_${id}`, scene);

    const capsule = BABYLON.MeshBuilder.CreateCapsule(
      `wall_bug_capsule_${id}`,
      { height: 7.2, radius: 0.58, subdivisions: 2 },
      scene
    );
    capsule.material = bugMaterial;
    capsule.parent = bugRoot;

    const stripeMat = new BABYLON.PBRMaterial(`wallBugStripeMat_${id}`, scene);
    const stripeColor = VISUAL_JUICE_CONFIG.WALL_BUG_COLORS.BLUE_STRIPE;
    stripeMat.albedoColor = new BABYLON.Color3(0.0, 0.0, 0.0);
    stripeMat.emissiveColor = new BABYLON.Color3(stripeColor.r, stripeColor.g, stripeColor.b);
    stripeMat.metallic = 0.0;
    stripeMat.roughness = 1.0;

    for (let i = 0; i < 5; i++) {
      const ring = BABYLON.MeshBuilder.CreateTorus(
        `ring_${id}_${i}`,
        { diameter: 1.22, thickness: 0.11, tessellation: 10 },
        scene
      );
      ring.position.y = -2.6 + i * 1.3;
      ring.rotation.x = Math.PI / 2;
      ring.material = stripeMat;
      ring.parent = bugRoot;
    }

    const eyeL = BABYLON.MeshBuilder.CreateSphere(`eyeL_${id}`, { diameter: 0.18 }, scene);
    eyeL.position.set(-0.25, -3.1, -0.42);
    eyeL.material = eyeMaterial;
    eyeL.parent = bugRoot;

    const eyeR = BABYLON.MeshBuilder.CreateSphere(`eyeR_${id}`, { diameter: 0.18 }, scene);
    eyeR.position.set(0.25, -3.1, -0.42);
    eyeR.material = eyeMaterial;
    eyeR.parent = bugRoot;

    const spikeMat = new BABYLON.PBRMaterial(`wallBugSpikeMat_${id}`, scene);
    const spikeColor = VISUAL_JUICE_CONFIG.WALL_BUG_COLORS.SPIKE_RED;
    spikeMat.albedoColor = new BABYLON.Color3(0.0, 0.0, 0.0);
    spikeMat.emissiveColor = new BABYLON.Color3(spikeColor.r, spikeColor.g, spikeColor.b);
    spikeMat.metallic = 0.0;
    spikeMat.roughness = 1.0;

    const leftSpikes = new BABYLON.TransformNode("left_spikes", scene);
    leftSpikes.parent = bugRoot;

    const rightSpikes = new BABYLON.TransformNode("right_spikes", scene);
    rightSpikes.parent = bugRoot;

    for (let s = 0; s < 11; s++) {
      const spikeY = -3.0 + s * 0.6;

      const spikeL = BABYLON.MeshBuilder.CreateCylinder(
        `spikeL_${id}_${s}`,
        {
          height: 1.1,
          diameterTop: 0.0,
          diameterBottom: 0.38,
          tessellation: 6
        },
        scene
      );
      spikeL.position.set(-0.95, spikeY, 0);
      spikeL.rotation.z = Math.PI / 2;
      spikeL.material = spikeMat;
      spikeL.parent = leftSpikes;

      const spikeR = BABYLON.MeshBuilder.CreateCylinder(
        `spikeR_${id}_${s}`,
        {
          height: 1.1,
          diameterTop: 0.0,
          diameterBottom: 0.38,
          tessellation: 6
        },
        scene
      );
      spikeR.position.set(0.95, spikeY, 0);
      spikeR.rotation.z = -Math.PI / 2;
      spikeR.material = spikeMat;
      spikeR.parent = rightSpikes;
    }

    const leftSafety = new BABYLON.TransformNode("left_safety", scene);
    leftSafety.parent = bugRoot;

    const rightSafety = new BABYLON.TransformNode("right_safety", scene);
    rightSafety.parent = bugRoot;

    const stripL = BABYLON.MeshBuilder.CreateBox(
      `stripL_${id}`,
      {
        width: 0.12,
        height: 6.2,
        depth: 0.3
      },
      scene
    );
    stripL.position.set(-0.59, 0, 0);
    stripL.material = stripeMat;
    stripL.parent = leftSafety;

    // Add horizontal lines to left safety side
    for (let h = 0; h < 6; h++) {
      const hLineL = BABYLON.MeshBuilder.CreateBox(
        `hLineL_${id}_${h}`,
        {
          width: 0.35,
          height: 0.06,
          depth: 0.32
        },
        scene
      );
      hLineL.position.set(-0.59, -2.5 + h * 1.0, 0);
      hLineL.material = stripeMat;
      hLineL.parent = leftSafety;
    }

    const stripR = BABYLON.MeshBuilder.CreateBox(
      `stripR_${id}`,
      {
        width: 0.12,
        height: 6.2,
        depth: 0.3
      },
      scene
    );
    stripR.position.set(0.59, 0, 0);
    stripR.material = stripeMat;
    stripR.parent = rightSafety;

    // Add horizontal lines to right safety side
    for (let h = 0; h < 6; h++) {
      const hLineR = BABYLON.MeshBuilder.CreateBox(
        `hLineR_${id}_${h}`,
        {
          width: 0.35,
          height: 0.06,
          depth: 0.32
        },
        scene
      );
      hLineR.position.set(0.59, -2.5 + h * 1.0, 0);
      hLineR.material = stripeMat;
      hLineR.parent = rightSafety;
    }

    for (let leg = 0; leg < 4; leg++) {
      const legY = -2.0 + leg * 1.35;

      const jointL = new BABYLON.TransformNode(`leg_joint_left_${id}_${leg}`, scene);
      jointL.position.set(-0.45, legY, 0);
      jointL.parent = bugRoot;

      const coxaL = BABYLON.MeshBuilder.CreateCylinder(
        `coxaL_${id}_${leg}`,
        { height: 0.7, diameterTop: 0.11, diameterBottom: 0.08, tessellation: 6 },
        scene
      );
      coxaL.position.set(-0.35, 0, 0);
      coxaL.rotation.z = Math.PI / 2;
      coxaL.material = bugMaterial;
      coxaL.parent = jointL;

      const tibiaJointL = new BABYLON.TransformNode(`tibia_joint_left_${id}_${leg}`, scene);
      tibiaJointL.position.set(-0.7, 0, 0);
      tibiaJointL.rotation.z = Math.PI / 4;
      tibiaJointL.parent = jointL;

      const tibiaL = BABYLON.MeshBuilder.CreateCylinder(
        `tibiaL_${id}_${leg}`,
        { height: 0.6, diameterTop: 0.08, diameterBottom: 0.05, tessellation: 6 },
        scene
      );
      tibiaL.position.set(0, -0.3, 0);
      tibiaL.material = bugMaterial;
      tibiaL.parent = tibiaJointL;

      const footL = BABYLON.MeshBuilder.CreateSphere(
        `footL_${id}_${leg}`,
        { diameterX: 0.14, diameterY: 0.18, diameterZ: 0.14 },
        scene
      );
      footL.position.set(0, -0.6, 0);
      footL.material = eyeMaterial;
      footL.parent = tibiaJointL;

      const jointR = new BABYLON.TransformNode(`leg_joint_right_${id}_${leg}`, scene);
      jointR.position.set(0.45, legY, 0);
      jointR.parent = bugRoot;

      const coxaR = BABYLON.MeshBuilder.CreateCylinder(
        `coxaR_${id}_${leg}`,
        { height: 0.7, diameterTop: 0.11, diameterBottom: 0.08, tessellation: 6 },
        scene
      );
      coxaR.position.set(0.35, 0, 0);
      coxaR.rotation.z = -Math.PI / 2;
      coxaR.material = bugMaterial;
      coxaR.parent = jointR;

      const tibiaJointR = new BABYLON.TransformNode(`tibia_joint_right_${id}_${leg}`, scene);
      tibiaJointR.position.set(0.7, 0, 0);
      tibiaJointR.rotation.z = -Math.PI / 4;
      tibiaJointR.parent = jointR;

      const tibiaR = BABYLON.MeshBuilder.CreateCylinder(
        `tibiaR_${id}_${leg}`,
        { height: 0.6, diameterTop: 0.08, diameterBottom: 0.05, tessellation: 6 },
        scene
      );
      tibiaR.position.set(0, -0.3, 0);
      tibiaR.material = bugMaterial;
      tibiaR.parent = tibiaJointR;

      const footR = BABYLON.MeshBuilder.CreateSphere(
        `footR_${id}_${leg}`,
        { diameterX: 0.14, diameterY: 0.18, diameterZ: 0.14 },
        scene
      );
      footR.position.set(0, -0.6, 0);
      footR.material = eyeMaterial;
      footR.parent = tibiaJointR;
    }

    return bugRoot;
  }

  /**
   * Builds a spike bug with spikes on its RIGHT side. A LEFT bug is the same
   * model mirrored through `body.scaling.x = -1` (see setSide), so one pooled
   * bug serves both walls.
   */
  public static buildSpikeBug(id: number, scene: BABYLON.Scene): SpikeBugVisual {
    const root = new BABYLON.TransformNode(`spike_bug_root_${id}`, scene);
    const body = new BABYLON.TransformNode(`spike_bug_body_${id}`, scene);
    body.parent = root;

    const carapaceMat = this.shared(scene, "sb_carapace", () => {
      const m = new BABYLON.PBRMaterial("spikeBugCarapace", scene);
      m.metallic = 0.9;
      m.roughness = 0.22;
      m.albedoColor = new BABYLON.Color3(0.05, 0.05, 0.07);
      m.clearCoat.isEnabled = true;
      m.clearCoat.intensity = 0.6;
      m.clearCoat.roughness = 0.08;
      return m;
    });
    const eyeMat = this.shared(scene, "sb_eye", () => {
      const m = new BABYLON.StandardMaterial("spikeBugEyes", scene);
      m.emissiveColor = new BABYLON.Color3(0.0, 0.95, 0.25);
      m.disableLighting = true;
      return m;
    });
    const stripeMat = this.shared(scene, "sb_stripe", () => {
      const m = new BABYLON.PBRMaterial("spikeBugStripeMat", scene);
      m.albedoColor = new BABYLON.Color3(0.0, 0.0, 0.0);
      m.emissiveColor = new BABYLON.Color3(0.95, 0.12, 0.12);
      m.metallic = 0.0;
      m.roughness = 1.0;
      return m;
    });
    const spikeMat = this.shared(scene, "sb_spike", () => {
      const m = new BABYLON.PBRMaterial("spikeBugSpikeMat", scene);
      m.albedoColor = new BABYLON.Color3(0.02, 0.0, 0.0);
      m.emissiveColor = new BABYLON.Color3(0.95, 0.05, 0.05);
      m.metallic = 0.0;
      m.roughness = 0.6;
      return m;
    });

    const bodyHeight = 5.5;
    const bodyRadius = 0.52;
    const capsule = BABYLON.MeshBuilder.CreateCapsule(
      `spike_bug_capsule_${id}`,
      { height: bodyHeight, radius: bodyRadius, subdivisions: 2, tessellation: 20 },
      scene
    );
    capsule.material = carapaceMat;
    capsule.parent = body;

    for (let i = 0; i < 4; i++) {
      const ring = BABYLON.MeshBuilder.CreateTorus(
        `ring_${id}_${i}`,
        { diameter: bodyRadius * 2 + 0.1, thickness: 0.1, tessellation: 16 },
        scene
      );
      ring.position.y = -1.8 + i * 1.2;
      ring.rotation.x = Math.PI / 2;
      ring.material = stripeMat;
      ring.parent = body;
    }

    for (const ex of [-0.25, 0.25]) {
      const eye = BABYLON.MeshBuilder.CreateSphere(`eye_${id}_${ex}`, { diameter: 0.18 }, scene);
      eye.position.set(ex, 2.3, -0.38);
      eye.material = eyeMat;
      eye.parent = body;
    }

    const spikes = new BABYLON.TransformNode(`spikes_${id}`, scene);
    spikes.parent = body;
    const spikeCount = 8;
    const spikeSpacing = bodyHeight / spikeCount;
    for (let s = 0; s < spikeCount; s++) {
      const spike = BABYLON.MeshBuilder.CreateCylinder(
        `spike_${id}_${s}`,
        { height: 1.2, diameterTop: 0.0, diameterBottom: 0.35, tessellation: 6 },
        scene
      );
      spike.material = spikeMat;
      spike.parent = spikes;
      spike.position.set(0.85, -2.0 + s * spikeSpacing * 0.85, 0);
      spike.rotation.z = -Math.PI / 2;
    }
    const headSpike = BABYLON.MeshBuilder.CreateCylinder(
      `head_spike_${id}`,
      { height: 1.3, diameterTop: 0.0, diameterBottom: 0.48, tessellation: 6 },
      scene
    );
    headSpike.material = spikeMat;
    headSpike.position.set(0, 2.75, 0);
    headSpike.parent = spikes;

    const legJoints: BABYLON.TransformNode[] = [];
    for (let leg = 0; leg < 4; leg++) {
      const joint = new BABYLON.TransformNode(`leg_joint_${id}_${leg}`, scene);
      joint.position.set(-0.45, -1.6 + leg * 1.1, 0);
      joint.parent = body;
      legJoints.push(joint);

      const coxa = BABYLON.MeshBuilder.CreateCylinder(
        `coxa_${id}_${leg}`,
        { height: 0.65, diameterTop: 0.1, diameterBottom: 0.08, tessellation: 6 },
        scene
      );
      coxa.position.set(-0.3, 0, 0);
      coxa.rotation.z = -Math.PI / 2;
      coxa.material = carapaceMat;
      coxa.parent = joint;

      const tibiaJoint = new BABYLON.TransformNode(`tibia_joint_${id}_${leg}`, scene);
      tibiaJoint.position.set(-0.6, 0, 0);
      tibiaJoint.rotation.z = -Math.PI / 4;
      tibiaJoint.parent = joint;

      const tibia = BABYLON.MeshBuilder.CreateCylinder(
        `tibia_${id}_${leg}`,
        { height: 0.55, diameterTop: 0.08, diameterBottom: 0.05, tessellation: 6 },
        scene
      );
      tibia.position.set(0, -0.25, 0);
      tibia.material = carapaceMat;
      tibia.parent = tibiaJoint;

      const foot = BABYLON.MeshBuilder.CreateSphere(
        `foot_${id}_${leg}`,
        { diameterX: 0.12, diameterY: 0.16, diameterZ: 0.12 },
        scene
      );
      foot.position.set(0, -0.5, 0);
      foot.material = eyeMat;
      foot.parent = tibiaJoint;
    }

    return {
      root,
      spikes,
      legJoints,
      setSide: (side) => {
        body.scaling.x = side === "RIGHT" ? 1 : -1;
      }
    };
  }
}

export type HealthBugVariant =
  | "NORMAL"
  | "SPIKED_TOP"
  | "SPIKED_RIGHT"
  | "SPIKED_BOTTOM"
  | "SPIKED_LEFT";

type SpikedVariant = Exclude<HealthBugVariant, "NORMAL">;

const HEALTH_BUG_CORE_ANGLE: Record<SpikedVariant, number> = {
  SPIKED_TOP: Math.PI,
  SPIKED_BOTTOM: 0,
  SPIKED_LEFT: -Math.PI / 2,
  SPIKED_RIGHT: Math.PI / 2
};

const HEALTH_BUG_SPIKE_ANGLE: Record<SpikedVariant, number> = {
  SPIKED_TOP: 0,
  SPIKED_BOTTOM: Math.PI,
  SPIKED_LEFT: Math.PI / 2,
  SPIKED_RIGHT: -Math.PI / 2
};

export interface HealthBugVisual {
  root: BABYLON.TransformNode;
  rotors: BABYLON.TransformNode;
  setVariant(variant: HealthBugVariant): void;
}

export interface SpikeBugVisual {
  root: BABYLON.TransformNode;
  spikes: BABYLON.TransformNode;
  legJoints: BABYLON.TransformNode[];
  setSide(side: "LEFT" | "RIGHT"): void;
}
