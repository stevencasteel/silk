/**
 * Seeded, tileable procedural fallbacks for the world textures (07 §4.8 step
 * 3, 02 §14.1.7). Pure pixel kernels: no Babylon, no DOM, so they run in
 * ProceduralTextureWorker and, when workers are refused (strict CSP), on the
 * main thread with identical output.
 *
 * Every generator follows the authored-texture rules of 06 §0: greyscale
 * albedo (colour comes from the palette token through `bindTintedAlbedo`),
 * value-as-height (recesses darker, ridges lighter), no signal hues, no text,
 * and wrap-around continuity (noise lattices are periodic, shapes are drawn
 * with wrapped distances). Masks are white on black and stored in RGB (the
 * shader reads `.r` as alpha), exactly like the shipped WebP masks.
 *
 * Determinism: the permutation comes from SeededRng forked by texture id,
 * never Math.random, so a fallback looks the same on every load.
 */
import { SeededRng } from "../../core/utils/SeededRng";

/** Bump when a generator changes: part of the IndexedDB cache key. */
export const FALLBACK_GENERATOR_VERSION = 3;

export type FallbackKind = "T01" | "T02" | "T03" | "T05" | "T05w" | "T13" | "T16";

export const FALLBACK_KINDS: readonly FallbackKind[] = ["T01", "T02", "T03", "T05", "T05w", "T13", "T16"];

export interface FallbackPixels {
  w: number;
  h: number;
  /** RGBA, sRGB greyscale (albedo) or white-on-black mask in RGB. */
  rgba: Uint8ClampedArray;
  /** Optional companion mask (T01 residue / sheen), RGBA with the mask in every channel. */
  mask: Uint8ClampedArray | null;
  /** True for alpha masks (consumers bind it as opacity, not albedo). */
  isMask: boolean;
}

// ---------------------------------------------------------------------------
// Periodic value noise
// ---------------------------------------------------------------------------

export class PeriodicNoise {
  private readonly perm = new Uint8Array(512);

  constructor(rng: SeededRng) {
    for (let i = 0; i < 256; i++) this.perm[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = this.perm[i];
      this.perm[i] = this.perm[j];
      this.perm[j] = t;
    }
    for (let i = 0; i < 256; i++) this.perm[256 + i] = this.perm[i];
  }

  private lattice(ix: number, iy: number): number {
    return this.perm[this.perm[ix & 255] + (iy & 255)] / 255;
  }

  /** Smooth value noise wrapping at integer periods (px, py) in lattice units. */
  noise(x: number, y: number, px: number, py: number): number {
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const tx = x - fx;
    const ty = y - fy;
    const x0 = ((fx % px) + px) % px;
    const y0 = ((fy % py) + py) % py;
    const x1 = (x0 + 1) % px;
    const y1 = (y0 + 1) % py;
    const u = tx * tx * (3 - 2 * tx);
    const v = ty * ty * (3 - 2 * ty);
    const a = this.lattice(x0, y0);
    const b = this.lattice(x1, y0);
    const c = this.lattice(x0, y1);
    const d = this.lattice(x1, y1);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  }

  /** fBm in [0,1] over a unit tile: (u, v) ∈ [0,1), base frequencies fx, fy (integers). */
  fbm(u: number, v: number, fx: number, fy: number, octaves: number): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let px = fx;
    let py = fy;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.noise(u * px, v * py, px, py);
      norm += amp;
      amp *= 0.5;
      px *= 2;
      py *= 2;
    }
    return sum / norm;
  }
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Wrapped distance on a unit circle. */
function wrapDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 1;
  return d > 0.5 ? 1 - d : d;
}

function packGrey(grey: Float32Array, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = 0; i < grey.length; i++, p += 4) {
    const g = Math.min(1, Math.max(0, grey[i])) * 255;
    out[p] = g;
    out[p + 1] = g;
    out[p + 2] = g;
    out[p + 3] = 255;
  }
  return out;
}

function packMask(mask: Float32Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(mask.length * 4);
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    const m = Math.min(1, Math.max(0, mask[i])) * 255;
    out[p] = m;
    out[p + 1] = m;
    out[p + 2] = m;
    out[p + 3] = m;
  }
  return out;
}

// ---------------------------------------------------------------------------
// T01 cling concrete: board-formed planks, tie holes, pitting, silk residue
// ---------------------------------------------------------------------------

