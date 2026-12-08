/**
 * Cocoon ring shader (01 §8.2): one billboard quad, one draw call, analytic
 * SDF glyphs so every state is identifiable by SHAPE in greyscale and under
 * every CVD view (02 §4):
 *
 *   ARC_NOTCH       open arc with a notch tick at 12 o'clock, fills clockwise
 *   CLOSED_CHEVRON  closed ring + an arrowhead pointing along the aim
 *   STAR            closed ring + a 4-point star at 12 + an inner rim (steady)
 *   SAWTOOTH        jagged outer edge with DANGER tips, 3 gaps open in turn
 *   SHARDS          three arc shards falling and fading
 *   + chain beads at 6 o'clock (count, with a pop on the newest)
 *
 * Everything sits on a dark VOID under-stroke (≈ 2 px) so the ring reads on
 * the brightest and darkest backgrounds alike. Colours are linear HDR
 * (post image processing tone-maps them). Owner: WP7.
 */
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import type { Scene } from "@babylonjs/core/scene";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector4 } from "@babylonjs/core/Maths/math.vector";
import { RING_DRAW, RING_FX_COCOON } from "../../core/config/actors";

const f = (n: number): string => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export const RING_GLYPH_ID = { NONE: 0, ARC_NOTCH: 1, CLOSED_CHEVRON: 2, STAR: 3, SAWTOOTH: 4, SHARDS: 5 } as const;

/** Half-size of the quad (world units): ring + chevron / beads margin. */
export const RING_QUAD_HALF = RING_FX_COCOON.RADIUS + RING_DRAW.BAND + RING_DRAW.CHEVRON_LEN + 0.45;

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
uniform vec4 uA;   // radius, band half-width, fill 0..1, glyph id
uniform vec4 uB;   // chevron angle (rad, clockwise from 12), beads, cracks 0..3, shardT 0..1
uniform vec4 uC;   // alpha, scale, world units per px, outline px
uniform vec4 uD;   // bead pop 0..1, track alpha, inner-rim on, unused
uniform vec3 fillColor;
uniform vec3 trackColor;
uniform vec3 edgeColor;
uniform vec3 outlineColor;
uniform vec3 accentColor;
uniform vec3 beadColor;

const float TAU = 6.28318530718;
const float HALF = ${f(RING_QUAD_HALF)};

vec4 over(vec4 dst, vec3 c, float m) {
  return vec4(mix(dst.rgb, c, m), max(dst.a, m));
}

// Signed distance to the arc band [a0, a1] (fractions of a turn, clockwise from 12).
float arcBand(vec2 p, float R, float hw, float a0, float a1) {
  float r = length(p);
  float a = fract(atan(p.x, p.y) / TAU + 1.0);
  float d = abs(r - R) - hw;
  if (a < a0 || a > a1) {
    // outside the arc: distance to the nearer rounded end cap (wrap-aware)
    float da0 = min(abs(a - a0), 1.0 - abs(a - a0));
    float da1 = min(abs(a - a1), 1.0 - abs(a - a1));
    float ang = (da0 < da1 ? a0 : a1) * TAU;
    d = length(p - vec2(sin(ang), cos(ang)) * R) - hw;
  }
  return d;
}

float tri(vec2 p, vec2 a, vec2 b, vec2 c) {
  vec2 e0 = b - a, e1 = c - b, e2 = a - c;
  vec2 v0 = p - a, v1 = p - b, v2 = p - c;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                   vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                   vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}

// 4-point star centred at c, outer radius ro, inner ri.
float star4(vec2 p, vec2 c, float ro, float ri) {
  vec2 q = abs(p - c);
  if (q.y > q.x) q = q.yx;
  // edge from (ro, 0) to (ri*0.7071, ri*0.7071)
  vec2 a = vec2(ro, 0.0);
  vec2 b = vec2(ri * 0.7071, ri * 0.7071);
  vec2 e = b - a;
  vec2 w = q - a;
  float h = clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
  float d = length(w - e * h);
  float s = e.x * w.y - e.y * w.x;
  return s > 0.0 ? -d : d;
}

