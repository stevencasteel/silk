import * as BABYLON from "@babylonjs/core";
import type { QualityTier } from "./QualityTier";
import { BEACONS, DUST_MOTES, GOD_RAYS, HALO_BUILD, PHASE_LIGHTING } from "../../core/config/world";
import { PHOTOSENSITIVITY } from "../../core/config/time";
import { palCss, palLinear, palLinearScaled, type PaletteToken } from "../../core/engine/Palette";

/**
 * Air in the shaft (02 §9): SODIUM_HAZE god-rays falling from the Halo,
 * dust motes drifting through them, and in P3 two BROOD beacon cones that
 * sweep (rotation only, never on/off; frozen at rest under reduced motion).
 * Everything is a cheap additive sprite that follows the camera.
 *
 * World shaders run on sim time (05 §4.3): beams and motes freeze with the
 * impact frame.
 */
export class AtmosphereLayer {
  public readonly meshes: BABYLON.Mesh[] = [];
  private readonly rays: { mesh: BABYLON.Mesh; mat: BABYLON.StandardMaterial; phase: number; baseX: number }[] = [];
  private readonly beacons: { mesh: BABYLON.Mesh; mat: BABYLON.StandardMaterial; dir: number }[] = [];
  private dust: BABYLON.ParticleSystem | null = null;
  private readonly dustEmitter: BABYLON.TransformNode;
  private readonly beaconRoot: BABYLON.TransformNode;
  private time = 0;
  private readonly textures: BABYLON.Texture[] = [];
  private readonly materials: BABYLON.Material[] = [];

  private rayCount: number = GOD_RAYS.BEAMS.length;
  private rayAlpha: number = GOD_RAYS.ALPHA;
  private rayLevel = 1;
  private beaconLevel = 0;
  private beaconTarget = 0;
  private power = 1;
  private powerTarget = 1;
  private powerRate = 1;
  private readonly maxRays: number;
  private readonly moteColor = { r: 0, g: 0, b: 0 };

  constructor(private readonly scene: BABYLON.Scene, tier: QualityTier) {
    this.dustEmitter = new BABYLON.TransformNode("dustEmitter", scene);
    this.beaconRoot = new BABYLON.TransformNode("beaconRoot", scene);
    this.maxRays = tier.name === "high" ? GOD_RAYS.BEAMS.length : GOD_RAYS.LOW_TIER_MAX;
    this.rayCount = this.maxRays;
    this.buildRays();
    this.buildBeacons();
    const motes = tier.name === "high" ? DUST_MOTES.HIGH : DUST_MOTES.LOW;
    if (motes > 0) this.buildDust(motes);
  }