function genClingConcrete(w: number, h: number, rng: SeededRng): FallbackPixels {
  const n = new PeriodicNoise(rng.fork("noise"));
  const planks = 6;
  const tone = new Float32Array(planks);
  for (let i = 0; i < planks; i++) tone[i] = rng.jitter(0.035);

  // Silk residue streaks: pale, running down, wobbling, thicker drips at the end.
  const STREAKS = 13;
  const sx = new Float32Array(STREAKS);
  const sv = new Float32Array(STREAKS);
  const sl = new Float32Array(STREAKS);
  const sw = new Float32Array(STREAKS);
  const sa = new Float32Array(STREAKS);
  for (let i = 0; i < STREAKS; i++) {
    sx[i] = rng.next();
    sv[i] = rng.next();
    sl[i] = rng.range(0.25, 0.85);
    sw[i] = rng.range(1.2, 4.2) / 1024;
    sa[i] = rng.range(0.45, 1.0);
  }
  const tieRows = 4;
  const holeR = 0.0085;

  const grey = new Float32Array(w * h);
  const residue = new Float32Array(w * h);
  const px = 1 / w;
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const pu = u * planks;
      const pi = Math.floor(pu);
      const pf = pu - pi;
      const seamD = Math.min(pf, 1 - pf) / planks; // in tile units
      const seam = 1 - smoothstep(0.6 * px, 2.4 * px, seamD);
      const lip = smoothstep(2.4 * px, 4 * px, seamD) * (1 - smoothstep(4 * px, 7 * px, seamD));
      // Wood-grain imprint: stretched vertically.
      const grain = n.fbm(u, v, planks * 8, 3, 3);
      const macro = n.fbm(u + 0.37, v + 0.11, 4, 4, 4);
      const pore = n.noise(u * 192, v * 192, 192, 192);
      const pit = smoothstep(0.8, 0.93, pore);
      // Horizontal form joint at mid tile.
      const joint = 1 - smoothstep(0.5 * px, 1.8 * px, wrapDist(v, 0.5));
      // Tie holes along the seams.
      let hole = 0;
      let holeRim = 0;
      const nearestSeamU = Math.round(pu) / planks;
      const du = wrapDist(u, nearestSeamU);
      const rowV = (Math.floor(v * tieRows) + 0.5) / tieRows;
      const dv = wrapDist(v, rowV);
      if (Math.round(pu) % 2 === 0) {
        const d = Math.sqrt(du * du + dv * dv);
        hole = 1 - smoothstep(holeR * 0.7, holeR, d);
        holeRim = smoothstep(holeR, holeR * 1.25, d) * (1 - smoothstep(holeR * 1.25, holeR * 1.9, d));
      }

      let g =
        0.5 +
        tone[((pi % planks) + planks) % planks] +
        (grain - 0.5) * 0.11 +
        (macro - 0.5) * 0.14 -
        seam * 0.2 +
        lip * 0.035 -
        pit * 0.16 -
        joint * 0.06 -
        hole * 0.3 +
        holeRim * 0.05;

      // Residue streaks (wrapped).
      let r = 0;
      for (let i = 0; i < STREAKS; i++) {
        const dvS = (((v - sv[i]) % 1) + 1) % 1;
        if (dvS > sl[i]) continue;
        const t = dvS / sl[i];
        const wob = (n.noise(t * 6 + i * 3.1, i * 1.7, 64, 64) - 0.5) * 0.012;
        const half = sw[i] * (1 + 1.6 * smoothstep(0.82, 1.0, t));
        const d = wrapDist(u, sx[i] + wob);
        const core = 1 - smoothstep(half * 0.4, half * 1.6, d);
        const fade = smoothstep(0, 0.06, t) * (1 - smoothstep(0.92, 1.0, t)) * (0.55 + 0.45 * n.noise(t * 24, i * 5.3, 64, 64));
        r = Math.max(r, core * fade * sa[i]);
      }
      residue[y * w + x] = r;
      g = g + r * 0.28;
      grey[y * w + x] = g;
    }
  }
  return { w, h, rgba: packGrey(grey, w, h), mask: packMask(residue), isMask: false };
}

// ---------------------------------------------------------------------------
// T02 back panels: riveted blackened steel bays, low contrast (R6)
// ---------------------------------------------------------------------------

