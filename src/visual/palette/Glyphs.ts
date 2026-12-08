/**
 * Game-semantic glyph names and SVG paths (02 §11.6, 04 §4.4, 06 B8).
 * Owner: WP7. Final geometry: every glyph is built from simple, symmetric
 * primitives so it stays pixel-exact at any size in 3D and in the HUD.
 *
 * Contract (frozen): viewBox `0 0 256 256`, one path per glyph, white on
 * transparent, rendered with `fill-rule="evenodd"`. The same strings feed the
 * React HUD (inline SVG) and the 3D glyph atlas (IGlyphAtlas, 4×4 cells of
 * 256 px). No Babylon, no React import: safe everywhere.
 */

export type GlyphName =
  // 02 §11.6 decal atlas
  | "BRACKET_4TICK"
  | "SILK_STAR_4PT"
  | "CHEVRON"
  | "CHEVRON_OUTLINE"
  | "HATCH_TILE"
  | "RING_HATCHED"
  | "RING_SOLID"
  | "RING_NOTCHED_3"
  | "DASH_SEGMENT"
  | "PLUS"
  | "PIP_1"
  | "PIP_2"
  | "PIP_3"
  | "KNOT"
  | "KNOT_FRAYED"
  | "COCOON_PIP"
  | "COCOON_PIP_CRACKED"
  // 04 §4.4 additions
  | "RING_ARC_NOTCH"
  | "RING_CHEVRON"
  | "RING_SAWTOOTH"
  | "RING_SHARDS"
  | "DIAMOND"
  | "DIAMOND_STAR"
  | "HOLLOW_CIRCLE"
  | "CRACK"
  | "HAND_HOLD"
  | "THIRDS"
  | "ROTATE"
  | "CHECK"
  // 06 B8 + TD
  | "HOURGLASS"
  | "HAND_GRIP"
  | "WARD_DIAMOND";

export const GLYPH_VIEWBOX = "0 0 256 256";
export const GLYPH_CELL_PX = 256;

// ---------------------------------------------------------------------------
// Placeholder geometry helpers (run once at import; no per-frame cost)
// ---------------------------------------------------------------------------

const C = 128;
const f = (n: number): string => (Math.round(n * 10) / 10).toString();

function poly(points: ReadonlyArray<readonly [number, number]>): string {
  let d = "";
  for (let i = 0; i < points.length; i++) {
    d += (i === 0 ? "M" : "L") + f(points[i][0]) + " " + f(points[i][1]);
  }
  return d + "Z";
}

function circle(cx: number, cy: number, r: number, ccw = false): string {
  const sweep = ccw ? 0 : 1;
  return (
    `M${f(cx - r)} ${f(cy)}` +
    `A${f(r)} ${f(r)} 0 1 ${sweep} ${f(cx + r)} ${f(cy)}` +
    `A${f(r)} ${f(r)} 0 1 ${sweep} ${f(cx - r)} ${f(cy)}Z`
  );
}

function ring(r0: number, r1: number): string {
  return circle(C, C, r1) + circle(C, C, r0, true);
}

function arcBand(r0: number, r1: number, a0: number, a1: number): string {
  const p = (r: number, a: number) => `${f(C + Math.cos(a) * r)} ${f(C + Math.sin(a) * r)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)}A${f(r1)} ${f(r1)} 0 ${large} 1 ${p(r1, a1)}L${p(r0, a1)}A${f(r0)} ${f(r0)} 0 ${large} 0 ${p(r0, a0)}Z`;
}

function sawRing(teeth: number, r0: number, r1: number, depth: number): string {
  const outer: [number, number][] = [];
  const inner: [number, number][] = [];
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i * Math.PI) / teeth;
    const ro = i % 2 === 0 ? r1 : r1 - depth;
    outer.push([C + Math.cos(a) * ro, C + Math.sin(a) * ro]);
  }
  for (let i = teeth * 2 - 1; i >= 0; i--) {
    const a = (i * Math.PI) / teeth;
    inner.push([C + Math.cos(a) * r0, C + Math.sin(a) * r0]);
  }
  return poly(outer) + poly(inner);
}

const DIAMOND_OUTER = poly([[C, 24], [232, C], [C, 232], [24, C]]);
const TAU = Math.PI * 2;
const UP = -Math.PI / 2;

