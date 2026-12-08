import * as BABYLON from "@babylonjs/core";
import { SignalRole } from "../../contracts/GameplayTypes";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { VALUE_TARGETS } from "../../core/config/world";
import { readMeshMeta } from "../meshMeta";
import type { RenderSystem } from "../scene/RenderSystem";
import type { ShaftRegistry } from "../scene/ShaftRegistry";
import type { CvdMode, CvdSimPostProcess } from "../scene/CvdSimPostProcess";

/**
 * F9 SignalAudit (02 §4.4, D8, R5, R6). Pauses the sim, renders the current
 * frame in the four views (normal, deutan, protan, tritan), samples a 5 × 5
 * patch at every `metadata.signal` emitter and a 12 px ring around it, and
 * checks:
 *   R5 / D8  co-occurring signal pairs: worst ΔE76 ≥ 30 (A) or normal ΔL* ≥ 15
 *            (B) or a glyph exemption (C, 02 §4.3)
 *   figure   each signal ΔL* ≥ 15 from its local background, or outlined
 *   R6       central-lane environment pixels (|x| < 8 at the play plane),
 *            actors hidden: std-dev of L* < 6
 * Result: `window.__silkSignalAudit` (JSON) and a console table.
 */
const VIEWS: readonly CvdMode[] = ["OFF", "DEUTAN", "PROTAN", "TRITAN"];

/** 02 §4.3 rule C pairs (by role). */
const EXEMPT = new Set<string>([
  key(SignalRole.HEAL, SignalRole.POWER),
  key(SignalRole.HEAL, SignalRole.EXPOSED),
  key(SignalRole.HEAL, SignalRole.PLAYER),
  key(SignalRole.POWER, SignalRole.PLAYER),
  key(SignalRole.POWER, SignalRole.EXPOSED),
  key(SignalRole.BROOD, SignalRole.NEUTRAL),
]);

function key(a: SignalRole, b: SignalRole): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

interface Lab {
  L: number;
  a: number;
  b: number;
}

function srgbToLab(r8: number, g8: number, b8: number): Lab {
  const lin = (c: number): number => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const r = lin(r8);
  const g = lin(g8);
  const b = lin(b8);
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return { L: 116 * f(Y) - 16, a: 500 * (f(X) - f(Y)), b: 200 * (f(Y) - f(Z)) };
}

function dE(p: Lab, q: Lab): number {
  return Math.hypot(p.L - q.L, p.a - q.a, p.b - q.b);
}

interface Emitter {
  name: string;
  role: SignalRole;
  sx: number;
  sy: number;
  outlined: boolean;
}

async function grab(render: RenderSystem): Promise<{ px: Uint8Array; w: number; h: number } | null> {
  const engine = render.getEngine();
  const scene = render.getScene();
  if (!engine || !scene) return null;
  engine.beginFrame();
  scene.render();
  engine.endFrame();
  const w = engine.getRenderWidth();
  const h = engine.getRenderHeight();
  try {
    const data = (await engine.readPixels(0, 0, w, h, true, true)) as Uint8Array;
    return { px: data, w, h };
  } catch {
    return null;
  }
}

function sample(img: { px: Uint8Array; w: number; h: number }, sx: number, sy: number, r: number): Lab {
  let R = 0;
  let G = 0;
  let B = 0;
  let n = 0;
  const y0 = img.h - 1 - Math.round(sy); // readPixels rows are bottom-up
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const x = Math.round(sx) + dx;
      const y = y0 + dy;
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue;
      const i = (y * img.w + x) * 4;
      R += img.px[i];
      G += img.px[i + 1];
      B += img.px[i + 2];
      n++;
    }
  }
  return n > 0 ? srgbToLab(R / n, G / n, B / n) : { L: 0, a: 0, b: 0 };
}

function ring(img: { px: Uint8Array; w: number; h: number }, sx: number, sy: number, radius: number): Lab {
  let L = 0;
  let a = 0;
  let b = 0;
  for (let k = 0; k < 16; k++) {
    const t = (k / 16) * Math.PI * 2;
    const s = sample(img, sx + Math.cos(t) * radius, sy + Math.sin(t) * radius, 0);
    L += s.L;
    a += s.a;
    b += s.b;
  }
  return { L: L / 16, a: a / 16, b: b / 16 };
}