function genBackPanels(w: number, h: number, rng: SeededRng): FallbackPixels {
  const n = new PeriodicNoise(rng.fork("noise"));
  const cols = 2;
  const rows = 3;
  const tone = new Float32Array(cols * rows);
  for (let i = 0; i < tone.length; i++) tone[i] = rng.jitter(0.025);
  const STAINS = 9;
  const stU = new Float32Array(STAINS);
  const stV = new Float32Array(STAINS);
  const stL = new Float32Array(STAINS);
  const stW = new Float32Array(STAINS);
  for (let i = 0; i < STAINS; i++) {
    stU[i] = rng.next();
    stV[i] = Math.floor(rng.next() * rows) / rows + 0.004;
    stL[i] = rng.range(0.12, 0.3);
    stW[i] = rng.range(0.008, 0.03);
  }
  const px = 1 / w;
  const rivetPitch = 0.024;
  const rivetInset = 0.012;
  const rivetR = 0.0034;
  const grey = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const pu = u * cols;
      const pv = v * rows;
      const fu = pu - Math.floor(pu);
      const fv = pv - Math.floor(pv);
      const panel = (Math.floor(pv) % rows) * cols + (Math.floor(pu) % cols);
      const dU = Math.min(fu, 1 - fu) / cols;
      const dV = Math.min(fv, 1 - fv) / rows;
      const dSeam = Math.min(dU, dV);
      const seam = 1 - smoothstep(0.8 * px, 2.6 * px, dSeam);
      // Bevel: lit lip on the upper/left side of each seam.
      const bevel = smoothstep(2.6 * px, 3.6 * px, dSeam) * (1 - smoothstep(3.6 * px, 6 * px, dSeam)) * (fv > 0.5 || fu < 0.5 ? 1 : 0.3);
      // Rivet rows parallel to each seam.
      let rivet = 0;
      let rivetShadow = 0;
      const insetU = Math.abs(dU - rivetInset);
      const insetV = Math.abs(dV - rivetInset);
      if (insetU < rivetR * 2 || insetV < rivetR * 2) {
        const along = insetU < insetV ? v : u;
        const across = insetU < insetV ? insetU : insetV;
        const k = Math.round(along / rivetPitch) * rivetPitch;
        const da = Math.abs(along - k);
        const d = Math.sqrt(da * da + across * across);
        rivet = 1 - smoothstep(rivetR * 0.55, rivetR, d);
        rivetShadow = (1 - smoothstep(rivetR, rivetR * 1.8, d)) * (1 - rivet);
      }
      // Water stains: darker vertical streaks from the top seams.
      let stain = 0;
      for (let i = 0; i < STAINS; i++) {
        const dvS = (((v - stV[i]) % 1) + 1) % 1;
        if (dvS > stL[i]) continue;
        const t = dvS / stL[i];
        const d = wrapDist(u, stU[i]);
        const core = 1 - smoothstep(stW[i] * 0.3, stW[i], d);
        stain = Math.max(stain, core * (1 - t) * (0.6 + 0.4 * n.noise(u * 64, v * 8, 64, 8)));
      }
      const mottle = n.fbm(u, v, 6, 6, 4);
      const streak = n.noise(u * 48, v * 3, 48, 3);
      grey[y * w + x] =
        0.5 +
        tone[panel] +
        (mottle - 0.5) * 0.08 +
        (streak - 0.5) * 0.04 -
        seam * 0.16 +
        bevel * 0.035 +
        rivet * 0.09 -
        rivetShadow * 0.05 -
        stain * 0.06;
    }
  }
  return { w, h, rgba: packGrey(grey, w, h), mask: null, isMask: false };
}

// ---------------------------------------------------------------------------
// T03 steel trim: brushed, scratched steel with bolt rows (girders, cages)
// ---------------------------------------------------------------------------

function genSteelTrim(w: number, h: number, rng: SeededRng): FallbackPixels {
  const n = new PeriodicNoise(rng.fork("noise"));
  const grey = new Float32Array(w * h);
  const px = 1 / w;
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const brushed = n.noise(u * 4, v * 128, 4, 128);
      const scratch = smoothstep(0.86, 0.97, n.noise(u * 12, v * 256, 12, 256));
      const mottle = n.fbm(u, v, 5, 5, 4);
      const band = Math.floor(v * 8);
      const bv = v * 8 - band;
      const edge = 1 - smoothstep(0.8 * px * 8, 3 * px * 8, Math.min(bv, 1 - bv));
      const boltV = Math.abs(bv - 0.5);
      const boltU = wrapDist(u * 16, Math.round(u * 16)) / 16;
      const bolt = 1 - smoothstep(0.0035, 0.006, Math.sqrt(boltU * boltU + (boltV / 8) * (boltV / 8)));
      grey[y * w + x] =
        0.5 + (brushed - 0.5) * 0.08 + scratch * 0.07 + (mottle - 0.5) * 0.16 - edge * 0.14 + bolt * 0.12;
    }
  }
  return { w, h, rgba: packGrey(grey, w, h), mask: null, isMask: false };
}

