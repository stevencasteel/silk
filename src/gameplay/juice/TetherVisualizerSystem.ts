import { getWeaverStingerTip } from "../../core/utils/EngineUtils";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import {
  TransformComponent,
  TetherComponent,
  TraversalStateComponent,
  InputIntentComponent
} from "../../core/ecs/Components";
import { SystemContext } from "../../core/engine/SystemContext";
import { VISUAL_JUICE_CONFIG, ARENA_CONFIG, GAMEPLAY_TUNING } from "../../core/engine/ArenaConfig";
import * as BABYLON from "@babylonjs/core";

export class TetherVisualizerSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;

  private readonly SEGMENTS = VISUAL_JUICE_CONFIG.TETHER_ROPE.SEGMENTS;
  private readonly MAX_SAG = VISUAL_JUICE_CONFIG.TETHER_ROPE.MAX_SAG;
  private readonly BASE_RADIUS = VISUAL_JUICE_CONFIG.TETHER_ROPE.BASE_RADIUS;
  private readonly MAX_RADIUS = VISUAL_JUICE_CONFIG.TETHER_ROPE.MAX_RADIUS;

  private tetherMesh: BABYLON.Mesh | null = null;
  private tetherMeshAnchor: BABYLON.Mesh | null = null;
  private tetherMeshPlayer: BABYLON.Mesh | null = null;
  private tetherMat: BABYLON.PBRMaterial | null = null;

  private currentAlbedo = new BABYLON.Color3(0.85, 0.85, 0.88);
  private currentEmissive = new BABYLON.Color3(0, 0, 0);
  private currentEmissiveIntensity = 0.0;

  private points: BABYLON.Vector3[] = [];
  private pointsAnchor: BABYLON.Vector3[] = [];
  private pointsPlayer: BABYLON.Vector3[] = [];

  private scratchAnchor = new BABYLON.Vector3();
  private scratchPlayer = new BABYLON.Vector3();
  private scratchCtrl = new BABYLON.Vector3();
  private _localHeadTop = new BABYLON.Vector3();

  private isSnapped = false;
  private snapTimer = 0.0;
  private readonly maxSnapDuration = VISUAL_JUICE_CONFIG.TETHER_ROPE.MAX_SNAP_DURATION_SECONDS;

  constructor(private context: SystemContext) {
    for (let i = 0; i <= this.SEGMENTS; i++) {
      this.points.push(new BABYLON.Vector3(0, 0, 0));
    }
    for (let i = 0; i <= 12; i++) {
      this.pointsAnchor.push(new BABYLON.Vector3(0, 0, 0));
      this.pointsPlayer.push(new BABYLON.Vector3(0, 0, 0));
    }
  }

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;

    this.tetherMat = new BABYLON.PBRMaterial("tetherMat", scene);
    this.tetherMat.metallic = 0.1;
    this.tetherMat.roughness = 0.65;
    this.tetherMat.sheen.isEnabled = true;
    this.tetherMat.sheen.intensity = 0.85;
    this.tetherMat.sheen.roughness = 0.5;
    this.tetherMat.emissiveIntensity = 0.0;
    this.tetherMat.albedoColor = new BABYLON.Color3(0.85, 0.85, 0.88);
    this.tetherMat.emissiveColor = new BABYLON.Color3(0.0, 0.0, 0.0);
    this.tetherMat.disableLighting = false;
    this.tetherMat.enableSpecularAntiAliasing = true;

    this.tetherMesh = BABYLON.MeshBuilder.CreateTube(
      "tetherTube",
      {
        path: this.points,
        radius: this.BASE_RADIUS,
        tessellation: 8,
        cap: BABYLON.Mesh.NO_CAP,
        updatable: true
      },
      scene
    );
    this.tetherMesh.material = this.tetherMat;

    this.tetherMeshAnchor = BABYLON.MeshBuilder.CreateTube(
      "tetherTubeAnchor",
      {
        path: this.pointsAnchor,
        radius: this.BASE_RADIUS,
        tessellation: 8,
        cap: BABYLON.Mesh.NO_CAP,
        updatable: true
      },
      scene
    );
    this.tetherMeshAnchor.material = this.tetherMat;
    this.tetherMeshAnchor.setEnabled(false);

    this.tetherMeshPlayer = BABYLON.MeshBuilder.CreateTube(
      "tetherTubePlayer",
      {
        path: this.pointsPlayer,
        radius: this.BASE_RADIUS,
        tessellation: 8,
        cap: BABYLON.Mesh.NO_CAP,
        updatable: true
      },
      scene
    );
    this.tetherMeshPlayer.material = this.tetherMat;
    this.tetherMeshPlayer.setEnabled(false);
  }

  public update(dt: number): void {
    const tethers = this.context.stores.get<TetherComponent>("tether");
    const tether = tethers.get(this.context.refs.player);
    if (!tether) return;

    if (!tether.isAttached) {
      if (!this.isSnapped) {
        this.isSnapped = true;
        this.snapTimer = 0.0;
      }
      this.snapTimer = Math.min(this.maxSnapDuration, this.snapTimer + dt);
    } else {
      this.isSnapped = false;
      this.snapTimer = 0.0;
    }

    const travs = this.context.stores.get<TraversalStateComponent>("traversal");
    const pTrav = travs ? travs.get(this.context.refs.player) : undefined;
    const inputs = this.context.stores.get<InputIntentComponent>("input");
    const pInput = inputs ? inputs.get(this.context.refs.player) : undefined;

    let isChargingFling = false;
    if (pTrav && pTrav.state === "WALL_STICKING" && pInput && pTrav.wallDir !== 0) {
      if (pInput.x === pTrav.wallDir) {
        isChargingFling = true;
      }
    }

    const tension = Math.max(0, Math.min(1.0, tether.tension));
    const targetAlbedo = new BABYLON.Color3(0.85, 0.85, 0.88);
    const targetEmissive = new BABYLON.Color3(0.0, 0.0, 0.0);
    let targetIntensity = 0.0;

    if (isChargingFling) {
      const stage1Green = new BABYLON.Color3(0.133, 0.772, 0.368);
      const stage2Gold = new BABYLON.Color3(0.95, 0.72, 0.05);
      const stage3Red = new BABYLON.Color3(0.95, 0.05, 0.05);

      if (tension >= 0.8) {
        const progress3 = Math.max(0.0, Math.min(1.0, (tension - 0.8) / 0.2));
        BABYLON.Color3.LerpToRef(stage2Gold, stage3Red, progress3, targetAlbedo);
        targetEmissive.copyFrom(targetAlbedo);
        targetIntensity = 1.8 + progress3 * 2.2;
      } else if (tension >= 0.427) {
        const progress2 = Math.max(0.0, Math.min(1.0, (tension - 0.427) / (0.8 - 0.427)));
        BABYLON.Color3.LerpToRef(stage1Green, stage2Gold, progress2, targetAlbedo);
        targetEmissive.copyFrom(targetAlbedo);
        targetIntensity = 1.0 + progress2 * 0.8;
      } else {
        const progress1 = tension > 0.001
          ? 0.38 + Math.min(0.62, Math.pow(tension / 0.427, 0.45) * 0.62)
          : 0.0;
        const baseWhite = new BABYLON.Color3(0.85, 0.85, 0.88);
        BABYLON.Color3.LerpToRef(baseWhite, stage1Green, progress1, targetAlbedo);
        targetEmissive.copyFrom(targetAlbedo);
        targetIntensity = progress1 * 1.0;
      }
    }

    const lerpRate = 1.0 - Math.exp(-dt * 10.0);
    BABYLON.Color3.LerpToRef(this.currentAlbedo, targetAlbedo, lerpRate, this.currentAlbedo);
    BABYLON.Color3.LerpToRef(this.currentEmissive, targetEmissive, lerpRate, this.currentEmissive);
    this.currentEmissiveIntensity += (targetIntensity - this.currentEmissiveIntensity) * lerpRate;

    if (this.tetherMat) {
      this.tetherMat.albedoColor.copyFrom(this.currentAlbedo);
      this.tetherMat.emissiveColor.copyFrom(this.currentEmissive);
      this.tetherMat.emissiveIntensity = this.currentEmissiveIntensity;
    }
  }

  public render(alpha: number): void {
    if (!this.tetherMesh || !this.tetherMat || !this.tetherMeshAnchor || !this.tetherMeshPlayer)
      return;

    const transforms = this.context.stores.get<TransformComponent>("transform");
    const tethers = this.context.stores.get<TetherComponent>("tether");

    const pTrans = transforms.get(this.context.refs.player);
    const tether = tethers.get(this.context.refs.player);
    if (!pTrans || !tether) return;

    const pNode = this.context.visualQuery.getTransformNode(this.context.refs.player);

    if (tether.isAttached) {
      this.tetherMesh.setEnabled(true);
      this.tetherMeshAnchor.setEnabled(false);
      this.tetherMeshPlayer.setEnabled(false);

      if (pNode) {
        const height = ARENA_CONFIG.ENTITY.PLAYER_HEIGHT;
        this._localHeadTop.set(0, height / 2, 0);
        // The interpolation pass just moved the node; refresh its matrix so
        // the thread attaches to this frame's cocoon, not last frame's.
        BABYLON.Vector3.TransformCoordinatesToRef(
          this._localHeadTop,
          pNode.computeWorldMatrix(true),
          this.scratchPlayer
        );
      } else {
        const px = pTrans.prevX + (pTrans.x - pTrans.prevX) * alpha;
        const py = pTrans.prevY + (pTrans.y - pTrans.prevY) * alpha;
        this.scratchPlayer.set(px, py, 0);
      }

      const wNode = this.context.visualQuery.getTransformNode(
        this.context.refs.weaver
      ) as BABYLON.Mesh | null;
      if (wNode) {
        const radius = ARENA_CONFIG.ENTITY.WEAVER_RADIUS;
        const rot = wNode.rotationQuaternion || BABYLON.Quaternion.FromEulerVector(wNode.rotation);
        const tip = getWeaverStingerTip(
          wNode.position.x,
          wNode.position.y,
          wNode.position.z,
          rot.x,
          rot.y,
          rot.z,
          rot.w,
          radius,
          1.0
        );
        this.scratchAnchor.copyFrom(tip);
      } else {
        this.scratchAnchor.set(tether.anchorX, tether.anchorY, tether.anchorZ);
      }

      const tension = Math.max(0, Math.min(1.0, tether.tension));
      const reelConfig = GAMEPLAY_TUNING.REEL;
      const isSweetSpot =
        tension >= reelConfig.SWEET_SPOT_MIN && tension <= reelConfig.SWEET_SPOT_MAX;

      const timeMs = performance.now();
      const frequency = VISUAL_JUICE_CONFIG.TETHER_ROPE.TENSION_VIB_FREQ;
      const vibPhase = timeMs * frequency;

      let vibAmp = 0;
      if (tension >= 0.95) {
        vibAmp = (tension - 1.0) * VISUAL_JUICE_CONFIG.TETHER_ROPE.TENSION_VIB_AMP * VISUAL_JUICE_CONFIG.TETHER_ROPE.TENSION_VIB_HIGH_TENSION_MULT;
      } else if (tension > VISUAL_JUICE_CONFIG.TETHER_ROPE.TENSION_VIB_THRESHOLD) {
        vibAmp =
          (tension - VISUAL_JUICE_CONFIG.TETHER_ROPE.TENSION_VIB_THRESHOLD) *
          VISUAL_JUICE_CONFIG.TETHER_ROPE.TENSION_VIB_AMP;
      }

      const vibOffset = Math.sin(vibPhase * (tension >= 0.95 ? VISUAL_JUICE_CONFIG.TETHER_ROPE.TENSION_VIB_HIGH_TENSION_FREQ_MULT : 1.0)) * vibAmp;

      const midX = (this.scratchAnchor.x + this.scratchPlayer.x) * 0.5;
      const midY = (this.scratchAnchor.y + this.scratchPlayer.y) * 0.5;

      let MathSag = this.MAX_SAG * (1.0 - Math.min(1.0, tension)) + vibOffset;
      if (tension < 0.4) {
        MathSag *= VISUAL_JUICE_CONFIG.TETHER_ROPE.SAG_LOW_TENSION_MULT;
      } else if (isSweetSpot) {
        MathSag *= VISUAL_JUICE_CONFIG.TETHER_ROPE.SAG_SWEET_SPOT_MULT;
      }

      if (tether.reelVelocity < 0) {
        MathSag *= Math.max(VISUAL_JUICE_CONFIG.TETHER_ROPE.SAG_REEL_IN_MIN, 1.0 - Math.abs(tether.reelVelocity) / reelConfig.IN_SPEED);
      } else if (tether.reelVelocity > 0) {
        MathSag *= 1.0 + (tether.reelVelocity / reelConfig.OUT_SPEED) * VISUAL_JUICE_CONFIG.TETHER_ROPE.SAG_REEL_OUT_MULT;
      }

      this.scratchCtrl.set(midX, midY - MathSag, VISUAL_JUICE_CONFIG.TETHER_ROPE.BEZIER_DEPTH);

      let reelPhaseOffset = 0;
      if (tether.reelVelocity !== 0) {
        reelPhaseOffset = timeMs * 0.02 * Math.sign(tether.reelVelocity);
      }

      for (let i = 0; i <= this.SEGMENTS; i++) {
        const t = i / this.SEGMENTS;
        const t1 = 1 - t;
        const pt = this.points[i];
        pt.x =
          t1 * t1 * this.scratchAnchor.x +
          2 * t1 * t * this.scratchCtrl.x +
          t * t * this.scratchPlayer.x;
        pt.y =
          t1 * t1 * this.scratchAnchor.y +
          2 * t1 * t * this.scratchCtrl.y +
          t * t * this.scratchPlayer.y;
        pt.z =
          t1 * t1 * this.scratchAnchor.z +
          2 * t1 * t * this.scratchCtrl.z +
          t * t * this.scratchPlayer.z;

        const baseWave = Math.sin(
          (i / this.SEGMENTS) * Math.PI * VISUAL_JUICE_CONFIG.TETHER_ROPE.WAVINESS_STRETCH +
            timeMs * VISUAL_JUICE_CONFIG.TETHER_ROPE.WAVINESS_FREQ +
            reelPhaseOffset
        );

        let waveAmp = VISUAL_JUICE_CONFIG.TETHER_ROPE.WAVINESS_AMP;
        if (tension < 0.4) {
          waveAmp *= VISUAL_JUICE_CONFIG.TETHER_ROPE.WAVE_LOW_TENSION_MULT;
        } else if (isSweetSpot) {
          waveAmp *= VISUAL_JUICE_CONFIG.TETHER_ROPE.WAVE_SWEET_SPOT_MULT;
        } else if (tension >= 0.95) {
          waveAmp *= VISUAL_JUICE_CONFIG.TETHER_ROPE.WAVE_HIGH_TENSION_MULT;
          pt.x += (Math.random() - 0.5) * 0.08;
          pt.y += (Math.random() - 0.5) * 0.08;
        }

        pt.z += baseWave * waveAmp;
      }

      let radius = this.BASE_RADIUS + Math.min(1.0, tension) * (this.MAX_RADIUS - this.BASE_RADIUS);
      if (tension < 0.4) {
        radius *= VISUAL_JUICE_CONFIG.TETHER_ROPE.RADIUS_LOW_TENSION_MULT;
      } else if (isSweetSpot) {
        const pulse = Math.sin(timeMs * VISUAL_JUICE_CONFIG.TETHER_ROPE.RADIUS_PULSE_FREQ) * VISUAL_JUICE_CONFIG.TETHER_ROPE.RADIUS_PULSE_AMP;
        radius = this.MAX_RADIUS * VISUAL_JUICE_CONFIG.TETHER_ROPE.RADIUS_SWEET_SPOT_MULT + pulse;
      }

      this.tetherMesh = BABYLON.MeshBuilder.CreateTube("tetherTube", {
        path: this.points,
        radius: radius,
        tessellation: 8,
        cap: BABYLON.Mesh.NO_CAP,
        instance: this.tetherMesh
      });
    } else {
      this.tetherMesh.setEnabled(false);

      if (this.snapTimer >= this.maxSnapDuration) {
        this.tetherMeshAnchor.setEnabled(false);
        this.tetherMeshPlayer.setEnabled(false);
        return;
      }

      this.tetherMeshAnchor.setEnabled(true);
      this.tetherMeshPlayer.setEnabled(true);

      const T = this.snapTimer / this.maxSnapDuration;

      if (pNode) {
        const height = ARENA_CONFIG.ENTITY.PLAYER_HEIGHT;
        const localHeadTop = new BABYLON.Vector3(0, height / 2, 0);
        BABYLON.Vector3.TransformCoordinatesToRef(
          localHeadTop,
          pNode.getWorldMatrix(),
          this.scratchPlayer
        );
      } else {
        const px = pTrans.prevX + (pTrans.x - pTrans.prevX) * alpha;
        const py = pTrans.prevY + (pTrans.y - pTrans.prevY) * alpha;
        this.scratchPlayer.set(px, py, 0);
      }

      const wNode = this.context.visualQuery.getTransformNode(
        this.context.refs.weaver
      ) as BABYLON.Mesh | null;
      if (wNode) {
        const radius = ARENA_CONFIG.ENTITY.WEAVER_RADIUS;
        const rot = wNode.rotationQuaternion || BABYLON.Quaternion.FromEulerVector(wNode.rotation);
        const tip = getWeaverStingerTip(
          wNode.position.x,
          wNode.position.y,
          wNode.position.z,
          rot.x,
          rot.y,
          rot.z,
          rot.w,
          radius,
          1.0
        );
        this.scratchAnchor.copyFrom(tip);
      } else {
        this.scratchAnchor.set(tether.anchorX, tether.anchorY, tether.anchorZ);
      }

      const midX = (this.scratchAnchor.x + this.scratchPlayer.x) * 0.5;
      const midY = (this.scratchAnchor.y + this.scratchPlayer.y) * 0.5;
      const MathSag = this.MAX_SAG * (1.0 - tether.tension);
      this.scratchCtrl.set(midX, midY - MathSag, VISUAL_JUICE_CONFIG.TETHER_ROPE.BEZIER_DEPTH);

      const maxAnchorT = (1 - T) * 0.5;
      const whipOffset = Math.sin(T * Math.PI * 5) * (1 - T) * 1.8;

      for (let i = 0; i <= 12; i++) {
        const subT = (i / 12) * maxAnchorT;
        const t1 = 1 - subT;
        const pt = this.pointsAnchor[i];
        pt.x =
          t1 * t1 * this.scratchAnchor.x +
          2 * t1 * subT * this.scratchCtrl.x +
          subT * subT * this.scratchPlayer.x;
        pt.y =
          t1 * t1 * this.scratchAnchor.y +
          2 * t1 * subT * this.scratchCtrl.y +
          subT * subT * this.scratchPlayer.y;
        pt.z =
          t1 * t1 * this.scratchAnchor.z +
          2 * t1 * subT * this.scratchCtrl.z +
          subT * subT * this.scratchPlayer.z;

        const endWeight = i / 12;
        pt.x += whipOffset * endWeight;
        pt.y += Math.abs(whipOffset) * 0.4 * endWeight;
      }

      const minPlayerT = 0.5 + T * 0.5;
      const playerWhip = Math.sin(T * Math.PI * 5 + Math.PI) * (1 - T) * 1.8;
      const gravityDrop = T * T * -9.81 * 0.8;

      for (let i = 0; i <= 12; i++) {
        const subT = minPlayerT + (i / 12) * (1.0 - minPlayerT);
        const t1 = 1 - subT;
        const pt = this.pointsPlayer[i];
        pt.x =
          t1 * t1 * this.scratchAnchor.x +
          2 * t1 * subT * this.scratchCtrl.x +
          subT * subT * this.scratchPlayer.x;
        pt.y =
          t1 * t1 * this.scratchAnchor.y +
          2 * t1 * subT * this.scratchCtrl.y +
          subT * subT * this.scratchPlayer.y;
        pt.z =
          t1 * t1 * this.scratchAnchor.z +
          2 * t1 * subT * this.scratchCtrl.z +
          subT * subT * this.scratchPlayer.z;

        const endWeight = 1.0 - i / 12;
        pt.x += playerWhip * endWeight;
        pt.y += (playerWhip * 0.4 + gravityDrop) * endWeight;
      }

      const radius = this.BASE_RADIUS * (1 - T);
      if (radius > 0.01) {
        this.tetherMeshAnchor = BABYLON.MeshBuilder.CreateTube("tetherTubeAnchor", {
          path: this.pointsAnchor,
          radius: radius,
          tessellation: 8,
          cap: BABYLON.Mesh.NO_CAP,
          instance: this.tetherMeshAnchor
        });
        this.tetherMeshPlayer = BABYLON.MeshBuilder.CreateTube("tetherTubePlayer", {
          path: this.pointsPlayer,
          radius: radius,
          tessellation: 8,
          cap: BABYLON.Mesh.NO_CAP,
          instance: this.tetherMeshPlayer
        });
      } else {
        this.tetherMeshAnchor.setEnabled(false);
        this.tetherMeshPlayer.setEnabled(false);
      }
    }
  }

  public dispose(): void {
    if (this.tetherMesh) this.tetherMesh.dispose();
    if (this.tetherMeshAnchor) this.tetherMeshAnchor.dispose();
    if (this.tetherMeshPlayer) this.tetherMeshPlayer.dispose();
    if (this.tetherMat) this.tetherMat.dispose();
  }
}
