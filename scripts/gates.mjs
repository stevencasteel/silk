#!/usr/bin/env node
/**
 * Repository gates (07 §7.5, §8.7). Run by `npm run check`.
 *
 *   node scripts/gates.mjs            # enforced gates fail; pending gates report
 *   node scripts/gates.mjs --strict   # pending gates fail too (the INT pass after
 *                                     # every WP has merged flips them to enforced)
 *
 * ENFORCED gates hold today and protect the hard constraints: the sandboxed
 * web artifact (strict CSP: no remote fetches, fonts or workers from blob
 * URLs; no new binary assets), determinism (no Math.random in gameplay, AI,
 * physics or audio timing) and dev-only cheats.
 *
 * PENDING gates are the grep gates from each WP's acceptance list (07 §5).
 * They describe legacy code the WPs delete; each one prints its remaining
 * hits so progress is visible, and moves to ENFORCED once it reaches zero.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const STRICT = process.argv.includes("--strict");
const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);
const GENERATED = new Set(["src/core/sourceCodeManifest.ts"]);
const CODE_EXT = [".ts", ".tsx", ".js", ".mjs", ".css", ".html"];

function toPosix(p) {
  return p.split(sep).join("/");
}

function walk(abs, out, exts) {
  if (!existsSync(abs)) return out;
  const st = statSync(abs);
  if (st.isDirectory()) {
    if (SKIP_DIRS.has(abs.split(sep).pop())) return out;
    for (const child of readdirSync(abs)) walk(join(abs, child), out, exts);
  } else if (!exts || exts.some((e) => abs.endsWith(e))) {
    const rel = toPosix(relative(ROOT, abs));
    if (!GENERATED.has(rel)) out.push(rel);
  }
  return out;
}

function files(paths, exts = CODE_EXT) {
  const out = [];
  for (const p of paths) walk(join(ROOT, p), out, exts);
  return out;
}

/** Grep `re` over `paths`; returns [{file, line, text}]. Lines with `gate-ok:` are skipped. */
function grep(re, paths, exts) {
  const hits = [];
  for (const rel of files(paths, exts)) {
    const lines = readFileSync(join(ROOT, rel), "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/gate-ok:/.test(lines[i])) continue;
      re.lastIndex = 0;
      if (re.test(lines[i])) hits.push({ file: rel, line: i + 1, text: lines[i].trim().slice(0, 140) });
    }
  }
  return hits;
}

// Paths where randomness must come from SeededRng (T9, 07 §8.7).
const DETERMINISTIC_PATHS = [
  "src/core",
  "src/contracts",
  "src/physics",
  "src/gameplay/combat",
  "src/gameplay/player",
  "src/gameplay/weaver",
  "src/gameplay/pacing",
  "src/gameplay/juice/AudioSystem.ts",
  "src/gameplay/juice/ProceduralAmbienceEngine.ts",
  "src/audio"
].filter((p) => p !== "src/core/utils/SeededRng.ts");

// The optional mp3 extras that already ship (hard constraint: no new binary assets).
const ALLOWED_SFX = new Set([
  "boss_annoyed.mp3", "boss_boing.mp3", "boss_death.mp3", "boss_hit.mp3", "boss_hit_spider_sounds.mp3",
  "crowd_defeat.mp3", "crowd_victory.mp3", "health_bug_fly_1.mp3", "health_bug_fly_2.mp3",
  "health_bug_fly_3.mp3", "health_bug_rupture.mp3", "player_death_rumble.mp3", "player_death_slowmo.mp3",
  "player_fling.mp3", "stage1-3_tether_stretch.mp3", "stage3_tether_stretch.mp3",
  "stuck-in-web-shot_stick-to-surface.mp3", "tether_ratchet.mp3", "touched_spike.mp3", "web_break.mp3",
  "web_hit_player.mp3", "web_shot.mp3", "web_splat.mp3"
]);