// ---------------------------------------------------------------------------
// T05 grime atlas (4×4): rust runs, water drips, soot plumes, wear patches
// ---------------------------------------------------------------------------

function genGrimeAtlas(w: number, h: number, rng: SeededRng): FallbackPixels {
  const n = new PeriodicNoise(rng.fork("noise"));
  const mask = new Float32Array(w * h);
  const cw = w / 4;
  const ch = h / 4;
  for (let cell = 0; cell < 16; cell++) {
    const cx = (cell % 4) * cw;
    const cy = Math.floor(cell / 4) * ch;
    const kind = Math.floor(cell / 4); // 0 rust, 1 drips, 2 soot, 3 wear
    const r = rng.fork("cell" + cell);
    const lines = kind === 1 ? r.int(4, 7) : r.int(2, 4);
    const lx = new Float32Array(lines);
    const ll = new Float32Array(lines);
    const lw = new Float32Array(lines);
    for (let i = 0; i < lines; i++) {
      lx[i] = r.range(0.2, 0.8);
      ll[i] = r.range(0.45, 0.85);
      lw[i] = kind === 1 ? r.range(0.006, 0.012) : r.range(0.02, 0.05);
    }
    const seed = r.next() * 50;
    for (let y = 0; y < ch; y++) {
      const cv = y / ch; // 0 top → 1 bottom
      for (let x = 0; x < cw; x++) {
        const cu = x / cw;
        const margin = smoothstep(0, 0.1, cu) * smoothstep(0, 0.1, 1 - cu) * smoothstep(0, 0.08, cv) * smoothstep(0, 0.08, 1 - cv);
        let m: number;
        if (kind === 0 || kind === 1) {
          // Source blob at the top plus tapered runs.
          const blob = kind === 0 ? 1 - smoothstep(0.05, 0.22, Math.hypot(cu - 0.5, (cv - 0.14) * 1.6)) : 0;
          m = blob * (0.6 + 0.4 * n.noise(cu * 16 + seed, cv * 16, 64, 64));
          for (let i = 0; i < lines; i++) {
            if (cv < 0.1 || cv > 0.1 + ll[i]) continue;
            const t = (cv - 0.1) / ll[i];
            const wob = (n.noise(t * 5 + i * 2.3 + seed, 1, 64, 64) - 0.5) * 0.06;
            const half = lw[i] * (1 - 0.6 * t) * (kind === 1 ? 1 + 1.5 * smoothstep(0.9, 1, t) : 1);
            const d = Math.abs(cu - lx[i] - wob);
            const run = (1 - smoothstep(half * 0.3, half, d)) * (1 - 0.7 * t);
            m = Math.max(m, run * (0.55 + 0.45 * n.noise(cu * 40, cv * 12 + seed, 64, 64)));
          }
        } else if (kind === 2) {
          // Soot plume rising from the bottom, widening upward.
          const t = 1 - cv;
          const width = 0.08 + 0.35 * t;
          const d = Math.abs(cu - 0.5 - (n.noise(t * 3 + seed, 2, 64, 64) - 0.5) * 0.2) / width;
          m = (1 - smoothstep(0.2, 1, d)) * smoothstep(0, 0.2, t) * (1 - smoothstep(0.6, 1, t)) * n.fbm(cu, cv, 4, 4, 4) * 1.6;
        } else {
          // Wear patch.
          const f = n.fbm(cu * 0.999 + seed * 0.01, cv, 4, 4, 5);
          m = smoothstep(0.45, 0.6, f) * (1 - smoothstep(0.2, 0.5, Math.hypot(cu - 0.5, cv - 0.5)));
        }
        mask[(cy + y) * w + (cx + x)] = m * margin;
      }
    }
  }
  return { w, h, rgba: packMask(mask), mask: null, isMask: true };
}