void main(void) {
  float scale = max(uC.y, 1e-3);
  vec2 p = (vUV - 0.5) * 2.0 * HALF / scale;
  float px = uC.z / scale;
  float aa = px * 0.9;
  float R = uA.x;
  float hw = uA.y;
  float fill = uA.z;
  int glyph = int(uA.w + 0.5);
  float r = length(p);
  float a01 = fract(atan(p.x, p.y) / TAU + 1.0);

  vec4 col = vec4(outlineColor, 0.0);
  float dAll = 1e5;
  // --- band SDFs per glyph -------------------------------------------------------
  float dTrack = 1e5;
  float dFill = 1e5;
  float dEdge = 1e5;
  float dAccent = 1e5;
  vec3 fillC = fillColor;

  if (glyph == 1) {
    float notch = ${f(RING_DRAW.NOTCH_HALF)} / TAU;
    dTrack = arcBand(p, R, hw * 0.6, notch, 1.0 - notch);
    float end = notch + clamp(fill, 0.0, 1.0) * (1.0 - 2.0 * notch);
    if (fill > 0.001) dFill = arcBand(p, R, hw, notch, end);
    // notch tick at 12 o'clock
    vec2 q = p - vec2(0.0, R);
    dAccent = max(abs(q.x) - hw * 0.35, abs(q.y) - hw * 2.2);
  } else if (glyph == 2 || glyph == 3 || glyph == 4) {
    float outer = hw;
    if (glyph == 4) {
      float teeth = ${f(RING_DRAW.TEETH)};
      float t = abs(fract(a01 * teeth) - 0.5) * 2.0;     // 1 at tooth edges, 0 mid
      float tooth = (1.0 - t) * ${f(RING_DRAW.TOOTH_DEPTH)};
      float dOuter = (r - R) - (hw + tooth);
      float dInner = (R - hw) - r;
      dFill = max(dOuter, dInner);
      // three cracks (gaps) opening in turn at 2, 6 and 10 o'clock
      for (int i = 0; i < 3; i++) {
        float open = clamp(uB.z - float(i), 0.0, 1.0);
        if (open > 0.0) {
          float ca = (float(i) + 0.1667) / 3.0;
          float da = abs(fract(a01 - ca + 0.5) - 0.5) * TAU * r;
          float gap = ${f(RING_DRAW.CRACK_HALF)} * open * R;
          dFill = max(dFill, gap - da);
        }
      }
      // DANGER tips: the outer tooth region
      dEdge = max(dFill, (R + hw * 0.4) - r);
    } else {
      dFill = abs(r - R) - outer;
    }
    if (glyph == 2) {
      // arrowhead outside the ring along the aim
      float ang = uB.x;
      vec2 d = vec2(sin(ang), cos(ang));
      vec2 n = vec2(d.y, -d.x);
      vec2 q = vec2(dot(p, n), dot(p, d));
      float base = R + hw + 0.06;
      dAccent = tri(q, vec2(-${f(RING_DRAW.CHEVRON_HALF_W)}, base), vec2(${f(RING_DRAW.CHEVRON_HALF_W)}, base), vec2(0.0, base + ${f(RING_DRAW.CHEVRON_LEN)}));
    } else if (glyph == 3) {
      dAccent = star4(p, vec2(0.0, R), ${f(RING_DRAW.STAR_R)}, ${f(RING_DRAW.STAR_R * 0.28)});
      if (uD.z > 0.5) {
        float ri = R - hw - ${f(RING_DRAW.INNER_RIM)} * 1.6;
        dAccent = min(dAccent, abs(r - ri) - ${f(RING_DRAW.INNER_RIM)} * 0.5);
      }
    }
  } else if (glyph == 5) {
    // three shards, each a third of the ring minus gaps, falling and fading
    float T = uB.w;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      vec2 off = vec2((fi - 1.0) * 0.35 * T, -${f(RING_FX_COCOON.FRAY_FALL * 3.0)} * T * T * (1.0 + 0.3 * fi));
      float a0 = fi / 3.0 + 0.03;
      float a1 = (fi + 1.0) / 3.0 - 0.03;
      dFill = min(dFill, arcBand(p - off, R, hw * 0.9, a0, a1));
    }
    fillC = edgeColor;
  }

  // --- chain beads at 6 o'clock --------------------------------------------------
  float dBead = 1e5;
  int beads = int(uB.y + 0.5);
  if (glyph != 5 && beads > 0) {
    float spacing = ${f(RING_DRAW.BEAD_R * 2.6)};
    float by = -(R + hw + ${f(RING_DRAW.BEAD_GAP)});
    for (int k = 0; k < 3; k++) {
      if (k >= beads) break;
      float bx = (float(k) - (float(beads) - 1.0) * 0.5) * spacing;
      float s = 1.0;
      if (k == beads - 1 && uD.x < 1.0) {
        float u = uD.x;
        s = u < 0.6 ? (u / 0.6) * 1.2 : 1.2 - 0.2 * ((u - 0.6) / 0.4);
      }
      dBead = min(dBead, length(p - vec2(bx, by)) - ${f(RING_DRAW.BEAD_R)} * s);
    }
  }

  dAll = min(min(min(dTrack, dFill), min(dAccent, dBead)), dEdge);
  float outlinePx = uC.w * px;
  // VOID under-stroke so the ring reads on any background
  col = over(col, outlineColor, (1.0 - smoothstep(-aa, aa, dAll - outlinePx)) * ${f(RING_DRAW.OUTLINE_ALPHA)});
  col = over(col, trackColor, (1.0 - smoothstep(-aa, aa, dTrack)) * uD.y);
  col = over(col, fillC, 1.0 - smoothstep(-aa, aa, dFill));
  col = over(col, edgeColor, 1.0 - smoothstep(-aa, aa, dEdge));
  col = over(col, accentColor, 1.0 - smoothstep(-aa, aa, dAccent));
  col = over(col, beadColor, 1.0 - smoothstep(-aa, aa, dBead));
  float alpha = col.a * uC.x;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col.rgb, alpha);
}
`;

/** The ring material and the uniform objects it references (mutate in place). */
export interface RingMaterial {
  mat: ShaderMaterial;
  a: Vector4;
  b: Vector4;
  c: Vector4;
  d: Vector4;
  fill: Color3;
  track: Color3;
  edge: Color3;
  outline: Color3;
  accent: Color3;
  bead: Color3;
}

export function createRingMaterial(name: string, scene: Scene): RingMaterial {
  const mat = new ShaderMaterial(
    name,
    scene,
    { vertexSource: VERTEX, fragmentSource: FRAGMENT },
    {
      attributes: ["position", "uv"],
      uniforms: ["worldViewProjection", "uA", "uB", "uC", "uD", "fillColor", "trackColor", "edgeColor", "outlineColor", "accentColor", "beadColor"],
      needAlphaBlending: true
    }
  );
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.alphaMode = Constants.ALPHA_COMBINE;
  const r: RingMaterial = {
    mat,
    a: new Vector4(),
    b: new Vector4(),
    c: new Vector4(),
    d: new Vector4(),
    fill: new Color3(),
    track: new Color3(),
    edge: new Color3(),
    outline: new Color3(),
    accent: new Color3(),
    bead: new Color3()
  };
  mat.setVector4("uA", r.a);
  mat.setVector4("uB", r.b);
  mat.setVector4("uC", r.c);
  mat.setVector4("uD", r.d);
  mat.setColor3("fillColor", r.fill);
  mat.setColor3("trackColor", r.track);
  mat.setColor3("edgeColor", r.edge);
  mat.setColor3("outlineColor", r.outline);
  mat.setColor3("accentColor", r.accent);
  mat.setColor3("beadColor", r.bead);
  return r;
}
