import * as BABYLON from "@babylonjs/core";
import { HALO, HALO_BUILD } from "../../core/config/world";
import { palCss, type PaletteToken } from "../../core/engine/Palette";
import { PHOTOSENSITIVITY } from "../../core/config/time";

/**
 * The Halo (02 §6 L1.5, 06 B3): a camera-locked ceiling exhaust behind the
 * Weaver's patrol line. A warm radial backplate (HALO_CORE → HALO_RIM,
 * emissive ≤ 0.9, under the bloom threshold) with a slowly turning fan and a
 * static grate in front of it, both pure silhouettes, drawn in code so they
 * stay exactly symmetric. The Weaver reads dark-on-light against it (P1/P2);
 * in P3 it cross-fades to OXBLOOD (D22).
 *
 * D6: while a boss-top telegraph winds up the backplate dims to 60% with a
 * 0.35 s ramp in and 0.5 s out (slow on purpose: never a flash).
 */
export class HaloGrate {
  public readonly meshes: BABYLON.Mesh[] = [];
  private readonly root: BABYLON.TransformNode;
  private readonly sodium: BABYLON.StandardMaterial;
  private readonly oxblood: BABYLON.StandardMaterial;
  private readonly fan: BABYLON.Mesh;
  private readonly textures: BABYLON.Texture[] = [];
  private readonly materials: BABYLON.Material[] = [];

  /** Phase multiplier on the backplate (P2 0.7). */
  private phaseLevel = 1;
  private phaseTarget = 1;
  /** 0 = sodium, 1 = oxblood (P3). */
  private ox = 0;
  private oxTarget = 0;
  /** Darkness beats (LIGHTS_OUT) multiply everything toward 0. */
  private power = 1;
  private powerTarget = 1;
  private powerRate = 1;
  private dim = 1;
  private dimActive = false;

  constructor(private readonly scene: BABYLON.Scene) {
    this.root = new BABYLON.TransformNode("halo_root", scene);
    const w = HALO.WIDTH;
    const h = HALO.HEIGHT;

    this.sodium = this.makePlate("halo_sodium", "HALO_CORE", "HALO_RIM", w, h, HALO.Z);
    this.oxblood = this.makePlate("halo_oxblood", "OXBLOOD_CORE", "OXBLOOD", w, h, HALO.Z - 0.02);
    this.oxblood.alpha = 0;

    // Static grate: radial bars + rings, silhouette.
    const grateTex = this.drawGrate();
    const grate = BABYLON.MeshBuilder.CreatePlane("halo_grate", { width: h * 1.35, height: h * 1.35 }, scene);
    grate.parent = this.root;
    grate.position.set(0, 0, HALO.Z - 0.35);
    grate.material = this.silhouette("halo_grate_mat", grateTex);
    this.meshes.push(grate);

    // Fan: blades + hub, turning at HALO.FAN_REV_PER_S (static under reduced motion).
    const fanTex = this.drawFan();
    this.fan = BABYLON.MeshBuilder.CreatePlane("halo_fan", { width: h * 1.05, height: h * 1.05 }, scene);
    this.fan.parent = this.root;
    this.fan.position.set(0, 0, HALO.Z - 0.2);
    this.fan.material = this.silhouette("halo_fan_mat", fanTex);
    this.meshes.push(this.fan);

    for (const m of this.meshes) {
      m.isPickable = false;
      m.receiveShadows = false;
    }
  }