// ---------------------------------------------------------------------------
// T05w stencil wear mask: paint kept (white) with chips and overspray holes
// ---------------------------------------------------------------------------

function genStencilWear(w: number, h: number, rng: SeededRng): FallbackPixels {
  const n = new PeriodicNoise(rng.fork("noise"));
  const mask = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const chips = smoothstep(0.58, 0.66, n.fbm(u, v, 6, 6, 5));
      const speck = smoothstep(0.82, 0.9, n.noise(u * 128, v * 128, 128, 128));
      const fade = n.fbm(u + 0.5, v, 2, 2, 3);
      mask[y * w + x] = Math.max(0, (1 - chips) * (1 - speck * 0.8) * (0.7 + 0.3 * fade));
    }
  }
  return { w, h, rgba: packMask(mask), mask: null, isMask: true };
}

// ---------------------------------------------------------------------------
// T13 far matte (06 B4 procedural stand-in): girder silhouettes in fog
// ---------------------------------------------------------------------------

function genFarMatte(w: number, h: number, rng: SeededRng): FallbackPixels {
  const n = new PeriodicNoise(rng.fork("noise"));
  const grey = new Float32Array(w * h);
  const px = 1 / w;
  const cols = [0.12, 0.38, 0.63, 0.88];
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      // Fog layers: soft vertical gradients per band, faint and cool.
      const fog = n.fbm(u, v, 3, 6, 4);
      let steel = 0;
      for (let i = 0; i < cols.length; i++) {
        const d = wrapDist(u, cols[i]);
        steel = Math.max(steel, 1 - smoothstep(4 * px, 7 * px, d));
      }
      // Cross beams and diagonal braces.
      const bv = (v * 4) % 1;
      const beam = 1 - smoothstep(3 * px * 4, 6 * px * 4, Math.min(bv, 1 - bv) / 4);
      const diag = 1 - smoothstep(2 * px, 4 * px, wrapDist((u * 4 + v * 4) % 1, 0.5) / 4);
      // Hanging cables.
      const cable = 1 - smoothstep(0.8 * px, 2 * px, wrapDist(u + 0.01 * Math.sin(v * Math.PI * 2 * 3), 0.27));
      const sil = Math.max(steel, beam * 0.9, diag * 0.55, cable * 0.7);
      grey[y * w + x] = 0.55 + (fog - 0.5) * 0.18 - sil * 0.22;
    }
  }
  return { w, h, rgba: packGrey(grey, w, h), mask: null, isMask: false };
}

// ---------------------------------------------------------------------------
// T16 foreground atlas (4×2 tall cells): chains, cables, web tatters
// ---------------------------------------------------------------------------

interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  r: number;
}

function segDist(px: number, py: number, s: Seg): number {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - s.ax) * dx + (py - s.ay) * dy) / l2 : 0;
  t = Math.min(1, Math.max(0, t));
  const ex = s.ax + dx * t - px;
  const ey = s.ay + dy * t - py;
  return Math.sqrt(ex * ex + ey * ey) - s.r;
}