  /** A vertical beam: bright core fading to the sides and toward the bottom. */
  private makeBeamTexture(): BABYLON.DynamicTexture {
    const w = 64;
    const h = 256;
    const tex = new BABYLON.DynamicTexture("shaftBeamTex", { width: w, height: h }, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const v = y / (h - 1);
      const fall = Math.pow(1 - v, 1.5) * Math.min(1, v * 12 + 0.25);
      for (let x = 0; x < w; x++) {
        const u = (x / (w - 1)) * 2 - 1;
        const a = Math.exp(-u * u * 4.5) * fall;
        const i = (y * w + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 255;
        img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
    tex.update();
    tex.hasAlpha = true;
    tex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    this.textures.push(tex);
    return tex;
  }

  private additive(name: string, token: PaletteToken, tex: BABYLON.Texture, alpha: number): BABYLON.StandardMaterial {
    const mat = new BABYLON.StandardMaterial(name, this.scene);
    mat.disableLighting = true;
    mat.diffuseColor = BABYLON.Color3.Black();
    mat.specularColor = BABYLON.Color3.Black();
    palLinear(token, mat.emissiveColor);
    mat.opacityTexture = tex;
    mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
    mat.alpha = alpha;
    mat.backFaceCulling = false;
    mat.disableDepthWrite = true;
    mat.fogEnabled = false;
    this.materials.push(mat);
    return mat;
  }

  private buildRays(): void {
    const tex = this.makeBeamTexture();
    GOD_RAYS.BEAMS.forEach((b, i) => {
      const mesh = BABYLON.MeshBuilder.CreatePlane(`godRay_${i}`, { width: b.w, height: GOD_RAYS.LENGTH }, this.scene);
      const mat = this.additive(`godRayMat_${i}`, "SODIUM_HAZE", tex, GOD_RAYS.ALPHA);
      mesh.material = mat;
      mesh.rotation.z = b.tilt;
      mesh.position.set(b.x, 0, GOD_RAYS.Z);
      mesh.isPickable = false;
      this.meshes.push(mesh);
      this.rays.push({ mesh, mat, phase: i * 2.1, baseX: b.x });
    });
  }

  private makeConeTexture(): BABYLON.DynamicTexture {
    const s = 128;
    const tex = new BABYLON.DynamicTexture("beaconTex", s, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    // Soft cone: bright at the apex (top), widening and fading downward.
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, palCss("PEARL_RIM", 1));
    g.addColorStop(1, palCss("PEARL_RIM", 0));
    ctx.clearRect(0, 0, s, s);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(s / 2 - 2, 0);
    ctx.lineTo(s / 2 + 2, 0);
    ctx.lineTo(s, s);
    ctx.lineTo(0, s);
    ctx.closePath();
    ctx.fill();
    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);
    return tex;
  }

  private buildBeacons(): void {
    const tex = this.makeConeTexture();
    const width = 2 * BEACONS.LENGTH * Math.tan(((BEACONS.ANGLE_DEG / 2) * Math.PI) / 180);
    for (const side of [-1, 1]) {
      const pivot = new BABYLON.TransformNode(`beaconPivot_${side}`, this.scene);
      pivot.parent = this.beaconRoot;
      pivot.position.set(side * BEACONS.X, 0, BEACONS.Z);
      const mesh = BABYLON.MeshBuilder.CreatePlane(`beacon_${side}`, { width, height: BEACONS.LENGTH }, this.scene);
      mesh.parent = pivot;
      mesh.position.y = -BEACONS.LENGTH / 2;
      const mat = this.additive(`beaconMat_${side}`, "BROOD", tex, 0);
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.isVisible = false;
      this.meshes.push(mesh);
      this.beacons.push({ mesh, mat, dir: side });
    }
  }

  private buildDust(count: number): void {
    const ps = new BABYLON.ParticleSystem("dustMotes", count, this.scene);
    const s = 32;
    const tex = new BABYLON.DynamicTexture("dustMoteTex", s, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, palCss("PEARL_RIM", 1));
    g.addColorStop(0.35, palCss("PEARL_RIM", 0.45));
    g.addColorStop(1, palCss("PEARL_RIM", 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);
    ps.particleTexture = tex;
    ps.emitter = this.dustEmitter as unknown as BABYLON.AbstractMesh;
    const box = new BABYLON.BoxParticleEmitter();
    box.minEmitBox = new BABYLON.Vector3(-14, -28, -4);
    box.maxEmitBox = new BABYLON.Vector3(14, 28, 6);
    box.direction1 = new BABYLON.Vector3(-0.2, -0.3, -0.1);
    box.direction2 = new BABYLON.Vector3(0.2, 0.5, 0.1);
    ps.particleEmitterType = box;
    this.setMoteToken("SODIUM_HAZE", 1);
    ps.color1 = new BABYLON.Color4(this.moteColor.r, this.moteColor.g, this.moteColor.b, DUST_MOTES.ALPHA);
    ps.color2 = new BABYLON.Color4(this.moteColor.r, this.moteColor.g, this.moteColor.b, DUST_MOTES.ALPHA * 0.6);
    ps.colorDead.set(0, 0, 0, 0);
    ps.minSize = DUST_MOTES.SIZE[0];
    ps.maxSize = DUST_MOTES.SIZE[1];
    ps.minLifeTime = 6;
    ps.maxLifeTime = 11;
    ps.emitRate = count / 8;
    ps.minEmitPower = 0.1;
    ps.maxEmitPower = 0.4;
    ps.updateSpeed = 1 / 60;
    ps.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;
    ps.isLocal = false;
    ps.preWarmCycles = 120;
    ps.preWarmStepOffset = 4;
    ps.start();
    this.dust = ps;
  }

  private setMoteToken(token: PaletteToken, scale: number): void {
    palLinearScaled(token, scale, this.moteColor);
    if (this.dust) {
      this.dust.color1.set(this.moteColor.r, this.moteColor.g, this.moteColor.b, DUST_MOTES.ALPHA);
      this.dust.color2.set(this.moteColor.r, this.moteColor.g, this.moteColor.b, DUST_MOTES.ALPHA * 0.6);
    }
  }

  /** 02 §9 rows "God-rays", "Beacons", "Dust motes". */
  public setPhase(phase: 1 | 2 | 3): void {
    if (phase === 1) {
      this.rayCount = this.maxRays;
      this.rayAlpha = GOD_RAYS.ALPHA;
      this.beaconTarget = 0;
      this.setMoteToken("SODIUM_HAZE", 1);
    } else if (phase === 2) {
      this.rayCount = Math.min(this.maxRays, PHASE_LIGHTING.P2.GODRAYS);
      this.rayAlpha = PHASE_LIGHTING.P2.GODRAY_ALPHA;
      this.beaconTarget = 0;
      this.setMoteToken("SODIUM_HAZE", 0.6);
    } else {
      this.rayCount = PHASE_LIGHTING.P3.GODRAYS;
      this.rayAlpha = 0;
      this.beaconTarget = 1;
      this.setMoteToken("DUST", 1);
    }
  }

  /** Darkness beats: fade rays/motes toward `level`. */
  public setPower(level: number, seconds: number): void {
    this.powerTarget = level;
    this.powerRate = seconds > 0 ? Math.abs(level - this.power) / seconds : Infinity;
  }

  /**
   * @param realDt  real seconds (fades and phase ramps)
   * @param simScale sim/real ratio (0 in a freeze): world motion freezes with the impact frame
   * @param reducedMotion beacons at rest, motes off, beams static
   */
  public update(camera: BABYLON.Nullable<BABYLON.Camera>, realDt: number, simScale: number, reducedMotion: boolean): void {
    const dt = realDt * simScale;
    this.time += dt;
    const camY = camera ? camera.position.y : 14;
    this.dustEmitter.position.set(0, camY, 0);
    if (this.power !== this.powerTarget) {
      const step = this.powerRate * realDt;
      this.power = Math.abs(this.powerTarget - this.power) <= step ? this.powerTarget : this.power + Math.sign(this.powerTarget - this.power) * step;
    }
    const k = Math.min(1, realDt * 1.2);
    this.rayLevel += (this.rayAlpha - this.rayLevel) * k;
    const rayTop = camY + HALO_BUILD.Y_ABOVE_CAM + 2;
    for (let i = 0; i < this.rays.length; i++) {
      const r = this.rays[i];
      const on = i < this.rayCount;
      const breathe = reducedMotion
        ? 1
        : 1 - GOD_RAYS.BREATHE_DEPTH * 0.5 + GOD_RAYS.BREATHE_DEPTH * 0.5 * Math.sin(this.time * Math.PI * 2 * GOD_RAYS.BREATHE_HZ + r.phase);
      r.mat.alpha = on ? this.rayLevel * breathe * this.power : 0;
      r.mesh.isVisible = r.mat.alpha > 0.002;
      r.mesh.position.y = rayTop - GOD_RAYS.LENGTH / 2;
      r.mesh.position.x = r.baseX + (reducedMotion ? 0 : Math.sin(this.time * 0.1 + r.phase) * 0.4);
    }

    this.beaconLevel += (this.beaconTarget - this.beaconLevel) * k;
    this.beaconRoot.position.y = camY + HALO_BUILD.Y_ABOVE_CAM + 6 - BEACONS.Y_FROM_TOP;
    const sweep = (BEACONS_SWEEP_DEG * Math.PI) / 180;
    const rev = Math.min(PHASE_LIGHTING.P3.BEACON_REV_PER_S, PHOTOSENSITIVITY.PULSE_MAX_HZ);
    for (let i = 0; i < this.beacons.length; i++) {
      const b = this.beacons[i];
      b.mat.alpha = BEACONS.ALPHA * this.beaconLevel;
      b.mesh.isVisible = b.mat.alpha > 0.002;
      // Opposite phases; rest angle points inward-down.
      const angle = reducedMotion ? 0 : Math.sin(this.time * Math.PI * 2 * rev + (i === 0 ? 0 : Math.PI)) * sweep;
      const pivot = b.mesh.parent as BABYLON.TransformNode;
      pivot.rotation.z = -b.dir * 0.35 + angle;
    }

    if (this.dust) {
      this.dust.updateSpeed = (1 / 60) * simScale;
      const show = !reducedMotion && this.power > 0.05;
      if (show && !this.dust.isStarted()) this.dust.start();
      if (!show && this.dust.isStarted()) this.dust.stop();
    }
  }

  public dispose(): void {
    this.dust?.dispose();
    for (const m of this.meshes) m.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.dustEmitter.dispose();
    this.beaconRoot.dispose();
  }
}

const BEACONS_SWEEP_DEG = PHASE_LIGHTING.P3.BEACON_SWEEP_DEG;
