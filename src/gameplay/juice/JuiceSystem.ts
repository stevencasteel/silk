import { VISUAL_JUICE_CONFIG, CANONICAL_UNITS } from "../../core/engine/ArenaConfig";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import { ParticleRequestComponent } from "../../core/ecs/Components";
import * as BABYLON from "@babylonjs/core";
import { IParticleEmitContext } from "./ParticleStrategies";

/** Sparks are HDR so bloom picks them up; they cool toward this fraction as they die. */
const SPARK_HDR_BOOST = 2.6;

/**
 * Spark/debris particles as one thin-instanced mesh: a single draw call and
 * a single material regardless of how many sparks are alive. Simulation runs
 * at the fixed tick; render() interpolates and writes the instance buffers.
 */
export class JuiceSystem implements ISystem, IParticleEmitContext {
  readonly phase = SystemPhase.RenderSync;

  private readonly capacity = 160;
  private mesh: BABYLON.Mesh | null = null;
  private material: BABYLON.PBRMaterial | null = null;

  // Structure-of-arrays particle state.
  private px = new Float32Array(this.capacity);
  private py = new Float32Array(this.capacity);
  private pz = new Float32Array(this.capacity);
  private ppx = new Float32Array(this.capacity);
  private ppy = new Float32Array(this.capacity);
  private ppz = new Float32Array(this.capacity);
  private vx = new Float32Array(this.capacity);
  private vy = new Float32Array(this.capacity);
  private vz = new Float32Array(this.capacity);
  private life = new Float32Array(this.capacity);
  private maxLife = new Float32Array(this.capacity);
  private cr = new Float32Array(this.capacity);
  private cg = new Float32Array(this.capacity);
  private cb = new Float32Array(this.capacity);
  private next = 0;

  private matrices = new Float32Array(this.capacity * 16);
  private colors = new Float32Array(this.capacity * 4);
  private readonly _origin = new BABYLON.Vector3();
  private readonly _m = new BABYLON.Matrix();
  private readonly _q = new BABYLON.Quaternion();
  private readonly _s = new BABYLON.Vector3();
  private readonly _t = new BABYLON.Vector3();

  constructor(private context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;

    const mesh = BABYLON.MeshBuilder.CreateBox("juiceParticle", { size: 0.15 }, scene);
    const mat = new BABYLON.PBRMaterial("juiceParticleMat", scene);
    mat.unlit = true;
    mat.albedoColor = BABYLON.Color3.White();
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.thinInstanceSetBuffer("matrix", this.matrices, 16, false);
    mesh.thinInstanceSetBuffer("color", this.colors, 4, false);
    mesh.thinInstanceCount = 0;
    this.mesh = mesh;
    this.material = mat;
  }

  public emitRawParticle(
    position: BABYLON.Vector3,
    velocity: BABYLON.Vector3,
    life: number,
    color: BABYLON.Color3
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.px[i] = this.ppx[i] = position.x;
    this.py[i] = this.ppy[i] = position.y;
    this.pz[i] = this.ppz[i] = position.z;
    this.vx[i] = velocity.x;
    this.vy[i] = velocity.y;
    this.vz[i] = velocity.z;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.cr[i] = color.r;
    this.cg[i] = color.g;
    this.cb[i] = color.b;
  }

  public update(dt: number): void {
    const gravity = CANONICAL_UNITS.GRAVITY.JUICE_PARTICLE;
    const drag = Math.pow(VISUAL_JUICE_CONFIG.PARTICLES.DRAG, dt * 60.0);

    const reqStore = this.context.stores.get<ParticleRequestComponent>("particleRequest");
    for (const [id, req] of reqStore.entries()) {
      if (req.strategy) {
        this._origin.set(req.x, req.y, req.z);
        req.strategy.emit(this, this._origin);
      }
      this.context.world.destroy(id);
    }

    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.ppx[i] = this.px[i];
      this.ppy[i] = this.py[i];
      this.ppz[i] = this.pz[i];
      this.vy[i] += gravity * dt;
      this.vx[i] *= drag;
      this.vy[i] *= drag;
      this.vz[i] *= drag;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;
    }
  }

  public render(alpha: number): void {
    const mesh = this.mesh;
    if (!mesh) return;

    let n = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      const ratio = Math.max(0, this.life[i] / this.maxLife[i]);
      const x = this.ppx[i] + (this.px[i] - this.ppx[i]) * alpha;
      const y = this.ppy[i] + (this.py[i] - this.ppy[i]) * alpha;
      const z = this.ppz[i] + (this.pz[i] - this.ppz[i]) * alpha;

      const speed = Math.hypot(this.vx[i], this.vy[i], this.vz[i]);
      if (speed > 10.0) {
        // Fast sparks stretch along their velocity like motion streaks.
        const angle = Math.atan2(this.vy[i], this.vx[i]) - Math.PI / 2;
        BABYLON.Quaternion.RotationAxisToRef(BABYLON.Axis.Z, angle, this._q);
        const stretch = 1.0 + (speed / 10.0) * 0.5;
        this._s.set(0.25 * ratio, 2.0 * stretch * ratio, 0.25 * ratio);
      } else {
        this._q.set(0, 0, 0, 1);
        this._s.set(ratio, ratio, ratio);
      }
      this._t.set(x, y, z);
      BABYLON.Matrix.ComposeToRef(this._s, this._q, this._t, this._m);
      this._m.copyToArray(this.matrices, n * 16);

      // Hot at birth, cooling toward the base colour.
      const heat = 1 + (SPARK_HDR_BOOST - 1) * ratio * ratio;
      const c = n * 4;
      this.colors[c] = this.cr[i] * heat;
      this.colors[c + 1] = this.cg[i] * heat;
      this.colors[c + 2] = this.cb[i] * heat;
      this.colors[c + 3] = 1;
      n++;
    }

    mesh.thinInstanceCount = n;
    if (n > 0) {
      mesh.thinInstanceBufferUpdated("matrix");
      mesh.thinInstanceBufferUpdated("color");
    }
  }

  public dispose(): void {
    this.mesh?.dispose();
    this.material?.dispose();
    this.mesh = null;
    this.material = null;
  }
}
