/**
 * `?debug=matlab` (02 §7.3, §19.3) and the actor-art test bench. Owner: WP7.
 * Dev builds only (registered from installActorArt behind import.meta.env.DEV).
 *
 * 1. Iridescence sweep: an analytic thin-film model of the Weaver chitin
 *    (Airy reflectance of a film of IOR 1.3 over a 1.5 base, s/p averaged,
 *    integrated against CIE 1931 colour matching functions) mixed with the
 *    dielectric Fresnel by the configured intensity, over CHITIN diffuse. It
 *    samples view angles 0/45/75/85° across the min..max thickness range and
 *    FAILS any sample with hue in 60–170° and C* > 20 (no HEAL green, no
 *    CAUTION yellow). Result: `window.__silkMatLab`.
 * 2. Test bench: buttons (and `window.__silkActorLab`) to pin the player power
 *    readout (DRAW, READY, PERFECT, STRAINED cracks, FRAY, STRIKE, chain) and
 *    the Weaver's visual state / phase, and to fire one of each telegraph, so
 *    ring, reticle, band, eyes, cracks and decals can be captured in
 *    greyscale / CVD views before WP1/WP2 land.
 */
import { createElement as h, useState, type ComponentType } from "react";
import { ACTOR_MATERIALS, MATLAB } from "../../core/config/actors";
import { ATTACK } from "../../core/config/attack";
import { pal } from "../../core/engine/Palette";
import { createAttackReadout, TelegraphKind, WeaverVisualState, type AttackPhase, type AttackReadout } from "../../contracts/Readouts";
import { classifyHud, powerVisualOf, ringGlyphOf } from "../../gameplay/player/attack/AttackTuning";
import { setForcedAttackReadout } from "../player/PowerReadout";
import { forceWeaverVisualPhase, setForcedWeaverVisual } from "../weaver/WeaverVisualStateSystem";
import type { IEventBroker } from "../../contracts/ICore";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import { GameEvent } from "../../core/events/GameEvents";

// ---------------------------------------------------------------------------
// 1. Analytic iridescence sweep
// ---------------------------------------------------------------------------

/** Wyman, Sloan & Shirley (2013) multi-lobe fit of the CIE 1931 2° CMFs. */
function cmf(l: number): [number, number, number] {
  const g = (x: number, mu: number, s1: number, s2: number) => {
    const t = (x - mu) / (x < mu ? s1 : s2);
    return Math.exp(-0.5 * t * t);
  };
  const x = 1.056 * g(l, 599.8, 37.9, 31.0) + 0.362 * g(l, 442.0, 16.0, 26.7) - 0.065 * g(l, 501.1, 20.4, 26.2);
  const y = 0.821 * g(l, 568.8, 46.9, 40.5) + 0.286 * g(l, 530.9, 16.3, 31.1);
  const z = 1.217 * g(l, 437.0, 11.8, 36.0) + 0.681 * g(l, 459.0, 26.0, 13.8);
  return [x, y, z];
}

/** Airy reflectance of a thin film (n2, thickness d nm) between air and n3 at incidence cos θ1. */
function filmReflectance(lambda: number, cos1: number, n2: number, n3: number, d: number): number {
  const sin1 = Math.sqrt(Math.max(0, 1 - cos1 * cos1));
  const sin2 = sin1 / n2;
  const cos2 = Math.sqrt(Math.max(0, 1 - sin2 * sin2));
  const sin3 = sin1 / n3;
  const cos3 = Math.sqrt(Math.max(0, 1 - sin3 * sin3));
  const delta = (4 * Math.PI * n2 * d * cos2) / lambda;
  const one = (r12: number, r23: number) => {
    // |(r12 + r23 e^{iδ}) / (1 + r12 r23 e^{iδ})|²
    const c = Math.cos(delta);
    const s = Math.sin(delta);
    const nr = r12 + r23 * c;
    const ni = r23 * s;
    const dr = 1 + r12 * r23 * c;
    const di = r12 * r23 * s;
    return (nr * nr + ni * ni) / (dr * dr + di * di);
  };
  const rs12 = (cos1 - n2 * cos2) / (cos1 + n2 * cos2);
  const rs23 = (n2 * cos2 - n3 * cos3) / (n2 * cos2 + n3 * cos3);
  const rp12 = (n2 * cos1 - cos2) / (n2 * cos1 + cos2);
  const rp23 = (n3 * cos2 - n2 * cos3) / (n3 * cos2 + n2 * cos3);
  return 0.5 * (one(rs12, rs23) + one(rp12, rp23));
}

