import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { palLinear } from "../../core/engine/Palette";
import { STRANDS, type StrandRecipe, type StrandRecipeId } from "../../core/config/feedback";
import { rng } from "../../core/utils/SeededRng";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { getQualityTier } from "../scene/QualityTier";
import {
  VFX_SHADER,
  createInstancedVfxMesh,
  createVfxMaterial,
  registerVfxShaders,
  ribbonGeometry
} from "./vfxShaders";

const DEG = Math.PI / 180;
const STATIC_FADE_IN = 0.6;

/**
 * Silk strand debris (05 §7.4): thin-instanced fluttering ribbons, one draw
 * call, alpha-blended, two-sided. Every "silk breaks" beat (shred, web break,
 * fray, sever, the victory burst) gets a physical, fluttering read instead of
 * sphere/box chunks.
 *
 * CPU sim per strand (sim dt): head position and velocity (gravity, drag), a
 * heading that trails the velocity, curl and a flutter phase; the vertex
 * shader bends the ribbon along its length on `uSimTime` (freezes with the
 * world). Base → tip colour gradient. Reduced motion: flutter ×0.3 and the
 * victory burst becomes a static radial image that fades in over 0.6 s.
 * Zero allocation per frame.
 */
export class StrandDebrisSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.Gameplay;
  readonly timeDomain = "sim" as const;

  private readonly cap: number;
  private readonly segments: number;
  private count = 0;
  private readonly hx: Float32Array;
  private readonly hy: Float32Array;
  private readonly hz: Float32Array;
  private readonly phx: Float32Array;
  private readonly phy: Float32Array;
  private readonly vx: Float32Array;
  private readonly vy: Float32Array;
  private readonly heading: Float32Array;
  private readonly angVel: Float32Array;
  private readonly curl: Float32Array;
  private readonly phase0: Float32Array;
  private readonly len: Float32Array;
  private readonly width: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly hang: Float32Array;
  private readonly hangGrav: Float32Array;
  private readonly drag: Float32Array;
  private readonly grav: Float32Array;
  private readonly fadeIn: Float32Array;
  private readonly base: Float32Array; // rgb × cap
  private readonly tip: Float32Array;
  private readonly alpha: Float32Array;
  private readonly fAmp: Float32Array;
  private readonly fHz: Float32Array;
  private readonly a0: Float32Array;
  private readonly a1: Float32Array;
  private readonly a2: Float32Array;
  private readonly a3: Float32Array;
  private readonly a4: Float32Array;
  private readonly col = { r: 0, g: 0, b: 0 };
  private readonly rand = rng("vfx.strands");
  private mesh: BABYLON.Mesh | null = null;
  private material: BABYLON.ShaderMaterial | null = null;
  private whiteTex: BABYLON.RawTexture | null = null;
  private readonly tracker = new SubscriptionTracker();

  constructor(private readonly context: SystemContext) {
    const low = getQualityTier().name === "low";
    this.cap = low ? STRANDS.POOL.LOW : STRANDS.POOL.HIGH;
    this.segments = low ? STRANDS.SEGMENTS.LOW : STRANDS.SEGMENTS.HIGH;
    const f = (n = 1) => new Float32Array(this.cap * n);
    this.hx = f();
    this.hy = f();
    this.hz = f();
    this.phx = f();
    this.phy = f();
    this.vx = f();
    this.vy = f();
    this.heading = f();
    this.angVel = f();
    this.curl = f();
    this.phase0 = f();
    this.len = f();
    this.width = f();
    this.age = f();
    this.life = f();
    this.hang = f();
    this.hangGrav = f();
    this.drag = f();
    this.grav = f();
    this.fadeIn = f();
    this.base = f(3);
    this.tip = f(3);
    this.alpha = f();
    this.fAmp = f();
    this.fHz = f();
    this.a0 = f(4);
    this.a1 = f(4);
    this.a2 = f(4);
    this.a3 = f(4);
    this.a4 = f(4);
  }

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    registerVfxShaders();
    this.whiteTex = BABYLON.RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, scene, false);
    this.mesh = createInstancedVfxMesh("vfx_strands", ribbonGeometry(this.segments), scene, this.cap, [
      { name: "a0", buffer: this.a0 },
      { name: "a1", buffer: this.a1 },
      { name: "a2", buffer: this.a2 },
      { name: "a3", buffer: this.a3 },
      { name: "a4", buffer: this.a4 }
    ]);
    this.material = createVfxMaterial(
      "vfx_strands_mat",
      VFX_SHADER.STRAND,
      scene,
      ["a0", "a1", "a2", "a3", "a4"],
      ["viewProjection", "uSimTime", "uUseStrandTex"],
      ["uStrandTex"],
      BABYLON.Constants.ALPHA_COMBINE
    );
    this.material.setFloat("uUseStrandTex", 0);
    this.material.setTexture("uStrandTex", this.whiteTex);
    this.mesh.material = this.material;
    this.mesh.isVisible = false;

    // T10 (tether strand ply) is optional; the analytic ply is the fallback.
    void this.context.services.textures
      .get("T10", scene)
      .then((h) => {
        if (!h?.texture || !this.material) return;
        this.material.setTexture("uStrandTex", h.texture as BABYLON.BaseTexture);
        this.material.setFloat("uUseStrandTex", 1);
      })
      .catch(() => {});

    this.tracker.add(this.context.broker.subscribe(GameEvent.GAME_RESET, () => (this.count = 0)));
  }

  private alloc(): number {
    if (this.count < this.cap) return this.count++;
    // Replace the strand closest to the end of its life.
    let i = 0;
    let best = -1;
    for (let k = 0; k < this.count; k++) {
      const t = this.age[k] / (this.life[k] + this.hang[k]);
      if (t > best) {
        best = t;
        i = k;
      }
    }
    return i;
  }

  /**
   * Emit `count` strands of a recipe at (x, y, z). (dirX, dirY) orients EVENT
   * and AWAY_WALL modes. `preAdvance` sim seconds are integrated at once.
   */
  public emit(
    id: StrandRecipeId,
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    count: number,
    preAdvance = 0
  ): void {
    const r: StrandRecipe = STRANDS.RECIPES[id];
    const rm = this.context.runtime.settings.reducedMotionEffective;
    const n = this.cap === STRANDS.POOL.LOW ? Math.ceil(count * 0.5) : count;
    const hasDir = dirX * dirX + dirY * dirY > 1e-6;
    const evAng = hasDir ? Math.atan2(dirY, dirX) : Math.PI / 2;
    const rand = this.rand;
    for (let j = 0; j < n; j++) {
      const i = this.alloc();
      let ang: number;
      let sx = x;
      let sy = y;
      switch (r.dir) {
        case "UP":
          ang = Math.PI / 2 + rand.jitter(30 * DEG);
          break;
        case "DOWN":
          ang = -Math.PI / 2 + rand.jitter(20 * DEG);
          break;
        case "EVENT":
          ang = evAng + rand.jitter(40 * DEG);
          break;
        case "AWAY_WALL":
          ang = evAng + rand.jitter(60 * DEG);
          break;
        case "INWARD": {
          const a = rand.next() * Math.PI * 2;
          const rad = r.jitter ?? 1.5;
          sx = x + Math.cos(a) * rad;
          sy = y + Math.sin(a) * rad;
          ang = a + Math.PI;
          break;
        }
        default:
          ang = (j / n) * Math.PI * 2 + rand.jitter(Math.PI / n);
      }
      if (r.jitter && r.dir !== "INWARD") {
        const a = rand.next() * Math.PI * 2;
        const d = Math.sqrt(rand.next()) * r.jitter;
        sx += Math.cos(a) * d;
        sy += Math.sin(a) * d;
      }
      const speed = rand.range(r.speed[0], r.speed[1]);
      this.hx[i] = this.phx[i] = sx;
      this.hy[i] = this.phy[i] = sy;
      this.hz[i] = z - 0.3 + rand.jitter(0.1);
      this.vx[i] = Math.cos(ang) * speed;
      this.vy[i] = Math.sin(ang) * speed;
      this.heading[i] = ang;
      this.angVel[i] = rand.jitter(1.5);
      this.curl[i] = rand.jitter(0.35);
      this.phase0[i] = rand.next() * Math.PI * 2;
      this.len[i] = rand.range(r.length[0], r.length[1]);
      this.width[i] = r.width;
      this.age[i] = 0;
      this.life[i] = r.life;
      this.hang[i] = r.hang ?? 0;
      this.hangGrav[i] = r.hangGravity ?? STRANDS.GRAVITY;
      this.drag[i] = r.drag ?? STRANDS.DRAG;
      this.grav[i] = r.gravity ?? STRANDS.GRAVITY;
      this.fadeIn[i] = 0;
      const hdr = r.hdr ?? 1;
      palLinear(r.token, this.col);
      this.base[i * 3] = this.col.r * hdr;
      this.base[i * 3 + 1] = this.col.g * hdr;
      this.base[i * 3 + 2] = this.col.b * hdr;
      palLinear(r.tipToken, this.col);
      this.tip[i * 3] = this.col.r * hdr;
      this.tip[i * 3 + 1] = this.col.g * hdr;
      this.tip[i * 3 + 2] = this.col.b * hdr;
      this.alpha[i] = r.alpha ?? 0.92;
      this.fAmp[i] = r.flutterAmp * (rm ? STRANDS.REDUCED_MOTION_FLUTTER : 1);
      this.fHz[i] = r.flutterHz;
      if (preAdvance > 0) this.integrate(i, preAdvance);
      this.phx[i] = this.hx[i];
      this.phy[i] = this.hy[i];
    }
  }

  /**
   * Reduced-motion variant of a radial burst (02 §4.8): strands placed at their
   * final spread, no motion, fading in over 0.6 s, then holding for the
   * recipe's life + hang.
   */
  public emitStatic(id: StrandRecipeId, x: number, y: number, z: number, count: number, radius: number): void {
    const before = this.count;
    this.emit(id, x, y, z, 0, 0, count);
    for (let i = before; i < this.count; i++) {
      const ang = this.heading[i];
      const d = radius * (0.55 + 0.45 * this.rand.next());
      this.hx[i] = this.phx[i] = x + Math.cos(ang) * d;
      this.hy[i] = this.phy[i] = y + Math.sin(ang) * d;
      this.vx[i] = 0;
      this.vy[i] = 0;
      this.angVel[i] = 0;
      this.grav[i] = 0;
      this.hangGrav[i] = 0;
      this.fAmp[i] = 0;
      this.fadeIn[i] = STATIC_FADE_IN;
    }
  }

  private integrate(i: number, dt: number): void {
    const hanging = this.age[i] > this.life[i];
    const g = hanging ? this.hangGrav[i] : this.grav[i];
    const damp = Math.exp(-this.drag[i] * dt);
    this.vx[i] *= damp;
    this.vy[i] = this.vy[i] * damp + g * dt;
    this.hx[i] += this.vx[i] * dt;
    this.hy[i] += this.vy[i] * dt;
    const sp = Math.hypot(this.vx[i], this.vy[i]);
    if (sp > 0.6) {
      // The tail trails the head's velocity (cheap rope look without Verlet).
      const target = Math.atan2(this.vy[i], this.vx[i]);
      let d = target - this.heading[i];
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.heading[i] += d * Math.min(1, dt * 8);
    } else {
      this.heading[i] += this.angVel[i] * dt;
      this.angVel[i] *= Math.exp(-1.5 * dt);
    }
    this.age[i] += dt;
  }

  public update(dt: number): void {
    if (!(dt > 0)) return;
    let i = 0;
    while (i < this.count) {
      this.phx[i] = this.hx[i];
      this.phy[i] = this.hy[i];
      this.integrate(i, dt);
      if (this.age[i] >= this.life[i] + this.hang[i]) {
        const last = --this.count;
        if (i !== last) this.move(last, i);
        continue;
      }
      i++;
    }
  }

  private move(from: number, to: number): void {
    this.hx[to] = this.hx[from];
    this.hy[to] = this.hy[from];
    this.hz[to] = this.hz[from];
    this.phx[to] = this.phx[from];
    this.phy[to] = this.phy[from];
    this.vx[to] = this.vx[from];
    this.vy[to] = this.vy[from];
    this.heading[to] = this.heading[from];
    this.angVel[to] = this.angVel[from];
    this.curl[to] = this.curl[from];
    this.phase0[to] = this.phase0[from];
    this.len[to] = this.len[from];
    this.width[to] = this.width[from];
    this.age[to] = this.age[from];
    this.life[to] = this.life[from];
    this.hang[to] = this.hang[from];
    this.hangGrav[to] = this.hangGrav[from];
    this.drag[to] = this.drag[from];
    this.grav[to] = this.grav[from];
    this.fadeIn[to] = this.fadeIn[from];
    for (let c = 0; c < 3; c++) {
      this.base[to * 3 + c] = this.base[from * 3 + c];
      this.tip[to * 3 + c] = this.tip[from * 3 + c];
    }
    this.alpha[to] = this.alpha[from];
    this.fAmp[to] = this.fAmp[from];
    this.fHz[to] = this.fHz[from];
  }

  public render(alpha: number): void {
    const mesh = this.mesh;
    const mat = this.material;
    if (!mesh || !mat) return;
    mat.setFloat("uSimTime", this.context.runtime.clock.simTime);
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const total = this.life[i] + this.hang[i];
      const t = this.age[i] / total;
      let a: number;
      if (this.hang[i] > 0) {
        a = this.age[i] <= this.life[i] ? 1 : 1 - (this.age[i] - this.life[i]) / this.hang[i];
      } else {
        a = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      }
      if (this.fadeIn[i] > 0) a *= Math.min(1, this.age[i] / this.fadeIn[i]);
      this.a0[o] = this.phx[i] + (this.hx[i] - this.phx[i]) * alpha;
      this.a0[o + 1] = this.phy[i] + (this.hy[i] - this.phy[i]) * alpha;
      this.a0[o + 2] = this.hz[i];
      this.a0[o + 3] = this.len[i];
      this.a1[o] = this.heading[i];
      this.a1[o + 1] = this.curl[i];
      this.a1[o + 2] = this.phase0[i];
      this.a1[o + 3] = this.width[i];
      this.a2[o] = this.base[i * 3];
      this.a2[o + 1] = this.base[i * 3 + 1];
      this.a2[o + 2] = this.base[i * 3 + 2];
      this.a2[o + 3] = this.alpha[i] * Math.max(0, a);
      this.a3[o] = this.tip[i * 3];
      this.a3[o + 1] = this.tip[i * 3 + 1];
      this.a3[o + 2] = this.tip[i * 3 + 2];
      this.a3[o + 3] = t;
      this.a4[o] = this.fAmp[i];
      this.a4[o + 1] = this.fHz[i];
      this.a4[o + 2] = 0;
      this.a4[o + 3] = 0;
    }
    mesh.thinInstanceCount = n;
    mesh.isVisible = n > 0;
    if (n > 0) {
      mesh.thinInstanceBufferUpdated("a0");
      mesh.thinInstanceBufferUpdated("a1");
      mesh.thinInstanceBufferUpdated("a2");
      mesh.thinInstanceBufferUpdated("a3");
      mesh.thinInstanceBufferUpdated("a4");
    }
  }

  public get active(): number {
    return this.count;
  }

  public get capacity(): number {
    return this.cap;
  }

  public dispose(): void {
    this.tracker.clear();
    this.mesh?.dispose();
    this.material?.dispose();
    this.whiteTex?.dispose();
    this.mesh = null;
    this.material = null;
    this.whiteTex = null;
  }
}
