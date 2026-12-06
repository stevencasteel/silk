import * as BABYLON from "@babylonjs/core";
import { QualityTier } from "./QualityTier";

/**
 * Air in the shaft: soft light shafts falling from the hatch above and dust
 * motes drifting through them. Both are cheap additive sprites that follow
 * the camera, so they never run out as the shaft scrolls.
 */
export class AtmosphereLayer {
  public readonly meshes: BABYLON.Mesh[] = [];
  private shafts: { mesh: BABYLON.Mesh; phase: number; baseAlpha: number; baseX: number }[] = [];
  private dust: BABYLON.ParticleSystem | null = null;
  private dustEmitter: BABYLON.TransformNode;
  private time = 0;
  private textures: BABYLON.Texture[] = [];
  private materials: BABYLON.Material[] = [];

  constructor(private scene: BABYLON.Scene, tier: QualityTier) {
    this.dustEmitter = new BABYLON.TransformNode("dustEmitter", scene);
    this.buildShafts();
    if (tier.dustParticles > 0) this.buildDust(tier.dustParticles);
  }

  /** A vertical beam texture: bright core fading to the sides and the bottom. */
  private makeBeamTexture(): BABYLON.DynamicTexture {
    const w = 64;
    const h = 256;
    const tex = new BABYLON.DynamicTexture("shaftBeamTex", { width: w, height: h }, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const v = y / (h - 1); // 0 top .. 1 bottom
      const fallOff = Math.pow(1 - v, 1.6);
      for (let x = 0; x < w; x++) {
        const u = (x / (w - 1)) * 2 - 1;
        const across = Math.exp(-u * u * 4.5);
        const a = across * fallOff;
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

  private makeMoteTexture(): BABYLON.DynamicTexture {
    const s = 32;
    const tex = new BABYLON.DynamicTexture("dustMoteTex", s, this.scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.35, "rgba(255,255,255,0.45)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    tex.update();
    tex.hasAlpha = true;
    this.textures.push(tex);
    return tex;
  }

  private buildShafts(): void {
    const tex = this.makeBeamTexture();
    const beams = [
      { x: -7.5, w: 5.5, tilt: 0.16, color: new BABYLON.Color3(0.55, 0.5, 0.75), alpha: 0.16 },
      { x: 1.5, w: 8.0, tilt: 0.1, color: new BABYLON.Color3(0.7, 0.62, 0.85), alpha: 0.12 },
      { x: 8.5, w: 4.0, tilt: 0.2, color: new BABYLON.Color3(0.45, 0.65, 0.9), alpha: 0.14 }
    ];
    beams.forEach((b, i) => {
      const mesh = BABYLON.MeshBuilder.CreatePlane(`lightShaft_${i}`, { width: b.w, height: 70 }, this.scene);
      const mat = new BABYLON.StandardMaterial(`lightShaftMat_${i}`, this.scene);
      mat.disableLighting = true;
      mat.emissiveColor = b.color;
      mat.diffuseTexture = tex;
      mat.opacityTexture = tex;
      mat.useAlphaFromDiffuseTexture = true;
      mat.alphaMode = BABYLON.Engine.ALPHA_ADD;
      mat.alpha = b.alpha;
      mat.backFaceCulling = false;
      mat.disableDepthWrite = true;
      mat.fogEnabled = false;
      mesh.material = mat;
      mesh.rotation.z = b.tilt;
      mesh.position.set(b.x, 0, 1.4);
      mesh.isPickable = false;
      mesh.receiveShadows = false;
      mesh.renderingGroupId = 0;
      this.materials.push(mat);
      this.meshes.push(mesh);
      this.shafts.push({ mesh, phase: i * 2.1, baseAlpha: b.alpha, baseX: b.x });
    });
  }

  private buildDust(count: number): void {
    const ps = new BABYLON.ParticleSystem("dustMotes", count, this.scene);
    ps.particleTexture = this.makeMoteTexture();
    ps.emitter = this.dustEmitter as unknown as BABYLON.AbstractMesh;
    const box = new BABYLON.BoxParticleEmitter();
    box.minEmitBox = new BABYLON.Vector3(-14, -26, -6);
    box.maxEmitBox = new BABYLON.Vector3(14, 26, 1.5);
    box.direction1 = new BABYLON.Vector3(-0.25, 0.4, -0.1);
    box.direction2 = new BABYLON.Vector3(0.25, 1.0, 0.1);
    ps.particleEmitterType = box;
    ps.color1 = new BABYLON.Color4(0.75, 0.7, 1.0, 0.55);
    ps.color2 = new BABYLON.Color4(0.55, 0.85, 1.0, 0.35);
    ps.colorDead = new BABYLON.Color4(0.3, 0.2, 0.5, 0.0);
    ps.minSize = 0.05;
    ps.maxSize = 0.17;
    ps.minLifeTime = 6;
    ps.maxLifeTime = 11;
    ps.emitRate = count / 8;
    ps.minEmitPower = 0.15;
    ps.maxEmitPower = 0.55;
    ps.updateSpeed = 1 / 60;
    ps.blendMode = BABYLON.ParticleSystem.BLENDMODE_ADD;
    ps.isLocal = false;
    ps.preWarmCycles = 120;
    ps.preWarmStepOffset = 4;
    // Slow drifting turbulence.
    ps.addVelocityGradient(0, 1.0);
    ps.addVelocityGradient(1, 0.4);
    ps.start();
    this.dust = ps;
  }

  public update(camera: BABYLON.Nullable<BABYLON.Camera>, dt: number): void {
    this.time += dt;
    const camY = camera ? camera.position.y : 14;
    this.dustEmitter.position.set(0, camY, 0);
    for (const s of this.shafts) {
      s.mesh.position.y = camY + 6;
      // Breathing beams: slow intensity and drift so the light feels alive.
      const breathe = 0.75 + 0.25 * Math.sin(this.time * 0.45 + s.phase);
      (s.mesh.material as BABYLON.StandardMaterial).alpha = s.baseAlpha * breathe;
      s.mesh.position.x = s.baseX + Math.sin(this.time * 0.12 + s.phase) * 0.6;
    }
  }

  public dispose(): void {
    this.dust?.dispose();
    for (const m of this.meshes) m.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.dustEmitter.dispose();
  }
}
