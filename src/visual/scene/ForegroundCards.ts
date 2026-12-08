import * as BABYLON from "@babylonjs/core";
import type { TextureHandle } from "../../contracts/IServices";
import { FOREGROUND_CARDS } from "../../core/config/world";
import { palLinear } from "../../core/engine/Palette";
import { SeededRng } from "../../core/utils/SeededRng";
import type { ShaftRegistry } from "./ShaftRegistry";

/**
 * L3 foreground (02 §6): VOID silhouettes of hanging chains, cables and web
 * tatters at z = −12, scrolling at 1.4× so they sell depth. They live in the
 * outer 12% of the width on each side only (never the centre 76%), 2–4 per
 * screen height. Cells come from the T16 atlas (4 × 2 tall cells; procedural
 * fallback when the file is absent).
 */
export class ForegroundCards {
  private readonly bases: BABYLON.Mesh[] = [];
  private readonly instances: BABYLON.InstancedMesh[] = [];
  private mat: BABYLON.StandardMaterial | null = null;

  constructor(
    private readonly scene: BABYLON.Scene,
    private readonly registry: ShaftRegistry,
    private readonly atlas: TextureHandle | null
  ) {}

  public build(): void {
    if (!this.atlas) return;
    const tex = this.atlas.texture as BABYLON.Texture;
    const mat = new BABYLON.StandardMaterial("fg_card_mat", this.scene);
    mat.disableLighting = true;
    mat.diffuseColor = BABYLON.Color3.Black();
    mat.specularColor = BABYLON.Color3.Black();
    palLinear(FOREGROUND_CARDS_TOKEN, mat.emissiveColor);
    mat.opacityTexture = tex;
    tex.getAlphaFromRGB = true;
    tex.wrapU = BABYLON.Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.CLAMP_ADDRESSMODE;
    mat.backFaceCulling = false;
    mat.fogEnabled = false;
    mat.disableDepthWrite = true;
    this.mat = mat;

    const cw = 2.6;
    const ch = cw * 2;
    for (let cell = 0; cell < 8; cell++) {
      const base = BABYLON.MeshBuilder.CreatePlane(`fg_card_base_${cell}`, { width: cw, height: ch }, this.scene);
      // Atlas cell UVs: 4 columns × 2 rows, top row first (texture uploaded top-down, invertY).
      const col = cell % 4;
      const row = Math.floor(cell / 4);
      const u0 = col / 4;
      const u1 = (col + 1) / 4;
      const v1 = 1 - row / 2;
      const v0 = 1 - (row + 1) / 2;
      base.setVerticesData(BABYLON.VertexBuffer.UVKind, [u0, v0, u1, v0, u1, v1, u0, v1]);
      base.material = mat;
      base.isVisible = false;
      base.isPickable = false;
      this.bases.push(base);
    }

    const rng = new SeededRng().fork("world.foreground");
    const range = 64;
    const bottom = -26;
    const perSide = FOREGROUND_CARDS.PER_SIDE + 2;
    // At z = −12 the visible half width is ≈ 11 u: the outer 12% is |x| ∈ [8.4, 11].
    const zDist = 38 + FOREGROUND_CARDS.Z;
    const halfW = zDist * Math.tan(0.4);
    const inner = halfW * (1 - 2 * FOREGROUND_CARDS.OUTER_FRAC);
    for (const side of [-1, 1]) {
      for (let i = 0; i < perSide; i++) {
        const cell = rng.int(0, 7);
        const inst = this.bases[cell].createInstance(`fg_card_${side}_${i}`);
        const x = side * (inner + rng.range(0.15, 0.85) * (halfW - inner) + cw * 0.15);
        const y = bottom + (i + rng.range(0.1, 0.9)) * (range / perSide);
        inst.position.set(x, y, FOREGROUND_CARDS.Z);
        inst.scaling.set(rng.chance(0.5) ? -1 : 1, rng.range(0.85, 1.25), 1);
        inst.isPickable = false;
        this.instances.push(inst);
        this.registry.scrolling.push({ node: inst, initialY: y, parallax: FOREGROUND_CARDS.PARALLAX, range, bottom, cycle: 0 });
      }
    }
  }

  public dispose(): void {
    for (const i of this.instances) i.dispose();
    for (const b of this.bases) b.dispose();
    this.mat?.dispose();
  }
}

const FOREGROUND_CARDS_TOKEN = "VOID" as const;