export async function runSignalAudit(
  render: RenderSystem,
  context: SystemContext,
  registry: ShaftRegistry,
  cvd: CvdSimPostProcess
): Promise<unknown> {
  const scene = render.getScene();
  const engine = render.getEngine();
  const camera = scene?.activeCamera;
  if (!scene || !engine || !camera) return null;
  context.broker.publish(GameEvent.PAUSE_REQUESTED, { paused: true, reason: "USER" });
  const prevMode = cvd.getMode();

  // Emitters on screen.
  const w = engine.getRenderWidth();
  const h = engine.getRenderHeight();
  const vp = camera.viewport.toGlobal(w, h);
  const tm = scene.getTransformMatrix();
  const emitters: Emitter[] = [];
  const tmp = new BABYLON.Vector3();
  for (const m of scene.meshes) {
    const role = readMeshMeta(m)?.signal;
    if (role === undefined || !m.isEnabled() || !m.isVisible || m.isDisposed()) continue;
    const c = m.getBoundingInfo().boundingSphere.centerWorld;
    BABYLON.Vector3.ProjectToRef(c, BABYLON.Matrix.IdentityReadOnly, tm, vp, tmp);
    if (tmp.z < 0 || tmp.z > 1 || tmp.x < 6 || tmp.y < 6 || tmp.x > w - 6 || tmp.y > h - 6) continue;
    emitters.push({ name: m.name, role, sx: tmp.x, sy: tmp.y, outlined: m.renderOutline });
  }

  const labs: Lab[][] = [];
  const bgs: Lab[] = [];
  for (const view of VIEWS) {
    cvd.setMode(view);
    const img = await grab(render);
    if (!img) continue;
    labs.push(emitters.map((e) => sample(img, e.sx, e.sy, 2)));
    if (view === "OFF") for (const e of emitters) bgs.push(ring(img, e.sx, e.sy, 12));
  }

  const failures: string[] = [];
  const pairs: unknown[] = [];
  for (let i = 0; i < emitters.length; i++) {
    for (let j = i + 1; j < emitters.length; j++) {
      const a = emitters[i];
      const b = emitters[j];
      if (a.role === b.role) continue;
      let worst = Infinity;
      for (let v = 0; v < labs.length; v++) worst = Math.min(worst, dE(labs[v][i], labs[v][j]));
      const dL = labs.length > 0 ? Math.abs(labs[0][i].L - labs[0][j].L) : 0;
      const by = worst >= VALUE_TARGETS.PAIR_DE_MIN ? "A" : dL >= VALUE_TARGETS.PAIR_DL_MIN ? "B" : EXEMPT.has(key(a.role, b.role)) ? "C" : "FAIL";
      pairs.push({ a: a.name, b: b.name, worstDE: +worst.toFixed(1), dL: +dL.toFixed(1), by });
      if (by === "FAIL") failures.push(`R5 ${a.name} × ${b.name}`);
    }
  }
  const signals = emitters.map((e, i) => {
    const dL = labs.length > 0 && bgs[i] ? Math.abs(labs[0][i].L - bgs[i].L) : 0;
    const ok = dL >= VALUE_TARGETS.SIGNAL_BG_MIN_DL || e.outlined;
    if (!ok) failures.push(`figure ${e.name} ΔL* ${dL.toFixed(1)}`);
    return { name: e.name, role: SignalRole[e.role], L: labs[0] ? +labs[0][i].L.toFixed(1) : null, bgL: bgs[i] ? +bgs[i].L.toFixed(1) : null, dL: +dL.toFixed(1), ok };
  });

  // R6: hide everything but the environment, sample the central lane.
  const env = new Set<BABYLON.AbstractMesh>();
  const addNode = (n: BABYLON.TransformNode): void => {
    if (n instanceof BABYLON.AbstractMesh) env.add(n);
    for (const c of n.getChildMeshes(false)) env.add(c);
  };
  for (const it of registry.locked) addNode(it.node);
  for (const it of registry.scrolling) addNode(it.node);
  for (const m of registry.additive) env.add(m);
  const hidden: BABYLON.AbstractMesh[] = [];
  for (const m of scene.meshes) {
    if (!env.has(m) && m.isVisible && !m.name.startsWith("halo_") && !m.name.startsWith("godRay")) {
      m.isVisible = false;
      hidden.push(m);
    }
  }
  cvd.setMode("OFF");
  const lane = await grab(render);
  for (const m of hidden) m.isVisible = true;
  let r6 = { std: 0, mean: 0, pass: true };
  if (lane) {
    // |x| < 8 at z = 0: the visible half width is ≈ 38·tan(0.4) ≈ 16.07 u.
    const halfFrac = VALUE_TARGETS.LANE_X / 16.07;
    const x0 = Math.round(w * (0.5 - halfFrac * 0.5));
    const x1 = Math.round(w * (0.5 + halfFrac * 0.5));
    const ys = [0.3, 0.4, 0.5, 0.6];
    let sum = 0;
    let sum2 = 0;
    let n = 0;
    for (const fy of ys) {
      for (let x = x0; x <= x1; x += 4) {
        const L = sample(lane, x, h * fy, 1).L;
        sum += L;
        sum2 += L * L;
        n++;
      }
    }
    const mean = sum / Math.max(1, n);
    const std = Math.sqrt(Math.max(0, sum2 / Math.max(1, n) - mean * mean));
    r6 = { std: +std.toFixed(2), mean: +mean.toFixed(1), pass: std < VALUE_TARGETS.LANE_STD_MAX };
    if (!r6.pass) failures.push(`R6 lane std ${std.toFixed(2)}`);
  }
  cvd.setMode(prevMode);

  const report = { at: new Date().toISOString(), emitters: emitters.length, signals, pairs, r6, failures: failures.length, details: failures };
  (window as unknown as { __silkSignalAudit?: unknown }).__silkSignalAudit = report;
  console.table(signals);
  console.table(pairs);
  console.info("[SignalAudit]", JSON.stringify({ r6, failures }));
  return report;
}