/** Cell-local coordinates: x ∈ [0,1] across, y ∈ [0,2] down (cells are 1:2). */
function cellShapes(cell: number, rng: SeededRng): Seg[] {
  const segs: Seg[] = [];
  const line = (ax: number, ay: number, bx: number, by: number, r: number): void => {
    segs.push({ ax, ay, bx, by, r });
  };
  const sag = (x0: number, x1: number, depth: number, r: number, wav: number): void => {
    const N = 18;
    let px = x0;
    let py = 0;
    for (let i = 1; i <= N; i++) {
      const t = i / N;
      const x = x0 + (x1 - x0) * t + Math.sin(t * Math.PI * 2 * wav) * 0.02;
      const y = 2 * t + Math.sin(t * Math.PI) * depth;
      line(px, py, x, Math.min(2, y), r);
      px = x;
      py = Math.min(2, y);
    }
  };
  const chain = (cx: number, len: number, linkH: number, r: number): void => {
    let y = 0;
    let k = 0;
    while (y < len) {
      if (k % 2 === 0) {
        // Ring seen face-on: an oval outline from 8 segments.
        const hw = linkH * 0.36;
        const hh = linkH * 0.5;
        let ox = cx + hw;
        let oy = y + hh;
        for (let i = 1; i <= 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const nx = cx + Math.cos(a) * hw;
          const ny = y + hh + Math.sin(a) * hh;
          line(ox, oy, nx, ny, r);
          ox = nx;
          oy = ny;
        }
      } else {
        line(cx, y - linkH * 0.15, cx, y + linkH * 1.15, r * 1.2);
      }
      y += linkH * 0.8;
      k++;
    }
  };
  const tatter = (cx: number, strands: number, len: number): void => {
    for (let i = 0; i < strands; i++) {
      const x0 = cx + rng.range(-0.35, 0.35);
      const l = len * rng.range(0.5, 1);
      const drift = rng.range(-0.15, 0.15);
      line(x0, 0, x0 + drift, l, rng.range(0.004, 0.009));
      // Cross threads between neighbours.
      if (i > 0 && rng.chance(0.7)) {
        const y = rng.range(0.1, l * 0.8);
        line(x0 + drift * (y / l), y, cx + rng.range(-0.3, 0.3), y + rng.range(-0.05, 0.12), 0.004);
      }
    }
  };
  switch (cell) {
    case 0:
      chain(0.5, 2, 0.16, 0.022);
      break;
    case 1:
      sag(0.35, 0.42, 0.05, 0.03, 1);
      sag(0.62, 0.58, 0.08, 0.018, 1.5);
      break;
    case 2:
      tatter(0.5, 9, 1.8);
      break;
    case 3:
      chain(0.45, 1.5, 0.13, 0.018);
      line(0.45, 1.55, 0.45, 1.75, 0.03);
      line(0.45, 1.75, 0.6, 1.85, 0.03);
      line(0.6, 1.85, 0.62, 1.7, 0.03);
      break;
    case 4:
      sag(0.4, 0.45, 0.03, 0.05, 0.5);
      sag(0.52, 0.55, 0.04, 0.035, 0.8);
      sag(0.6, 0.62, 0.05, 0.02, 1.2);
      break;
    case 5:
      tatter(0.5, 14, 1.2);
      break;
    case 6:
      chain(0.55, 1.1, 0.2, 0.028);
      break;
    default:
      sag(0.3, 0.7, 0.6, 0.025, 0);
      break;
  }
  return segs;
}

function genForegroundAtlas(w: number, h: number, rng: SeededRng): FallbackPixels {
  const mask = new Float32Array(w * h);
  const cw = Math.floor(w / 4);
  const ch = Math.floor(h / 2);
  for (let cell = 0; cell < 8; cell++) {
    const segs = cellShapes(cell, rng.fork("fg" + cell));
    const ox = (cell % 4) * cw;
    const oy = Math.floor(cell / 4) * ch;
    const aa = 1.2 / cw;
    for (let y = 0; y < ch; y++) {
      const ly = (y / ch) * 2;
      for (let x = 0; x < cw; x++) {
        const lx = x / cw;
        let d = 1e9;
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          // Cheap reject on the y range.
          if (ly < Math.min(s.ay, s.by) - s.r - 0.05 || ly > Math.max(s.ay, s.by) + s.r + 0.05) continue;
          const sd = segDist(lx, ly, s);
          if (sd < d) d = sd;
        }
        const edge = smoothstep(0, 0.04, lx) * smoothstep(0, 0.04, 1 - lx);
        mask[(oy + y) * w + ox + x] = (1 - smoothstep(-aa, aa, d)) * edge;
      }
    }
  }
  return { w, h, rgba: packMask(mask), mask: null, isMask: true };
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/** Native aspect per kind (w:h). */
export function fallbackAspect(kind: FallbackKind): number {
  return kind === "T13" ? 0.5 : 1;
}

/** Generates a fallback at `size` px wide (height from the aspect). Deterministic per kind. */
export function generateFallback(kind: FallbackKind, size: number): FallbackPixels {
  const w = Math.max(16, size | 0);
  const h = Math.round(w / fallbackAspect(kind));
  const rng = new SeededRng().fork("tex:" + kind);
  switch (kind) {
    case "T01":
      return genClingConcrete(w, h, rng);
    case "T02":
      return genBackPanels(w, h, rng);
    case "T03":
      return genSteelTrim(w, h, rng);
    case "T05":
      return genGrimeAtlas(w, h, rng);
    case "T05w":
      return genStencilWear(w, h, rng);
    case "T13":
      return genFarMatte(w, h, rng);
    case "T16":
      return genForegroundAtlas(w, h, rng);
  }
}
