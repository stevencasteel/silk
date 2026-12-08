/**
 * Code-generated glyph atlas (02 §11.6, D13). Implements `services.glyphAtlas`
 * (07 §4.2). Owner: WP7.
 *
 * Every `GLYPH_PATHS` entry is rasterised once into a DynamicTexture: white
 * on transparent, 256 px cells, with a soft halo (≈ 6 px) around each shape
 * so shaders can threshold it twice (≈ 0.5 for the fill edge, ≈ 0.12 for a
 * dark outline). The texture is built lazily on the first `texture(scene)`
 * call, never per frame. `uv()` writes into the caller's object (no
 * allocation).
 *
 * Packing: GLYPH_NAMES order, ATLAS_COLS per row. With DynamicTexture's
 * default invertY, canvas row 0 is the top of the texture (v = 1).
 */
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";
import type { GlyphUv, IGlyphAtlas } from "../../contracts/IServices";
import { GLYPH_CELL_PX, GLYPH_NAMES, GLYPH_PATHS, type GlyphName } from "./Glyphs";

export const ATLAS_COLS = 6;
/** Inset so the soft halo of one cell never bleeds into its neighbour under mipmapping. */
const INSET_PX = 14;
const SOFT_EDGE_PX = 6;

const INDEX: Record<string, number> = {};
for (let i = 0; i < GLYPH_NAMES.length; i++) INDEX[GLYPH_NAMES[i]] = i;

export const ATLAS_ROWS = Math.ceil(GLYPH_NAMES.length / ATLAS_COLS);

export class GlyphAtlas implements IGlyphAtlas {
  private tex: DynamicTexture | null = null;
  private owner: Scene | null = null;

  public texture(scene: unknown): DynamicTexture | null {
    const s = scene as Scene | null;
    if (!s || typeof document === "undefined") return null;
    if (this.tex && this.owner === s) return this.tex;
    this.tex = this.build(s);
    this.owner = s;
    return this.tex;
  }

  public uv(name: GlyphName, out: GlyphUv): void {
    const i = INDEX[name] ?? 0;
    const col = i % ATLAS_COLS;
    const row = (i / ATLAS_COLS) | 0;
    out.u0 = col / ATLAS_COLS;
    out.u1 = (col + 1) / ATLAS_COLS;
    out.v1 = 1 - row / ATLAS_ROWS;
    out.v0 = 1 - (row + 1) / ATLAS_ROWS;
  }

  public dispose(): void {
    this.tex?.dispose();
    this.tex = null;
    this.owner = null;
  }

  private build(scene: Scene): DynamicTexture {
    const w = ATLAS_COLS * GLYPH_CELL_PX;
    const h = ATLAS_ROWS * GLYPH_CELL_PX;
    const tex = new DynamicTexture("silkGlyphAtlas", { width: w, height: h }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
    tex.hasAlpha = true;
    tex.wrapU = Texture.CLAMP_ADDRESSMODE;
    tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, w, h);
    const scale = (GLYPH_CELL_PX - INSET_PX * 2) / GLYPH_CELL_PX;
    for (let i = 0; i < GLYPH_NAMES.length; i++) {
      const col = i % ATLAS_COLS;
      const row = (i / ATLAS_COLS) | 0;
      const path = new Path2D(GLYPH_PATHS[GLYPH_NAMES[i]]);
      ctx.save();
      ctx.translate(col * GLYPH_CELL_PX + INSET_PX, row * GLYPH_CELL_PX + INSET_PX);
      ctx.scale(scale, scale);
      // White mask (tinted in the shader). Named colours are not palette tokens.
      ctx.fillStyle = "white";
      ctx.shadowColor = "white";
      ctx.shadowBlur = SOFT_EDGE_PX * 2;
      ctx.fill(path, "evenodd");
      ctx.shadowBlur = 0;
      ctx.fill(path, "evenodd");
      ctx.restore();
    }
    tex.update(true);
    return tex;
  }
}

/** The one instance `installActorArt` provides as `services.glyphAtlas`. */
export const glyphAtlas = new GlyphAtlas();