function bracket4(): string {
  // Four L-shaped corner ticks.
  const t = 22;
  const l = 72;
  const m = 28;
  const e = 256 - m;
  return (
    poly([[m, m], [m + l, m], [m + l, m + t], [m + t, m + t], [m + t, m + l], [m, m + l]]) +
    poly([[e, m], [e, m + l], [e - t, m + l], [e - t, m + t], [e - l, m + t], [e - l, m]]) +
    poly([[e, e], [e - l, e], [e - l, e - t], [e - t, e - t], [e - t, e - l], [e, e - l]]) +
    poly([[m, e], [m, e - l], [m + t, e - l], [m + t, e - t], [m + l, e - t], [m + l, e]])
  );
}

function hatchTile(): string {
  // Two 45° stripes per cell.
  return (
    poly([[0, 64], [64, 0], [128, 0], [0, 128]]) +
    poly([[0, 192], [192, 0], [256, 0], [256, 0], [0, 256]]) +
    poly([[128, 256], [256, 128], [256, 192], [192, 256]])
  );
}

function pips(n: number): string {
  let d = "";
  const gap = 64;
  const x0 = C - ((n - 1) * gap) / 2;
  for (let i = 0; i < n; i++) d += circle(x0 + i * gap, C, 22);
  return d;
}

function hourglass(): string {
  // Two triangles meeting tip to tip with a hairline waist (black-widow mark).
  return poly([[60, 36], [196, 36], [C + 7, C - 4], [C - 7, C - 4]]) + poly([[C - 7, C + 4], [C + 7, C + 4], [196, 220], [60, 220]]);
}

function silkStar(rOuter: number, pinch: number): string {
  // Four-point silk star with concave (quadratic) flanks: reads as spun, not cut.
  const t = (a: number, r: number) => `${f(C + Math.cos(a) * r)} ${f(C + Math.sin(a) * r)}`;
  let d = "";
  for (let i = 0; i < 4; i++) {
    const a = UP + (i * TAU) / 4;
    const mid = a + TAU / 8;
    d += (i === 0 ? "M" : "") + t(a, rOuter) + "Q" + t(mid, pinch) + " " + t(a + TAU / 4, rOuter);
  }
  return d + "Z";
}

function knot(frayed: boolean): string {
  // A wrapped knot: an oval body with three wrap bands and two tails.
  let d = poly([[C - 46, C - 34], [C + 46, C - 34], [C + 58, C], [C + 46, C + 34], [C - 46, C + 34], [C - 58, C]]);
  d += poly([[C - 30, C - 38], [C - 18, C - 38], [C - 18, C + 38], [C - 30, C + 38]]);
  d += poly([[C - 6, C - 38], [C + 6, C - 38], [C + 6, C + 38], [C - 6, C + 38]]);
  d += poly([[C + 18, C - 38], [C + 30, C - 38], [C + 30, C + 38], [C + 18, C + 38]]);
  if (frayed) {
    d += poly([[16, C - 8], [72, C - 14], [74, C - 2], [30, C + 16]]);
    d += poly([[184, C - 2], [244, C - 22], [236, C + 4], [182, C + 14]]);
  } else {
    d += poly([[16, C - 10], [72, C - 10], [72, C + 10], [16, C + 10]]);
    d += poly([[184, C - 10], [240, C - 10], [240, C + 10], [184, C + 10]]);
  }
  return d;
}

function cocoonPip(): string {
  // Spindle: the cocoon silhouette (tapered both ends).
  return (
    `M${C} 18` +
    `C${C + 62} 52 ${C + 70} 120 ${C + 60} 170` +
    `C${C + 50} 210 ${C + 20} 236 ${C} 240` +
    `C${C - 20} 236 ${C - 50} 210 ${C - 60} 170` +
    `C${C - 70} 120 ${C - 62} 52 ${C} 18Z`
  );
}

function check(): string {
  return poly([[40, 132], [72, 100], [108, 136], [188, 56], [220, 88], [108, 200]]);
}

function chevronUp(y: number, h: number, w: number, t: number): string {
  return poly([[C - w, y + h], [C, y], [C + w, y + h], [C + w - t, y + h + t * 0.6], [C, y + t * 1.2], [C - w + t, y + h + t * 0.6]]);
}

function rotateArrow(): string {
  return arcBand(68, 96, UP + 0.5, UP + TAU - 0.4) + poly([[C - 10, 12], [C + 44, 44], [C - 10, 76]]);
}

