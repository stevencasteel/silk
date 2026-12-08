/**
 * End-screen ambience (INT; replaces the confetti dependency, 07 §7.4).
 *
 * VICTORY: warm silk motes rise slowly (the lamps returning, 02 palette:
 * PEARL / CANDLE / SODIUM_LIGHT). DEFEAT: ash and spoiled-silk flakes drift
 * down. No signal colours (HEAL / DANGER stay reserved for gameplay), no
 * pulses, no flashes, no workers or blob URLs (CSP-safe), seeded motion.
 *
 * Allocation-free per frame: particle state lives in preallocated typed
 * arrays; colours are resolved once. Reduced motion draws one static field.
 */
import { palCss, type PaletteToken } from "../../core/engine/Palette";
import { SeededRng } from "../../core/utils/SeededRng";

export type EndScreenKind = "VICTORY" | "DEFEATED";

const COUNT = 96;
const VICTORY_TOKENS: readonly PaletteToken[] = ["PEARL", "CANDLE", "SODIUM_LIGHT", "THREAD"];
const DEFEAT_TOKENS: readonly PaletteToken[] = ["ASH", "SPOILED_SILK", "DUST", "SILK_RESIDUE"];

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/** Starts the effect on `canvas`; returns a cleanup function. */
export function startEndScreenMotes(canvas: HTMLCanvasElement, kind: EndScreenKind): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};

  const rng = new SeededRng(kind === "VICTORY" ? 0x5117a : 0x5117d);
  const tokens = kind === "VICTORY" ? VICTORY_TOKENS : DEFEAT_TOKENS;
  const colors: string[] = [];
  for (let i = 0; i < tokens.length; i++) colors.push(palCss(tokens[i], 1));

  const x = new Float32Array(COUNT);
  const y = new Float32Array(COUNT);
  const vy = new Float32Array(COUNT);
  const sway = new Float32Array(COUNT);
  const phase = new Float32Array(COUNT);
  const size = new Float32Array(COUNT);
  const alpha = new Float32Array(COUNT);
  const color = new Uint8Array(COUNT);

  const rising = kind === "VICTORY";
  let width = 1;
  let height = 1;
  let dpr = 1;

  const resize = (): void => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const seed = (i: number, anywhere: boolean): void => {
    x[i] = rng.next() * width;
    y[i] = anywhere ? rng.next() * height : rising ? height + rng.range(4, 40) : -rng.range(4, 40);
    // Slow drift: 14-46 px/s. Sway is a gentle 0.15-0.4 Hz sine (well under 2 Hz).
    vy[i] = rng.range(14, 46) * (rising ? -1 : 1);
    sway[i] = rng.range(0.15, 0.4) * Math.PI * 2;
    phase[i] = rng.next() * Math.PI * 2;
    size[i] = rising ? rng.range(0.8, 2.2) : rng.range(1.2, 3.0);
    alpha[i] = rng.range(0.25, 0.8);
    color[i] = rng.int(0, colors.length - 1);
  };

  const draw = (t: number): void => {
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < COUNT; i++) {
      const px = x[i] + Math.sin(t * sway[i] + phase[i]) * 6;
      ctx.globalAlpha = alpha[i];
      ctx.fillStyle = colors[color[i]];
      if (rising) {
        // A short vertical silk glint.
        ctx.fillRect(px, y[i], size[i], size[i] * 3.2);
      } else {
        ctx.fillRect(px, y[i], size[i], size[i]);
      }
    }
    ctx.globalAlpha = 1;
  };

  resize();
  for (let i = 0; i < COUNT; i++) seed(i, true);

  if (prefersReducedMotion()) {
    draw(0);
    return () => ctx.clearRect(0, 0, width, height);
  }

  let raf = 0;
  let last = performance.now();
  let elapsed = 0;
  const frame = (now: number): void => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    elapsed += dt;
    for (let i = 0; i < COUNT; i++) {
      y[i] += vy[i] * dt;
      if ((rising && y[i] < -12) || (!rising && y[i] > height + 12)) seed(i, false);
    }
    draw(elapsed);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  window.addEventListener("resize", resize);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", resize);
    ctx.clearRect(0, 0, width, height);
  };
}
