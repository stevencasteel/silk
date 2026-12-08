#!/usr/bin/env node
/**
 * Reproducible palette check (02 §4.6, owner WP6).
 *
 * Reads the hex tokens from src/core/engine/Palette.ts, re-implements the
 * Machado CVD matrices (02 §4.1), prints the token table (02 §2: hex + L*)
 * and the signal pair matrix (02 §4.2: ΔE76 / ΔL* in normal, deutan, protan,
 * tritan), and exits 1 if any pair regresses below its "passes by" rule:
 *   A: worst-case ΔE76 ≥ 30 across the four views
 *   B: ΔL* ≥ 15 in normal vision
 *   C: glyph exemption (02 §4.3); printed, never fails
 *
 * Usage: node scripts/palette-check.mjs [--quiet]
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const quiet = process.argv.includes("--quiet");
const src = readFileSync(resolve(root, "src/core/engine/Palette.ts"), "utf8");

// Only the PALETTE object literal (up to the first `} as const;`).
const block = src.slice(src.indexOf("export const PALETTE"), src.indexOf("} as const;"));
const hex = {};
for (const m of block.matchAll(/([A-Z_0-9]+):\s*"#([0-9A-Fa-f]{6})"/g)) hex[m[1]] = m[2];

const MATRICES = {
  normal: null,
  deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  protan: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  tritan: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};
const VIEWS = Object.keys(MATRICES);

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

function linOf(h) {
  const n = parseInt(h, 16);
  return [toLin(((n >> 16) & 255) / 255), toLin(((n >> 8) & 255) / 255), toLin((n & 255) / 255)];
}

function simulate(lin, m) {
  if (!m) return lin;
  const [r, g, b] = lin;
  return [
    clamp01(m[0] * r + m[1] * g + m[2] * b),
    clamp01(m[3] * r + m[4] * g + m[5] * b),
    clamp01(m[6] * r + m[7] * g + m[8] * b),
  ];
}

function lab([r, g, b]) {
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const labIn = (token, view) => lab(simulate(linOf(hex[token]), MATRICES[view]));
const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 02 §4.2 rows: [a, b, rule]. "same" = one owner, informational. */
const PAIRS = [
  ["DANGER", "CAUTION", "B"],
  ["DANGER", "HEAL", "A"],
  ["DANGER", "CYAN", "A"],
  ["DANGER", "BROOD", "A"],
  ["DANGER", "SODIUM_GLASS", "B"],
  ["CAUTION", "HEAL", "A"],
  ["CAUTION", "CYAN", "A"],
  ["CAUTION", "BROOD", "A"],
  ["CAUTION", "SODIUM_GLASS", "C"],
  ["CAUTION", "HALO_CORE", "A"],
  ["HEAL", "CYAN", "C"],
  ["HEAL_TRITAN", "CYAN", "B"],
  ["HEAL", "PEARL", "C"],
  ["HEAL", "SODIUM_GLASS", "C"],
  ["CYAN", "BROOD", "A"],
  ["BROOD", "SPOILED_SILK", "same"],
];

const pad = (s, n) => String(s).padEnd(n);
let failed = 0;

if (!quiet) {
  console.log("02 §2 tokens (hex / L*)");
  for (const [k, h] of Object.entries(hex)) console.log(`  ${pad(k, 16)} #${h}  L* ${lab(linOf(h))[0].toFixed(1)}`);
  console.log("\n02 §4.2 signal pairs (ΔE76 / ΔL*)");
  console.log(`  ${pad("Pair", 28)}${VIEWS.map((v) => pad(v, 14)).join("")}rule  result`);
}

for (const [a, b, rule] of PAIRS) {
  if (!hex[a] || !hex[b]) {
    console.error(`palette-check: missing token ${hex[a] ? b : a}`);
    failed++;
    continue;
  }
  let worst = Infinity;
  const cells = VIEWS.map((v) => {
    const la = labIn(a, v), lb = labIn(b, v);
    const e = dE(la, lb);
    worst = Math.min(worst, e);
    return `${e.toFixed(0)} / ${Math.abs(la[0] - lb[0]).toFixed(1)}`;
  });
  const dLNormal = Math.abs(labIn(a, "normal")[0] - labIn(b, "normal")[0]);
  let ok = true;
  if (rule === "A") ok = worst >= 30 || dLNormal >= 15;
  else if (rule === "B") ok = dLNormal >= 15 || worst >= 30;
  const result = rule === "C" ? "exempt (glyph)" : rule === "same" ? "n/a (one owner)" : ok ? "pass" : "FAIL";
  if (!ok) failed++;
  if (!quiet || !ok) console.log(`  ${pad(`${a}–${b}`, 28)}${cells.map((c) => pad(c, 14)).join("")}${pad(rule, 6)}${result}`);
}

if (failed) {
  console.error(`\npalette-check: ${failed} pair(s) regressed below their 02 §4.2 rule`);
  process.exit(1);
}
console.log("palette-check: OK");