function hand(open: boolean): string {
  // Palm + fingers as rounded-ish blocks.
  let d = poly([[76, 140], [180, 140], [172, 232], [84, 232]]);
  for (let i = 0; i < 4; i++) {
    const x = 80 + i * 26;
    const top = open ? 44 + Math.abs(1.5 - i) * 14 : 108;
    d += poly([[x, top], [x + 20, top], [x + 20, 146], [x, 146]]);
  }
  d += open ? poly([[44, 128], [64, 112], [92, 160], [76, 172]]) : poly([[56, 140], [80, 132], [92, 170], [72, 178]]);
  return d;
}

// ---------------------------------------------------------------------------
// The table (WP7 replaces values; keys and viewBox are frozen)
// ---------------------------------------------------------------------------

export const GLYPH_PATHS: Readonly<Record<GlyphName, string>> = {
  BRACKET_4TICK: bracket4(),
  SILK_STAR_4PT: silkStar(116, 26),
  CHEVRON: chevronUp(56, 96, 96, 44),
  CHEVRON_OUTLINE:
    poly([[C - 100, 168], [C, 52], [C + 100, 168], [C + 70, 190], [C, 108], [C - 70, 190]]) +
    poly([[C - 64, 166], [C, 92], [C + 64, 166], [C + 52, 175], [C, 116], [C - 52, 175]]),
  HATCH_TILE: hatchTile(),
  RING_HATCHED: ring(76, 108) + poly([[C - 6, 20], [C + 6, 20], [C + 6, 236], [C - 6, 236]]),
  RING_SOLID: ring(80, 108),
  RING_NOTCHED_3:
    arcBand(80, 108, UP + 0.18, UP + TAU / 3 - 0.18) +
    arcBand(80, 108, UP + TAU / 3 + 0.18, UP + (2 * TAU) / 3 - 0.18) +
    arcBand(80, 108, UP + (2 * TAU) / 3 + 0.18, UP + TAU - 0.18),
  DASH_SEGMENT: poly([[24, 112], [232, 112], [232, 144], [24, 144]]),
  PLUS: poly([[104, 32], [152, 32], [152, 104], [224, 104], [224, 152], [152, 152], [152, 224], [104, 224], [104, 152], [32, 152], [32, 104], [104, 104]]),
  PIP_1: pips(1),
  PIP_2: pips(2),
  PIP_3: pips(3),
  KNOT: knot(false),
  KNOT_FRAYED: knot(true),
  COCOON_PIP: cocoonPip(),
  COCOON_PIP_CRACKED:
    cocoonPip() +
    poly([[118, 40], [146, 96], [112, 132], [150, 196], [140, 200], [100, 132], [132, 96], [108, 44]]),
  RING_ARC_NOTCH: arcBand(80, 108, UP + 0.3, UP + TAU - 0.3),
  RING_CHEVRON: ring(80, 108) + chevronUp(84, 52, 52, 22),
  RING_SAWTOOTH: sawRing(12, 78, 116, 22),
  RING_SHARDS:
    arcBand(80, 108, UP + 0.3, UP + 1.6) +
    arcBand(76, 104, UP + 2.4, UP + 3.6) +
    arcBand(72, 100, UP + 4.4, UP + 5.8),
  DIAMOND: DIAMOND_OUTER,
  DIAMOND_STAR: DIAMOND_OUTER + silkStar(70, 16),
  HOLLOW_CIRCLE: ring(84, 108),
  CRACK: poly([[116, 16], [150, 80], [120, 120], [168, 184], [140, 240], [126, 236], [146, 186], [100, 124], [130, 80], [102, 22]]),
  HAND_HOLD: hand(false),
  THIRDS: poly([[80, 16], [92, 16], [92, 240], [80, 240]]) + poly([[164, 16], [176, 16], [176, 240], [164, 240]]),
  ROTATE: rotateArrow(),
  CHECK: check(),
  HOURGLASS: hourglass(),
  HAND_GRIP: hand(true),
  WARD_DIAMOND: DIAMOND_OUTER + poly([[C, 64], [192, C], [C, 192], [64, C]]),
};

/** Every glyph name, in a stable order (atlas packing order for IGlyphAtlas). */
export const GLYPH_NAMES = Object.keys(GLYPH_PATHS) as GlyphName[];
