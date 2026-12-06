#!/usr/bin/env node
/**
 * Palette lint (02 §17, TD12, T8). Colours come from Palette.ts only.
 *
 *   npm run lint:palette                       # scans src/ and index.html
 *   npm run lint:palette -- src/audio src/x.ts # scoped mode (files or dirs)
 *
 * Fails on, in .ts/.tsx/.css/.html files:
 *   - hex colour literals            #abc, #aabbcc, #aabbccdd
 *   - rgb()/rgba()/hsl()/hsla()      functional colour literals
 *   - Color3/Color4.FromHexString
 *   - new Color3(<number...>) / new Color4(<number...>)  (a literal argument;
 *     `new Color3()` scratch objects are fine)
 *
 * Allowlist: src/core/engine/Palette.ts and the <meta name="theme-color">
 * line of index.html. Escape hatch for maths constants only: a trailing
 * `// palette-ok: <reason>` (or `/* palette-ok: ... *\/`) on the same line.
 *
 * Exit code 1 when any violation is found. WP0 ships it scoped; INT wires
 * the global run into `npm run check`.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const EXTENSIONS = [".ts", ".tsx", ".css", ".html"];
const ALLOW_FILES = new Set([join("src", "core", "engine", "Palette.ts")]);
const SKIP_FILES = new Set([join("src", "core", "sourceCodeManifest.ts")]); // generated
const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);

const RULES = [
  { id: "hex", re: /#[0-9a-fA-F]{3,8}\b/g, test: (m) => [3, 4, 6, 8].includes(m.length - 1) },
  { id: "css-fn", re: /\b(?:rgba?|hsla?)\(/g },
  { id: "from-hex", re: /Color[34]\.FromHexString/g },
  { id: "color-literal", re: /new\s+(?:BABYLON\.)?Color[34]\(\s*[-\d.]/g },
];

function walk(p, out) {
  const st = statSync(p);
  if (st.isDirectory()) {
    const name = p.split(sep).pop();
    if (SKIP_DIRS.has(name)) return;
    for (const child of readdirSync(p)) walk(join(p, child), out);
  } else if (EXTENSIONS.some((e) => p.endsWith(e))) {
    out.push(p);
  }
}

function scanFile(abs) {
  const rel = relative(ROOT, abs);
  if (ALLOW_FILES.has(rel) || SKIP_FILES.has(rel)) return [];
  const text = readFileSync(abs, "utf8");
  const lines = text.split(/\r?\n/);
  const found = [];
  const isHtml = abs.endsWith(".html");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/palette-ok:/.test(line)) continue;
    if (isHtml && /<meta\s+name=["']theme-color["']/.test(line)) continue;
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line)) !== null) {
        if (rule.test && !rule.test(m[0])) continue;
        // Skip HTML entities like &#123; and URL fragments like href="#id".
        if (rule.id === "hex" && (line[m.index - 1] === "&" || /href=["']$/.test(line.slice(0, m.index)))) continue;
        found.push({ rel, line: i + 1, col: m.index + 1, rule: rule.id, text: line.trim().slice(0, 140) });
      }
    }
  }
  return found;
}

const args = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const targets = args.length > 0 ? args : ["src", "index.html"];
const files = [];
for (const t of targets) {
  const abs = resolve(ROOT, t);
  if (!existsSync(abs)) {
    console.error(`lint:palette: no such path: ${t}`);
    process.exit(2);
  }
  walk(abs, files);
}

let violations = [];
for (const f of files) violations = violations.concat(scanFile(f));

if (violations.length === 0) {
  console.log(`lint:palette: OK (${files.length} file${files.length === 1 ? "" : "s"} scanned)`);
  process.exit(0);
}

for (const v of violations) {
  console.log(`${v.rel}:${v.line}:${v.col}  [${v.rule}]  ${v.text}`);
}
const fileCount = new Set(violations.map((v) => v.rel)).size;
console.log(`\nlint:palette: ${violations.length} violation(s) in ${fileCount} file(s). Use pal()/palHex()/palLinear()/palCss() or CSS vars.`);
process.exit(1);
