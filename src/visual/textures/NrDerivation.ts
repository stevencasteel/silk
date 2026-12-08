/**
 * Runtime NR derivation (02 §14.1.6, 06 §3 "Runtime"). Pure maths, no
 * Babylon, no DOM: runs inside ProceduralTextureWorker and, when workers are
 * unavailable (strict-CSP hosts), on the main thread.
 *
 * luma → high-pass (subtract a wrapped blur, r = HP_RADIUS_4K at 4K scaled
 * to the ship width) → height → Sobel with wrap sampling × normalStrength →
 * normal RGB. Roughness in A = clamp(baseRough + k × (0.5 − hpLuma), 0.05, 1).
 *
 * The NR map is bound as both `bumpTexture` (RGB) and `metallicTexture`
 * (roughness from A, metalness from B ≈ 1), see `bindNr`.
 */

export interface NrParams {
  /** Normal strength (06 §8 `nr.normal`). */
  normal: number;
  /** Roughness modulation (06 §8 `nr.k`). */
  k: number;
  baseRough: number;
  /** High-pass blur radius in pixels at this resolution. */
  hpRadiusPx: number;
  /** Optional sheen/residue mask thresholds on the high-passed luma (06 §8 `sheen`). */
  sheen?: readonly [number, number];
}

export interface NrResult {
  nr: Uint8ClampedArray;
  /** RGBA, mask in RGB and A (only when `params.sheen` is set). */
  sheen: Uint8ClampedArray | null;
  meanLinearLuma: number;
}

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Mean linear luma of an RGBA buffer (sRGB encoded), sampled every `step` pixels. */
export function meanLinearLumaRgba(rgba: Uint8ClampedArray, step = 1): number {
  let sum = 0;
  let n = 0;
  const stride = 4 * Math.max(1, step | 0);
  for (let i = 0; i < rgba.length; i += stride) {
    sum +=
      0.2126 * SRGB_TO_LINEAR[rgba[i]] + 0.7152 * SRGB_TO_LINEAR[rgba[i + 1]] + 0.0722 * SRGB_TO_LINEAR[rgba[i + 2]];
    n++;
  }
  return n > 0 ? sum / n : 0.5;
}

/** sRGB luma 0..1 per pixel. */
export function lumaOf(rgba: Uint8ClampedArray, w: number, h: number, out?: Float32Array): Float32Array {
  const n = w * h;
  const l = out && out.length === n ? out : new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    l[i] = (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) / 255;
  }
  return l;
}

/** One wrapped box-blur pass along rows (horizontal) into `out`. */
function boxRows(src: Float32Array, out: Float32Array, w: number, h: number, r: number): void {
  const span = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[row + (((k % w) + w) % w)];
    for (let x = 0; x < w; x++) {
      out[row + x] = acc / span;
      const add = x + r + 1;
      const sub = x - r;
      acc += src[row + (add % w)] - src[row + (((sub % w) + w) % w)];
    }
  }
}

/** One wrapped box-blur pass along columns (vertical) into `out`. */
function boxCols(src: Float32Array, out: Float32Array, w: number, h: number, r: number): void {
  const span = 2 * r + 1;
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[(((k % h) + h) % h) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / span;
      const add = y + r + 1;
      const sub = y - r;
      acc += src[(add % h) * w + x] - src[(((sub % h) + h) % h) * w + x];
    }
  }
}

/** Three wrapped box passes ≈ a Gaussian of sigma ≈ r (tileable). */
export function wrappedBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(1, Math.round(radius / 1.7));
  const a = new Float32Array(src.length);
  const b = new Float32Array(src.length);
  boxRows(src, a, w, h, r);
  boxCols(a, b, w, h, r);
  boxRows(b, a, w, h, r);
  boxCols(a, b, w, h, r);
  boxRows(b, a, w, h, r);
  boxCols(a, b, w, h, r);
  return b;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Derives the NR map (and optional sheen mask) from an sRGB greyscale/colour RGBA buffer. */
export function deriveNr(rgba: Uint8ClampedArray, w: number, h: number, params: NrParams): NrResult {
  const luma = lumaOf(rgba, w, h);
  const blur = wrappedBlur(luma, w, h, Math.max(1, params.hpRadiusPx));
  const n = w * h;
  const hp = new Float32Array(n);
  for (let i = 0; i < n; i++) hp[i] = luma[i] - blur[i];

  const nr = new Uint8ClampedArray(n * 4);
  const sheen = params.sheen ? new Uint8ClampedArray(n * 4) : null;
  // Sobel on the high-passed height, wrap sampling. Strength is normalised to
  // a 1k texture so the same `normal` value reads alike at every tier.
  const s = params.normal * (w / 1024) * 2.0;
  for (let y = 0; y < h; y++) {
    const ym = ((y - 1 + h) % h) * w;
    const y0 = y * w;
    const yp = ((y + 1) % h) * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const gx = hp[ym + xp] + 2 * hp[y0 + xp] + hp[yp + xp] - (hp[ym + xm] + 2 * hp[y0 + xm] + hp[yp + xm]);
      const gy = hp[yp + xm] + 2 * hp[yp + x] + hp[yp + xp] - (hp[ym + xm] + 2 * hp[ym + x] + hp[ym + xp]);
      let nx = -gx * s;
      let ny = gy * s;
      let nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const p = (y0 + x) * 4;
      nr[p] = (nx * 0.5 + 0.5) * 255;
      nr[p + 1] = (ny * 0.5 + 0.5) * 255;
      nr[p + 2] = (nz * 0.5 + 0.5) * 255;
      const hpl = hp[y0 + x] + 0.5;
      const rough = Math.min(1, Math.max(0.05, params.baseRough + params.k * (0.5 - hpl)));
      nr[p + 3] = rough * 255;
      if (sheen && params.sheen) {
        const m = smoothstep(params.sheen[0], params.sheen[1], hpl + (luma[y0 + x] - 0.5) * 0.5) * 255;
        sheen[p] = m;
        sheen[p + 1] = m;
        sheen[p + 2] = m;
        sheen[p + 3] = m;
      }
    }
  }
  return { nr, sheen, meanLinearLuma: meanLinearLumaRgba(rgba, 3) };
}