const ENFORCED = [
  {
    id: "no-math-random",
    why: "gameplay, AI, physics and audio timing draw from SeededRng (T9)",
    run: () =>
      grep(/Math\.random\s*\(/, DETERMINISTIC_PATHS).filter((h) => h.file !== "src/core/utils/SeededRng.ts")
  },
  {
    id: "no-remote-fetch",
    why: "strict CSP: no runtime requests to remote hosts",
    run: () =>
      grep(
        /\bfetch\(\s*[`'"]https?:|new\s+(?:WebSocket|EventSource)\(|XMLHttpRequest|importScripts\(|from\s+["']https?:|import\(\s*[`'"]https?:/,
        ["src", "index.html"]
      )
  },
  {
    id: "no-remote-fonts",
    why: "fonts come from system stacks or CSS only",
    run: () => grep(/fonts\.(?:googleapis|gstatic)\.com|@fontsource|url\(\s*["']?https?:|<link[^>]+href=["']https?:/, ["src", "index.html"])
  },
  {
    id: "no-blob-workers",
    why: "strict CSP: no workers from blob: URLs (canvas-confetti useWorker, inline workers)",
    run: () => grep(/canvas-confetti|new\s+Worker\(\s*URL\.createObjectURL|useWorker:\s*true/, ["src"])
  },
  {
    id: "no-new-binary-assets",
    why: "no new mp3/wasm/font files (textures under public/textures are the only binary drop)",
    run: () => {
      const hits = [];
      for (const rel of files(["public", "src"], null)) {
        if (rel.startsWith("public/textures/")) continue;
        if (/\.(wasm|woff2?|ttf|otf|eot)$/i.test(rel)) hits.push({ file: rel, line: 0, text: "binary font/wasm asset" });
        if (/\.(mp3|ogg|wav|m4a|flac)$/i.test(rel)) {
          const name = rel.split("/").pop();
          if (!rel.startsWith("public/sfx/") || !ALLOWED_SFX.has(name)) {
            hits.push({ file: rel, line: 0, text: "new audio file (synthesize at runtime instead)" });
          }
        }
      }
      return hits;
    }
  },
  {
    id: "no-binary-deps",
    why: "no font/wasm packages in package.json (fonts: system stacks; audio: synthesized)",
    run: () => {
      const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      return Object.keys(deps)
        .filter((d) => /^@fontsource\/|^canvas-confetti$|^@types\/canvas-confetti$|havok/.test(d))
        .map((d) => ({ file: "package.json", line: 0, text: d }));
    }
  },
  {
    id: "cheats-dev-only",
    why: "dev cheats only behind CHEATS_ENABLED (DEV && ?cheats); 07 §8.7",
    run: () => grep(/silkSet\w+Allowed\s*=|key\.toLowerCase\(\)\s*===\s*["']k["']/, ["src"]).filter((h) => {
      const text = readFileSync(join(ROOT, h.file), "utf8");
      return !text.includes("CHEATS_ENABLED");
    })
  },
  {
    id: "no-synthetic-key-events",
    why: "UI talks to the game through GameEvents, not fake keyboard events",
    run: () => grep(/new\s+KeyboardEvent\(/, ["src"])
  }
];

// WP acceptance greps (07 §5). Owned paths are the WP's files today.
const PENDING = [
  {
    id: "wp1-legacy-fling",
    owner: "WP1",
    re: /0\.427|0\.555|STAGE2|silk-tension-render-tick|silk-web-(?:break|struggle)|silk-tether-damaged|PLAYER_FLING|hitLag/,
    paths: ["src/gameplay/player", "src/gameplay/combat/CombatSystem.ts", "src/gameplay/combat/HealthSystem.ts"]
  },
  {
    id: "wp2-legacy-weaver",
    owner: "WP2",
    re: /Math\.random|STROBE_FREQ|BERSERK|weaverDamageCount|emissiveHue|CAMERA_SHAKE_TRIGGERED|#[0-9a-fA-F]{6}/,
    paths: ["src/gameplay/weaver", "src/gameplay/combat/ProjectileSystem.ts", "src/gameplay/combat/ProjectilePool.ts"]
  },
  {
    id: "wp3-legacy-pacing",
    owner: "WP3",
    re: /weaverDamageCount|SPAWN_THRESHOLDS|activeProfile|Math\.random|-12\.5|CAMERA_SHAKE_TRIGGERED/,
    paths: [
      "src/gameplay/combat/GameDirectorSystem.ts",
      "src/gameplay/player/WallBugSystem.ts",
      "src/gameplay/player/HealthBugSystem.ts",
      "src/gameplay/player/SpikeBugSystem.ts",
      "src/gameplay/pacing"
    ]
  },
  {
    id: "wp4-legacy-shake",
    owner: "WP4",
    re: /CAMERA_SHAKE_TRIGGERED|hitLagTimer|hitLagScale|HitStopComponent|JuiceSystem|ParticleStrategies|ParticleRequestComponent/,
    paths: ["src"]
  },
  {
    id: "wp7-legacy-actor-art",
    owner: "WP7",
    re: /'#dffe00'|emissiveHue|0\.427|0\.555|Math\.random|performance\.now/,
    paths: [
      "src/gameplay/juice/TetherVisualizerSystem.ts",
      "src/visual/mesh/PlayerSilkVisualFactory.ts",
      "src/visual/mesh/WeaverVisualFactory.ts",
      "src/visual/systems/LegJointAnimationSystem.ts",
      "src/visual/systems/VisualStateDressingSystem.ts"
    ]
  },
  {
    id: "wp8-legacy-ui",
    owner: "WP8",
    re: /silk-(?:tension-render-tick|web-break|web-struggle|stats-updated|clear-stats|tether-damaged)|KeyboardEvent\(|canvas-confetti|cursor: none !important|className="[^"]*(?:bg|text)-(?:red|green|yellow)/,
    paths: ["src"]
  },
  {
    id: "int-deprecated-events",
    owner: "INT",
    re: /TETHER_TENSION_CHANGE|UI_CALIBRATION_STEP_CHANGED|CAMERA_SHAKE_TRIGGERED|PlayerStateHints|@tailwindcss|tailwindcss/,
    paths: ["src", "vite.config.ts", "package.json"]
  }
];

let failed = false;
console.log("gates: enforced");
for (const gate of ENFORCED) {
  const hits = gate.run();
  if (hits.length === 0) {
    console.log(`  ok    ${gate.id}`);
    continue;
  }
  failed = true;
  console.log(`  FAIL  ${gate.id}: ${gate.why}`);
  for (const h of hits.slice(0, 20)) console.log(`        ${h.file}${h.line ? ":" + h.line : ""}  ${h.text}`);
  if (hits.length > 20) console.log(`        ... ${hits.length - 20} more`);
}

console.log(`gates: pending (WP acceptance greps; ${STRICT ? "strict" : "report only"})`);
for (const gate of PENDING) {
  const hits = [];
  for (const p of gate.paths) {
    const abs = join(ROOT, p);
    if (!existsSync(abs)) continue;
    const exts = p.endsWith(".json") || p.endsWith(".ts") ? null : CODE_EXT;
    for (const h of grep(gate.re, [p], exts)) hits.push(h);
  }
  const files = new Set(hits.map((h) => h.file)).size;
  const state = hits.length === 0 ? "ok   " : STRICT ? "FAIL " : "todo ";
  console.log(`  ${state} ${gate.id} (${gate.owner}): ${hits.length} hit(s) in ${files} file(s)`);
  if (hits.length > 0 && STRICT) {
    failed = true;
    for (const h of hits.slice(0, 10)) console.log(`        ${h.file}:${h.line}  ${h.text}`);
  }
}

if (failed) {
  console.log("\ngates: FAILED");
  process.exit(1);
}
console.log("gates: OK");
