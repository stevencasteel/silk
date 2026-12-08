import * as BABYLON from "@babylonjs/core";
import type { TextureHandle } from "../../contracts/IServices";
import { CANONICAL_UNITS } from "../../core/engine/ArenaConfig";
import { SHAFT_LAYOUT, STENCIL_NUMERALS } from "../../core/config/world";
import { palCss, palLinear } from "../../core/engine/Palette";
import type { ScrollItem, ShaftRegistry } from "./ShaftRegistry";
import type { WorldGradePlugin } from "../lighting/WorldGradePlugin";

/**
 * Depth stencils (02 §6, D14): "−0140" every 10 m on the outer back-panel
 * bays (|x| > 8, never the central lane: R6). Code-drawn digits (exact for
 * any depth) in STENCIL paint, unlit (lit only by the rig and the candle),
 * multiplied by the T05w wear mask. Each plate owns a small DynamicTexture
 * that is redrawn only when the plate recycles to a new depth.
 */
export class StencilNumerals {
  private readonly textures: BABYLON.DynamicTexture[] = [];
  private readonly materials: BABYLON.Material[] = [];
  private readonly meshes: BABYLON.Mesh[] = [];
  private readonly drawn: number[] = [];

  constructor(
    private readonly scene: BABYLON.Scene,
    private readonly registry: ShaftRegistry,
    private readonly wear: TextureHandle | null,
    private readonly grade: (mat: BABYLON.PBRMaterial) => WorldGradePlugin | null
  ) {}

  /** Shaft depth (m) shown on a plate whose absolute shaft height is `h`. */
  public static depthAt(h: number): number {
    // We climb out of the shaft as it scrolls: higher plates read shallower.
    return Math.max(0, Math.round((STENCIL_NUMERALS_START_DEPTH - h) / STENCIL_NUMERALS.EVERY_M) * STENCIL_NUMERALS.EVERY_M);
  }

  public build(): void {
    const range = CANONICAL_UNITS.SCROLL_MAPPING.TOTAL_RANGE;
    const bottom = CANONICAL_UNITS.SCROLL_MAPPING.BOTTOM_BOUNDARY;
    const count = Math.round(range / STENCIL_NUMERALS.EVERY_M);
    const h = STENCIL_NUMERALS.HEIGHT;
    const w = h * STENCIL_NUMERALS.ASPECT;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const tex = new BABYLON.DynamicTexture(
        `stencil_tex_${i}`,
        { width: STENCIL_NUMERALS.TEX_W, height: STENCIL_NUMERALS.TEX_H },
        this.scene,
        true
      );
      tex.hasAlpha = true;
      this.textures.push(tex);
      const mat = new BABYLON.PBRMaterial(`stencil_mat_${i}`, this.scene);
      palLinear("STENCIL", mat.albedoColor);
      mat.albedoTexture = tex;
      mat.useAlphaFromAlbedoTexture = true;
      mat.metallic = 0;
      mat.roughness = 0.8;
      mat.environmentIntensity = 0.3;
      mat.transparencyMode = BABYLON.PBRMaterial.PBRMATERIAL_ALPHABLEND;
      if (this.wear) {
        const wt = this.wear.texture as BABYLON.Texture;
        mat.opacityTexture = wt;
        wt.getAlphaFromRGB = true;
      }
      this.grade(mat);
      this.materials.push(mat);

      const mesh = BABYLON.MeshBuilder.CreatePlane(`stencil_${i}`, { width: w, height: h }, this.scene);
      mesh.material = mat;
      mesh.isPickable = false;
      mesh.receiveShadows = true;
      const y = bottom + (i + 0.5) * STENCIL_NUMERALS.EVERY_M;
      mesh.position.set(side * STENCIL_NUMERALS.X, y, SHAFT_LAYOUT.BACK_Z - 0.12);
      this.meshes.push(mesh);
      this.drawn.push(-1);
      const item: ScrollItem = {
        node: mesh,
        initialY: y,
        parallax: 1,
        range,
        bottom,
        cycle: 0,
        onWrap: (it) => this.redraw(i, it),
      };
      this.registry.scrolling.push(item);
      this.redraw(i, item);
    }
  }

  private redraw(i: number, item: ScrollItem): void {
    const depth = StencilNumerals.depthAt(item.initialY + item.cycle * item.range);
    if (this.drawn[i] === depth) return;
    this.drawn[i] = depth;
    const tex = this.textures[i];
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    const W = STENCIL_NUMERALS.TEX_W;
    const H = STENCIL_NUMERALS.TEX_H;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = palCss("PEARL_RIM", 1);
    ctx.font = STENCIL_NUMERALS.FONT;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const label = "−" + String(depth).padStart(4, "0");
    ctx.fillText(label, W / 2, H / 2 + 2, W - 8);
    // Stencil bridges: a thin cut through every glyph at mid height.
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillRect(0, H / 2 - 1.5, W, 3);
    ctx.globalCompositeOperation = "source-over";
    tex.update();
  }

  public dispose(): void {
    for (const m of this.meshes) m.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
  }
}

/** Depth of the shaft at absolute height 0 (m). */
const STENCIL_NUMERALS_START_DEPTH = 1200;