function dielectricFresnel(cos1: number, n: number): number {
  const f0 = ((n - 1) / (n + 1)) ** 2;
  return f0 + (1 - f0) * Math.pow(1 - cos1, 5);
}

function xyzToLinearSrgb(x: number, y: number, z: number): [number, number, number] {
  return [3.2406 * x - 1.5372 * y - 0.4986 * z, -0.9689 * x + 1.8758 * y + 0.0415 * z, 0.0557 * x - 0.204 * y + 1.057 * z];
}

function linearSrgbToLab(r: number, g: number, b: number): [number, number, number] {
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const fn = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const fx = fn(X);
  const fy = fn(Y);
  const fz = fn(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export interface MatLabSample {
  angleDeg: number;
  thicknessNm: number;
  L: number;
  C: number;
  hue: number;
  fail: boolean;
}

export interface MatLabResult {
  pass: boolean;
  samples: MatLabSample[];
  config: { intensity: number; ior: number; minNm: number; maxNm: number };
}

export function runIridescenceSweep(): MatLabResult {
  const ir = ACTOR_MATERIALS.WEAVER_CHITIN.iridescence;
  const chitin = pal(ACTOR_MATERIALS.WEAVER_CHITIN.albedo);
  // normalisation: equal-energy white → Y = 1
  let yw = 0;
  for (let l = 380; l <= 780; l += 5) yw += cmf(l)[1];
  const samples: MatLabSample[] = [];
  let pass = true;
  for (const angleDeg of MATLAB.ANGLES_DEG) {
    const cos1 = Math.cos((angleDeg * Math.PI) / 180);
    for (let k = 0; k < MATLAB.THICKNESS_STEPS; k++) {
      const d = ir.minNm + ((ir.maxNm - ir.minNm) * k) / (MATLAB.THICKNESS_STEPS - 1);
      let X = 0;
      let Y = 0;
      let Z = 0;
      for (let l = 380; l <= 780; l += 5) {
        const R = filmReflectance(l, cos1, ir.ior, MATLAB.BASE_IOR, d);
        const c = cmf(l);
        X += R * c[0];
        Y += R * c[1];
        Z += R * c[2];
      }
      const [fr, fg, fb] = xyzToLinearSrgb(X / yw, Y / yw, Z / yw);
      const fd = dielectricFresnel(cos1, MATLAB.BASE_IOR);
      const mix = (irid: number) => fd + (Math.max(0, irid) - fd) * ir.intensity;
      const spec = [mix(fr), mix(fg), mix(fb)];
      const r = chitin.r * MATLAB.DIFFUSE_LIGHT + spec[0] * MATLAB.ENV_RADIANCE;
      const g = chitin.g * MATLAB.DIFFUSE_LIGHT + spec[1] * MATLAB.ENV_RADIANCE;
      const b = chitin.b * MATLAB.DIFFUSE_LIGHT + spec[2] * MATLAB.ENV_RADIANCE;
      const [L, A, B] = linearSrgbToLab(r, g, b);
      const C = Math.sqrt(A * A + B * B);
      let hue = (Math.atan2(B, A) * 180) / Math.PI;
      if (hue < 0) hue += 360;
      const fail = hue >= MATLAB.FAIL_HUE[0] && hue <= MATLAB.FAIL_HUE[1] && C > MATLAB.FAIL_CSTAR;
      if (fail) pass = false;
      samples.push({ angleDeg, thicknessNm: Math.round(d), L: +L.toFixed(1), C: +C.toFixed(1), hue: +hue.toFixed(0), fail });
    }
  }
  return { pass, samples, config: { intensity: ir.intensity, ior: ir.ior, minNm: ir.minNm, maxNm: ir.maxNm } };
}

// ---------------------------------------------------------------------------
// 2. Test bench (fake readouts, pinned Weaver states, test telegraphs)
// ---------------------------------------------------------------------------

const fake: AttackReadout = createAttackReadout();

export interface ActorLabApi {
  power(phase: AttackPhase | null, opts?: Partial<AttackReadout>): void;
  weaver(state: keyof typeof WeaverVisualState | null, kind?: keyof typeof TelegraphKind | null, windup?: number): void;
  phase(p: 1 | 2 | 3): void;
  telegraph(kind: keyof typeof TelegraphKind, opts?: { variant?: "THORNWEB" | "GAUZE"; live?: boolean; count?: number }): void;
  exposed(seconds: number): void;
}

let labId = -1000;

export function createActorLab(broker: IEventBroker, runtime: RuntimeState): ActorLabApi {
  return {
    power(phase, opts) {
      if (!phase) {
        setForcedAttackReadout(null);
        return;
      }
      Object.assign(fake, createAttackReadout(), opts ?? {});
      fake.phase = phase;
      fake.perfectOpen = opts?.perfectOpen ?? false;
      fake.charge01 = opts?.charge01 ?? (phase === "DRAW" ? 0.6 : 1);
      fake.drawTime = ATTACK.DRAW_TIME;
      fake.hud = classifyHud(phase);
      fake.power = powerVisualOf(phase, fake.perfectOpen);
      fake.ring = ringGlyphOf(phase, fake.perfectOpen);
      const w = runtime.weaverReadout;
      fake.predicted = opts?.predicted ?? "BODY";
      fake.dirX = opts?.dirX ?? 0.6;
      fake.dirY = opts?.dirY ?? 0.8;
      fake.impactX = opts?.impactX ?? (w.x || 0);
      fake.impactY = opts?.impactY ?? (w.y || 20);
      fake.aimX = fake.impactX;
      fake.aimY = fake.impactY;
      setForcedAttackReadout(fake);
    },
    weaver(state, kind, windup) {
      if (!state) {
        setForcedWeaverVisual(null);
        return;
      }
      setForcedWeaverVisual({ state: WeaverVisualState[state], kind: kind ? TelegraphKind[kind] : null, windup: windup ?? 1.4 });
    },
    phase(p) {
      forceWeaverVisualPhase(p);
    },
    telegraph(kind, opts) {
      const id = labId--;
      const w = runtime.weaverReadout;
      const k = TelegraphKind[kind];
      const ox = w.x || 0;
      const oy = w.y || 20;
      const tx = ox + 6;
      const ty = oy - 14;
      const duration = k === TelegraphKind.SPAWN_WARNING ? 1.2 : 1.4;
      broker.publish(GameEvent.TELEGRAPH_STARTED, {
        id, kind: k, originX: k === TelegraphKind.WEB_RAIN ? tx : ox, originY: k === TelegraphKind.WEB_RAIN ? oy + 8 : oy,
        targetX: tx, targetY: k === TelegraphKind.WEB_RAIN ? oy - 30 : ty, duration, demo: true, lockAt: duration - 0.2,
        variant: opts?.variant, count: opts?.count, width: undefined
      });
      if (opts?.variant) setTimeout(() => broker.publish(GameEvent.TELEGRAPH_REVEALED, { id, variant: opts.variant! }), duration * 500);
      setTimeout(() => broker.publish(GameEvent.TELEGRAPH_RESOLVED, { id, outcome: opts?.live ? "LIVE" : "FIRED" }), duration * 1000);
      if (opts?.live) setTimeout(() => broker.publish(GameEvent.TELEGRAPH_RESOLVED, { id, outcome: "HIT" }), duration * 1000 + 500);
    },
    exposed(seconds) {
      broker.publish(GameEvent.WEAVER_EXPOSED_STARTED, { duration: seconds });
      setForcedWeaverVisual({ state: WeaverVisualState.EXPOSED, kind: null, windup: 1 });
      setTimeout(() => {
        setForcedWeaverVisual(null);
        broker.publish(GameEvent.WEAVER_EXPOSED_ENDED, undefined);
      }, seconds * 1000);
    }
  };
}

declare global {
  interface Window {
    __silkMatLab?: MatLabResult;
    __silkActorLab?: ActorLabApi;
  }
}

/** The overlay registered under `?debug=matlab`. */
export function createMaterialLabOverlay(lab: ActorLabApi): ComponentType {
  const result = runIridescenceSweep();
  if (typeof window !== "undefined") {
    window.__silkMatLab = result;
    window.__silkActorLab = lab;
  }
  const btn = (label: string, onClick: () => void) =>
    h("button", { key: label, onClick, style: { margin: 2, padding: "2px 6px", font: "11px monospace", cursor: "pointer" } }, label);
  return function MaterialLabOverlay() {
    const [open, setOpen] = useState(true);
    if (!open) return h("button", { onClick: () => setOpen(true), style: { position: "fixed", right: 8, top: 8, zIndex: 9999 } }, "matlab");
    const fails = result.samples.filter((s) => s.fail).length;
    return h(
      "div",
      { style: { position: "fixed", right: 8, top: 8, zIndex: 9999, maxWidth: 380, maxHeight: "90vh", overflow: "auto", background: "black", color: "white", opacity: 0.9, font: "11px monospace", padding: 8, borderRadius: 6 } },
      h("div", { style: { fontWeight: 700 } }, `MATLAB iridescence: ${result.pass ? "PASS" : "FAIL"} (${fails} failing / ${result.samples.length})`),
      h("div", null, `intensity ${result.config.intensity}, IOR ${result.config.ior}, ${result.config.minNm}–${result.config.maxNm} nm`),
      h(
        "table",
        { style: { borderCollapse: "collapse", marginTop: 4 } },
        h("tbody", null, ...result.samples.map((s, i) => h("tr", { key: i, style: { color: s.fail ? "red" : "inherit" } },
          h("td", null, `${s.angleDeg}°`), h("td", null, `${s.thicknessNm}nm`), h("td", null, `L*${s.L}`), h("td", null, `C*${s.C}`), h("td", null, `h${s.hue}`))))
      ),
      h("div", { style: { marginTop: 6, fontWeight: 700 } }, "Power"),
      btn("DRAW", () => lab.power("DRAW", { charge01: 0.6 })),
      btn("READY", () => lab.power("READY")),
      btn("PERFECT", () => lab.power("READY", { perfectOpen: true })),
      btn("STRAIN 1", () => lab.power("STRAINED", { strain01: 0.4 })),
      btn("STRAIN 3", () => lab.power("STRAINED", { strain01: 1 })),
      btn("FRAY", () => lab.power("FRAY")),
      btn("STRIKE", () => lab.power("STRIKE")),
      btn("CHAIN 3", () => lab.power("READY", { chain: 3 })),
      btn("off", () => lab.power(null)),
      h("div", { style: { marginTop: 6, fontWeight: 700 } }, "Weaver"),
      btn("IDLE", () => lab.weaver("IDLE")),
      btn("WINDUP", () => lab.weaver("WINDUP", "AIMED_SHOT", 1.4)),
      btn("ACTIVE", () => lab.weaver("ACTIVE", "LUNGE")),
      btn("EXPOSED", () => lab.exposed(2)),
      btn("PHASE_SHIFT", () => lab.weaver("PHASE_SHIFT")),
      btn("DYING", () => lab.weaver("DYING")),
      btn("P2", () => lab.phase(2)),
      btn("P3", () => lab.phase(3)),
      btn("off", () => lab.weaver(null)),
      h("div", { style: { marginTop: 6, fontWeight: 700 } }, "Telegraphs"),
      btn("SHOT thorn", () => lab.telegraph("AIMED_SHOT", { variant: "THORNWEB" })),
      btn("SHOT gauze", () => lab.telegraph("AIMED_SHOT", { variant: "GAUZE" })),
      btn("FAN ×3", () => lab.telegraph("FAN_SHOT", { count: 3, variant: "THORNWEB" })),
      btn("LUNGE", () => lab.telegraph("LUNGE", { live: true })),
      btn("SHOCK", () => lab.telegraph("SHOCKWAVE", { live: true })),
      btn("RAIN", () => lab.telegraph("WEB_RAIN", { variant: "THORNWEB" })),
      btn("SPAWN", () => lab.telegraph("SPAWN_WARNING", { variant: "THORNWEB" })),
      btn("GATHER", () => lab.telegraph("GATHER")),
      btn("close", () => setOpen(false))
    );
  };
}
