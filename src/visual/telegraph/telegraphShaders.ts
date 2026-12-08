/**
 * Telegraph decal shader (02 §3.3, 03 §5): one analytic fragment shader with
 * a mode per telegraph SHAPE. All wind-ups are the single CAUTION hue and are
 * told apart by shape (bracket, charge ball on a VOID disc, dashed lane,
 * hatched ring, columns, edge chevrons, EXPOSED silk-star); they turn DANGER
 * when live. Every fill carries timing; under reduced motion nothing crawls
 * or rotates but every fill stays (02 §4.8). Owner: WP7.
 *
 * Quads are unit planes scaled to world size; `p` is the local position in
 * world units. Colours are linear HDR (post image processing tone-maps).
 */
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import { TELEGRAPH_DRAW, TELEGRAPH_VFX } from "../../core/config/actors";

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export const TELEGRAPH_MODE = {
  RETICLE: 0,
  CHARGE: 1,
  LANE: 2,
  SHOCK: 3,
  COLUMN: 4,
  SPAWN: 5,
  EXPOSED: 6
} as const;

const D = TELEGRAPH_DRAW;
const V = TELEGRAPH_VFX;

const VERTEX = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUV;
void main(void) {
  vUV = uv;
  gl_Position = worldViewProjection * vec4(position, 1.0);
}
`;

const FRAGMENT = `
precision highp float;
varying vec2 vUV;
uniform vec4 tA;  // mode, progress 0..1, alpha, liveT in s, negative = not live
uniform vec4 tB;  // size.x, size.y (u), aux1, aux2
uniform vec4 tC;  // pips / count, variant (0 caution, 1 thorn, 2 gauze), crawl time (s), reduced motion
uniform vec4 tD;  // edge width mult (signal assist), hatch mult, locked (0/1), aux3
uniform vec3 caution;
uniform vec3 ink;
uniform vec3 danger;
uniform vec3 dangerEdge;
uniform vec3 voidC;
uniform vec3 accent;
uniform vec3 spoiled;
uniform vec3 soot;

const float TAU = 6.28318530718;