  private makePlate(name: string, core: PaletteToken, rim: PaletteToken, w: number, h: number, z: number): BABYLON.StandardMaterial {
    const size = HALO_BUILD.TEX;
    const tex = new BABYLON.DynamicTexture(`${name}_tex`, { width: size, height: Math.round((size * h) / w) }, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const tw = size;
    const th = Math.round((size * h) / w);
    // Elliptical radial gradient: stretch a circle across the plate.
    ctx.save();
    ctx.scale(1, th / tw);
    const r = tw * 0.5;
    const g = ctx.createRadialGradient(tw / 2, tw / 2, 0, tw / 2, tw / 2, r);
    g.addColorStop(0, palCss(core, 1));
    g.addColorStop(HALO_BUILD.CORE_FRAC, palCss(core, 1));
    g.addColorStop(0.62, palCss(rim, 0.95));
    g.addColorStop(1, palCss(rim, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, tw, tw);
    ctx.restore();
    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);

    const mesh = BABYLON.MeshBuilder.CreatePlane(name, { width: w, height: h }, this.scene);
    mesh.parent = this.root;
    mesh.position.set(0, 0, z);
    const mat = new BABYLON.StandardMaterial(`${name}_mat`, this.scene);
    mat.disableLighting = true;
    // StandardMaterial ADDS emissiveTexture to emissiveColor: keep the colour
    // black and drive intensity through the texture level, or the amber
    // gradient washes out to grey-white.
    tex.level = HALO.EMISSIVE;
    mat.emissiveTexture = tex;
    mat.opacityTexture = tex;
    mat.emissiveColor = BABYLON.Color3.Black();
    mat.diffuseColor = BABYLON.Color3.Black();
    mat.specularColor = BABYLON.Color3.Black();
    mat.disableDepthWrite = true;
    mat.fogEnabled = false;
    mesh.material = mat;
    this.meshes.push(mesh);
    this.materials.push(mat);
    return mat;
  }

  private silhouette(name: string, tex: BABYLON.DynamicTexture): BABYLON.StandardMaterial {
    const mat = new BABYLON.StandardMaterial(name, this.scene);
    mat.disableLighting = true;
    mat.diffuseColor = BABYLON.Color3.Black();
    mat.specularColor = BABYLON.Color3.Black();
    mat.emissiveColor = BABYLON.Color3.Black();
    mat.opacityTexture = tex;
    mat.fogEnabled = false;
    this.materials.push(mat);
    return mat;
  }

  private canvas(name: string, size: number): { tex: BABYLON.DynamicTexture; ctx: CanvasRenderingContext2D } {
    const tex = new BABYLON.DynamicTexture(name, size, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, size, size);
    tex.hasAlpha = true;
    this.textures.push(tex);
    return { tex, ctx };
  }

  private drawGrate(): BABYLON.DynamicTexture {
    const s = HALO_BUILD.GRATE_TEX;
    const { tex, ctx } = this.canvas("halo_grate_tex", s);
    const c = s / 2;
    ctx.strokeStyle = palCss("STEEL", 1);
    ctx.fillStyle = palCss("STEEL", 1);
    // Outer housing ring (thick) and inner rings.
    ctx.lineWidth = s * 0.03;
    ctx.beginPath();
    ctx.arc(c, c, s * 0.46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = s * 0.008;
    for (let i = 1; i <= HALO_BUILD.RINGS; i++) {
      ctx.beginPath();
      ctx.arc(c, c, s * 0.46 * (i / (HALO_BUILD.RINGS + 1)), 0, Math.PI * 2);
      ctx.stroke();
    }
    // Radial bars.
    ctx.lineWidth = s * 0.007;
    for (let i = 0; i < HALO_BUILD.BARS; i++) {
      const a = (i / HALO_BUILD.BARS) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * s * 0.06, c + Math.sin(a) * s * 0.06);
      ctx.lineTo(c + Math.cos(a) * s * 0.46, c + Math.sin(a) * s * 0.46);
      ctx.stroke();
    }
    // Mounting struts to the plate corners.
    ctx.lineWidth = s * 0.02;
    for (const a of [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]) {
      ctx.beginPath();
      ctx.moveTo(c + Math.cos(a) * s * 0.46, c + Math.sin(a) * s * 0.46);
      ctx.lineTo(c + Math.cos(a) * s * 0.7, c + Math.sin(a) * s * 0.7);
      ctx.stroke();
    }
    tex.update();
    return tex;
  }

  private drawFan(): BABYLON.DynamicTexture {
    const s = HALO_BUILD.GRATE_TEX;
    const { tex, ctx } = this.canvas("halo_fan_tex", s);
    const c = s / 2;
    ctx.fillStyle = palCss("STEEL", 1);
    const blades = HALO_BUILD.BLADES;
    for (let i = 0; i < blades; i++) {
      const a = (i / blades) * Math.PI * 2;
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(a);
      // A swept blade: wide root, curved trailing edge, narrow tip.
      ctx.beginPath();
      ctx.moveTo(s * 0.05, -s * 0.03);
      ctx.bezierCurveTo(s * 0.2, -s * 0.1, s * 0.36, -s * 0.12, s * 0.47, -s * 0.06);
      ctx.lineTo(s * 0.47, -s * 0.01);
      ctx.bezierCurveTo(s * 0.34, -s * 0.03, s * 0.2, s * 0.0, s * 0.05, s * 0.04);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(c, c, s * 0.075, 0, Math.PI * 2);
    ctx.fill();
    tex.update();
    return tex;
  }

  /** Phase looks (02 §9): P1 full, P2 × 0.7, P3 OXBLOOD at 0.6. */
  public setPhase(phase: 1 | 2 | 3): void {
    this.phaseTarget = phase === 2 ? HALO.P2_SCALE : 1;
    this.oxTarget = phase === 3 ? 1 : 0;
  }

  /** Darkness beats: fade the whole Halo to `level` over `seconds`. */
  public setPower(level: number, seconds: number): void {
    this.powerTarget = level;
    this.powerRate = seconds > 0 ? Math.abs(level - this.power) / seconds : Infinity;
  }

  /** D6 telegraph dim. */
  public setTelegraphDim(active: boolean): void {
    this.dimActive = active;
  }

  /** Real dt; `spin` is false under reduced motion (fan static). */
  public update(dt: number, camY: number, spin: boolean, simScale: number): void {
    this.root.position.y = camY + HALO_BUILD.Y_ABOVE_CAM + 7;
    const dimTarget = this.dimActive ? HALO.TELEGRAPH_DIM : 1;
    const dimStep = ((1 - HALO.TELEGRAPH_DIM) / (this.dimActive ? HALO.DIM_IN : HALO.DIM_OUT)) * dt;
    const dimDiff = dimTarget - this.dim;
    this.dim = Math.abs(dimDiff) <= dimStep ? dimTarget : this.dim + Math.sign(dimDiff) * dimStep;
    const k = Math.min(1, dt * 1.5);
    this.phaseLevel += (this.phaseTarget - this.phaseLevel) * k;
    this.ox += (this.oxTarget - this.ox) * k;
    if (this.power !== this.powerTarget) {
      const step = this.powerRate * dt;
      this.power = Math.abs(this.powerTarget - this.power) <= step ? this.powerTarget : this.power + Math.sign(this.powerTarget - this.power) * step;
    }
    const base = this.dim * this.power;
    const sod = HALO.EMISSIVE * this.phaseLevel * base;
    if (this.sodium.emissiveTexture) this.sodium.emissiveTexture.level = sod;
    this.sodium.alpha = 1 - this.ox;
    const oxI = HALO.P3_EMISSIVE * base;
    if (this.oxblood.emissiveTexture) this.oxblood.emissiveTexture.level = oxI;
    this.oxblood.alpha = this.ox;
    if (spin) {
      // Rotation only (never a strobe): 0.1 rev/s ≪ PULSE_MAX_HZ.
      const rev = Math.min(HALO.FAN_REV_PER_S, PHOTOSENSITIVITY.PULSE_MAX_HZ);
      this.fan.rotation.z += dt * simScale * rev * Math.PI * 2;
    }
  }

  public dispose(): void {
    for (const m of this.meshes) m.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.root.dispose();
  }
}