vec4 over(vec4 dst, vec3 c, float m) {
  return vec4(mix(dst.rgb, c, m), max(dst.a, m));
}
float boxSd(vec2 p, vec2 h) {
  vec2 d = abs(p) - h;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float fillOf(float d, float aa) { return 1.0 - smoothstep(-aa, aa, d); }
float hatch(vec2 p, float period) {
  float h = fract((p.x + p.y) / period);
  return smoothstep(0.42, 0.5, h) * (1.0 - smoothstep(0.92, 1.0, h));
}
// Chevron pointing +y, centred at c, half-width w, height h, stroke t.
float chevronSd(vec2 p, vec2 c, float w, float h, float t) {
  vec2 q = p - c;
  q.x = abs(q.x);
  // line from (w, -h/2) to (0, h/2)
  vec2 a = vec2(w, -h * 0.5);
  vec2 b = vec2(0.0, h * 0.5);
  vec2 e = b - a;
  vec2 v = q - a;
  float k = clamp(dot(v, e) / dot(e, e), 0.0, 1.0);
  return length(v - e * k) - t;
}
// 4-point silk star (concave flanks), outer ro.
float silkStar(vec2 p, float ro) {
  vec2 q = abs(p);
  float r = length(q);
  float a = atan(q.y, q.x);           // 0..pi/2
  float k = abs(cos(2.0 * a));        // 1 on the axes, 0 on the diagonals
  float edge = ro * (0.22 + 0.78 * pow(k, 3.0));
  return r - edge;
}
float bracketSd(vec2 p, float R, float len, float w) {
  vec2 q = abs(p);
  float d1 = boxSd(q - vec2(R - len * 0.5, R), vec2(len * 0.5, w * 0.5));
  float d2 = boxSd(q - vec2(R, R - len * 0.5), vec2(w * 0.5, len * 0.5));
  return min(d1, d2);
}

void main(void) {
  int mode = int(tA.x + 0.5);
  float prog = clamp(tA.y, 0.0, 1.0);
  float liveT = tA.w;
  bool live = liveT >= 0.0;
  vec2 size = tB.xy;
  vec2 p = (vUV - 0.5) * size;
  float aa = max(fwidth(p.x), fwidth(p.y)) * 1.2 + 1e-4;
  bool rm = tC.w > 0.5;
  float edgeMul = tD.x;
  float hatchP = ${f(D.HATCH_PERIOD)} * tD.y;
  vec4 col = vec4(voidC, 0.0);

  if (mode == 0) {
    // ---- bracket reticle (AIMED / FAN target) -------------------------------------
    float R = tB.z;
    float len = R * ${f(D.TICK_LEN)};
    float w = max(R * ${f(D.TICK_W)}, aa * 2.0) * edgeMul;
    float dB = bracketSd(p, R, len, w);
    col = over(col, ink, fillOf(dB - w * 0.9, aa) * 0.9);
    vec3 c = live ? danger : caution;
    if (live) {
      // single DANGER tick-cross for the live thornweb
      vec2 q = vec2(p.x + p.y, p.x - p.y) * 0.7071;
      float dx = min(boxSd(q, vec2(R * 0.7, w * 0.5)), boxSd(q, vec2(w * 0.5, R * 0.7)));
      col = over(col, ink, fillOf(dx - w * 0.8, aa) * 0.9);
      col = over(col, danger, fillOf(dx, aa));
    } else {
      col = over(col, c, fillOf(dB, aa));
      if (rm) {
        // progress arc instead of the close-in
        float r = length(p);
        float a01 = fract(atan(p.x, p.y) / TAU + 1.0);
        float ring = abs(r - R * 1.25) - w * 0.4;
        float m = fillOf(ring, aa) * step(a01, prog);
        col = over(col, c, m);
      }
      // fire-order pips under the bracket
      int pips = int(tC.x + 0.5);
      float pr = ${f(D.PIP_R)};
      float gap = ${f(D.PIP_GAP)};
      for (int k = 0; k < 5; k++) {
        if (k >= pips) break;
        float px = (float(k) - (float(pips) - 1.0) * 0.5) * gap;
        float dp = length(p - vec2(px, -R - gap)) - pr;
        col = over(col, ink, fillOf(dp - pr * 0.6, aa));
        col = over(col, c, fillOf(dp, aa));
      }
    }
  } else if (mode == 1) {
    // ---- charge ball on a VOID backing disc (spinneret) -----------------------------
    float ballR = tB.z;
    float r = length(p);
    float discR = ballR * ${f(V.BACKING_DISC.RADIUS_MULT)};
    col = over(col, voidC, fillOf(r - discR, aa) * ${f(V.BACKING_DISC.ALPHA)});
    float rim = abs(r - discR) - ${f(V.BACKING_DISC.RIM)} * edgeMul;
    col = over(col, mix(ink, caution, hatch(p, hatchP * 0.5)), fillOf(rim, aa));
    int variant = int(tC.y + 0.5);
    float revealed = step(${f(V.REVEAL_AT)}, prog);
    if (revealed < 0.5 || variant == 0) {
      // CAUTION shell with CAUTION_INK hatch
      vec3 shell = mix(caution, ink, hatch(p, hatchP) * 0.85);
      col = over(col, ink, fillOf(r - ballR - aa * 2.0, aa));
      col = over(col, shell, fillOf(r - ballR, aa));
    } else if (variant == 1) {
      // THORNWEB: soot shell, DANGER core, 6 barbs with pale tips
      float a = atan(p.y, p.x);
      float seg = TAU / ${f(D.BARBS)};
      float la = mod(a + seg * 0.5, seg) - seg * 0.5;
      float barbL = ${f(D.BARB_LEN)} * ballR / ${f(D.BALL_R)};
      float halfW = (1.0 - clamp((r - ballR) / barbL, 0.0, 1.0)) * 0.32;
      float dBarb = max(abs(la) * r - halfW * ballR * 0.5, r - ballR - barbL);
      float dBody = r - ballR;
      float dAll = min(dBody, dBarb);
      col = over(col, ink, fillOf(dAll - aa * 2.0, aa));
      col = over(col, soot, fillOf(dAll, aa));
      col = over(col, dangerEdge, fillOf(dBarb, aa) * smoothstep(ballR + barbL * 0.55, ballR + barbL, r));
      col = over(col, danger, fillOf(r - ballR * 0.62, aa));
    } else {
      // GAUZE: matte, fuzzy SPOILED_SILK ball, no barbs
      float fuzz = 0.06 * ballR * sin(atan(p.y, p.x) * 23.0 + r * 9.0);
      col = over(col, spoiled, fillOf(r - ballR - fuzz, aa * 3.0) * 0.95);
    }
  } else if (mode == 2) {
    // ---- lunge lane: x along (0 at the boss .. size.x), y across ---------------------
    vec2 q = vec2(p.x + size.x * 0.5, p.y);
    float W = size.y;
    float ew = ${f(V.LUNGE.EDGE_W)} * edgeMul;
    float edgeY = abs(q.y) - (W * 0.5 - ew * 0.5);
    vec3 c = live ? danger : caution;
    float fillA = live ? ${f(V.LUNGE.LIVE_FILL_ALPHA)} : ${f(V.LUNGE.FILL_ALPHA)};
    float inside = fillOf(abs(q.y) - W * 0.5, aa);
    col = over(col, live ? danger : mix(ink, caution, hatch(p, hatchP)), inside * fillA);
    float dashP = ${f(V.LUNGE.DASH + V.LUNGE.GAP)};
    float dash = live ? 1.0 : step(fract(q.x / dashP), ${f(V.LUNGE.DASH / (V.LUNGE.DASH + V.LUNGE.GAP))});
    float dEdge = abs(edgeY) - ew * 0.5;
    col = over(col, ink, fillOf(dEdge - ew * 0.8, aa) * dash * 0.9);
    col = over(col, c, fillOf(dEdge, aa) * dash);
    // centre chevrons crawling toward the target (2 Hz), frozen at lock, RM: opacity fill
    float gap = ${f(D.LANE_CHEVRON_GAP)};
    bool locked = tD.z > 0.5;
    float crawl = (rm || locked || live) ? 0.0 : tC.z * ${f(V.CHEVRON_HZ)} * gap;
    float cx = mod(q.x - crawl, gap) - gap * 0.5;
    float ch = ${f(D.LANE_CHEVRON)};
    float dC = chevronSd(vec2(q.y, cx), vec2(0.0), ch * 0.6, ch * 0.6, ch * 0.09);
    float chevA = 1.0;
    if (rm) chevA = step(q.x / max(size.x, 1e-3), prog);
    col = over(col, ink, fillOf(dC - ch * 0.08, aa) * chevA * 0.85);
    col = over(col, c, fillOf(dC, aa) * chevA);
  } else if (mode == 3) {
    // ---- shockwave: hatched ring at the TRUE radius, filling radially -----------------
    float R = tB.z;      // gameplay radius (6.8)
    float r0 = tB.w;     // body radius (4.4)
    float th = ${f(V.SHOCKWAVE.THICKNESS)} * edgeMul;
    float r = length(p);
    if (!live) {
      float reach = r0 + (R - r0) * prog;
      float band = fillOf(r - reach, aa) * (1.0 - fillOf(r - r0, aa));
      col = over(col, mix(ink, caution, hatch(p, hatchP)), band * 0.55);
      float dRing = abs(r - R) - th * 0.5;
      col = over(col, ink, fillOf(dRing - th, aa) * 0.9);
      col = over(col, mix(caution, ink, hatch(p, hatchP * 0.5) * 0.7), fillOf(dRing, aa));
    } else {
      float blast = ${f(V.SHOCKWAVE.BLAST_TIME)};
      float hold = ${f(V.SHOCKWAVE.HOLD)};
      float fade = ${f(V.SHOCKWAVE.FADE)};
      float rb = r0 + (R - r0) * clamp(liveT / blast, 0.0, 1.0);
      float k = 1.0 - clamp((liveT - blast - hold) / fade, 0.0, 1.0);
      float dRing = abs(r - rb) - th;
      col = over(col, ink, fillOf(dRing - th, aa) * k);
      col = over(col, danger, fillOf(dRing, aa) * k);
      col = over(col, dangerEdge, fillOf(abs(r - rb - th * 0.6) - th * 0.15, aa) * k);
    }
  } else if (mode == 4) {
    // ---- column (web rain / drop line): top (y = +h/2) to bottom ----------------------
    float W = size.x;
    float H = size.y;
    vec3 c = live ? danger : caution;
    float ew = ${f(V.LUNGE.EDGE_W)} * edgeMul;
    float dEdge = abs(abs(p.x) - (W * 0.5 - ew * 0.5)) - ew * 0.5;
    col = over(col, live ? danger : mix(ink, caution, hatch(p, hatchP)), fillOf(abs(p.x) - W * 0.5, aa) * (live ? 0.3 : 0.14));
    col = over(col, ink, fillOf(dEdge - ew * 0.8, aa) * 0.9);
    col = over(col, c, fillOf(dEdge, aa));
    float gap = ${f(D.COLUMN_CHEVRON * 2.2)};
    float y = H * 0.5 - p.y;   // distance from the top
    float crawl = rm ? 0.0 : tC.z * ${f(V.CHEVRON_HZ)} * gap;
    float cy = mod(y - crawl, gap) - gap * 0.5;
    float ch = min(${f(D.COLUMN_CHEVRON)}, W * 0.4);
    float dC = chevronSd(vec2(p.x, -cy), vec2(0.0), ch, ch * 0.7, ch * 0.12);
    float chevA = rm ? step(y / max(H, 1e-3), prog) : 1.0;
    int variant = int(tC.y + 0.5);
    if (variant == 2) {
      // gauze: outline chevrons
      col = over(col, ink, fillOf(abs(dC) - ch * 0.05 - aa, aa) * chevA * 0.85);
      col = over(col, c, fillOf(abs(dC) - ch * 0.04, aa) * chevA);
    } else {
      col = over(col, ink, fillOf(dC - ch * 0.08, aa) * chevA * 0.85);
      col = over(col, c, fillOf(dC, aa) * chevA);
    }
  } else if (mode == 5) {
    // ---- spawn warning: chevrons pointing inward (+y local), filling in order ----------
    int variant = int(tC.y + 0.5);
    bool hazard = variant != 2;
    float ch = ${f(D.SPAWN_CHEVRON)};
    for (int k = 0; k < 3; k++) {
      float yk = (float(k) - 1.0) * ch * 0.8;
      float dC = chevronSd(p, vec2(0.0, yk), ch * 0.7, ch * 0.5, ch * 0.1);
      float on = step(float(k) / 3.0, prog + 0.001);
      float lit = 0.35 + 0.65 * on;
      if (hazard) {
        col = over(col, ink, fillOf(dC - ch * 0.07, aa) * 0.9 * lit);
        col = over(col, caution, fillOf(dC, aa) * lit);
      } else {
        col = over(col, ink, fillOf(abs(dC) - ch * 0.08, aa) * 0.9 * lit);
        col = over(col, accent, fillOf(abs(dC) - ch * 0.035, aa) * lit);
      }
    }
  } else {
    // ---- EXPOSED: CYAN silk-star in a 4-tick bracket, depleting arc --------------------
    float R = tB.z;
    float rot = rm ? 0.0 : tC.z * ${f(V.EXPOSED_REV_PER_S)} * TAU;
    float cs = cos(rot);
    float sn = sin(rot);
    vec2 q = vec2(cs * p.x - sn * p.y, sn * p.x + cs * p.y);
    float w = R * 0.1 * edgeMul;
    float dB = bracketSd(q, R, R * 0.45, w);
    float dS = silkStar(p, R * 0.62);
    float r = length(p);
    float a01 = fract(atan(p.x, p.y) / TAU + 1.0);
    float dArc = abs(r - R * 1.3) - w * 0.35;
    float arcM = fillOf(dArc, aa) * step(a01, prog);
    col = over(col, ink, fillOf(min(dB, dS) - w * 0.8, aa) * 0.9);
    col = over(col, ink, fillOf(dArc - w * 0.5, aa) * step(a01, prog) * 0.8);
    col = over(col, accent, fillOf(dB, aa));
    col = over(col, accent, fillOf(dS, aa));
    col = over(col, accent, arcM);
  }

  float alpha = col.a * tA.z;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col.rgb, alpha);
}
`;

/** One pooled decal material and the uniform objects it references (mutate in place). */
export interface TelegraphMaterial {
  mat: ShaderMaterial;
  a: Vector4;
  b: Vector4;
  c: Vector4;
  d: Vector4;
  caution: Color3;
  ink: Color3;
  danger: Color3;
  dangerEdge: Color3;
  voidC: Color3;
  accent: Color3;
  spoiled: Color3;
  soot: Color3;
}

export function createTelegraphMaterial(name: string, scene: Scene): TelegraphMaterial {
  const mat = new ShaderMaterial(
    name,
    scene,
    { vertexSource: VERTEX, fragmentSource: FRAGMENT },
    {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "tA", "tB", "tC", "tD", "caution", "ink", "danger", "dangerEdge", "voidC", "accent", "spoiled", "soot"],
      needAlphaBlending: true
    }
  );
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.alphaMode = Constants.ALPHA_COMBINE;
  const t: TelegraphMaterial = {
    mat,
    a: new Vector4(),
    b: new Vector4(),
    c: new Vector4(),
    d: new Vector4(1, 1, 0, 0),
    caution: new Color3(),
    ink: new Color3(),
    danger: new Color3(),
    dangerEdge: new Color3(),
    voidC: new Color3(),
    accent: new Color3(),
    spoiled: new Color3(),
    soot: new Color3()
  };
  mat.setVector4("tA", t.a);
  mat.setVector4("tB", t.b);
  mat.setVector4("tC", t.c);
  mat.setVector4("tD", t.d);
  mat.setColor3("caution", t.caution);
  mat.setColor3("ink", t.ink);
  mat.setColor3("danger", t.danger);
  mat.setColor3("dangerEdge", t.dangerEdge);
  mat.setColor3("voidC", t.voidC);
  mat.setColor3("accent", t.accent);
  mat.setColor3("spoiled", t.spoiled);
  mat.setColor3("soot", t.soot);
  return t;
}
