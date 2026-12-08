/**
 * GLSL for the WP4 VFX pools (05 §7.1–7.5). Registered once into
 * Effect.ShadersStore. Every shader works with no texture at all: the T15 /
 * T11 / T05 atlases are optional upgrades (an analytic SDF per cell is the
 * fallback), so the game looks finished with `public/textures/` empty.
 *
 * Instance data lives in custom thin-instance buffers (a0..a4). The mesh's
 * `matrix` buffer holds zero-scale matrices, so any other pass that renders
 * the mesh with its own shader (glow layer, depth / geometry buffers)
 * produces only degenerate triangles.
 *
 * Shader clocks: world effects read `uSimTime` (runtime.clock.simTime), so
 * they freeze with the hit-stop.
 */
import * as BABYLON from "@babylonjs/core";

export const VFX_SHADER = {
  PARTICLE: "silkSoftParticle",
  RING: "silkRingFx",
  STRAND: "silkStrand",
  DECAL: "silkDecal",
} as const;

/** T15 cell indices (06 P1-7). PLUS (16) is analytic only. */
export const PARTICLE_CELL_CODE = {
  SOFT_DOT: 0,
  STREAK: 1,
  TUFT: 2,
  FIBRE: 3,
  CHIP: 5,
  GLASS: 7,
  ASH: 8,
  PUFF: 9,
  RING: 13,
  PLUS: 16,
} as const;

export const RING_VARIANT_CODE = { SOLID: 0, HATCHED: 1, NOTCHED_3: 2, STAR: 3 } as const;

export const DECAL_GLYPH_CODE = {
  RADIAL_WEB: 0,
  FIBRE_FAN: 1,
  CRACK: 2,
  RING_NOTCHED_3: 3,
  RING_HATCHED: 4,
  RING_SOLID: 5,
  SMEAR: 6,
} as const;

const DERIV = "#extension GL_OES_standard_derivatives : enable\n";

// ---------------------------------------------------------------------------
// Soft particles
// ---------------------------------------------------------------------------

const PARTICLE_VS = `
precision highp float;
attribute vec3 position;
attribute vec4 a0; // pos.xyz, size
attribute vec4 a1; // vel.xyz, rotation
attribute vec4 a2; // rgb (linear, HDR), alpha
attribute vec4 a3; // cell, stretchK, age01, softness
uniform mat4 viewProjection;
uniform mat4 view;
uniform mat4 projection;
uniform float uMaxScreenFrac;
varying vec2 vUv;
varying vec4 vColor;
varying float vCell;
varying float vSoft;
void main(void) {
  vec3 right = vec3(view[0][0], view[1][0], view[2][0]);
  vec3 up = vec3(view[0][1], view[1][1], view[2][1]);
  vec2 vs = vec2(dot(a1.xyz, right), dot(a1.xyz, up));
  float sp = length(vs);
  vec2 axis = sp > 0.0001 && a3.y > 0.0 ? vs / sp : vec2(cos(a1.w), sin(a1.w));
  float stretch = 1.0 + a3.y * sp;
  // Overdraw guard (05 §7.1): projected size <= uMaxScreenFrac of the viewport height.
  vec4 centre = viewProjection * vec4(a0.xyz, 1.0);
  float maxWorld = uMaxScreenFrac * 2.0 * max(centre.w, 0.001) / max(projection[1][1], 0.001);
  float size = min(a0.w, maxWorld);
  vec2 local = vec2(position.x * stretch, position.y);
  vec2 r = vec2(local.x * axis.x - local.y * axis.y, local.x * axis.y + local.y * axis.x);
  vec3 world = a0.xyz + (right * r.x + up * r.y) * size;
  gl_Position = viewProjection * vec4(world, 1.0);
  vUv = position.xy;
  vColor = a2;
  vCell = a3.x;
  vSoft = a3.w;
}
`;

const PARTICLE_FS = `
precision highp float;
varying vec2 vUv;
varying vec4 vColor;
varying float vCell;
varying float vSoft;
uniform sampler2D uAtlas;
uniform float uUseAtlas;
uniform float uPremul;

float gauss(float r, float s) { return exp(-(r * r) / (2.0 * s * s)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

float shape(float cell, vec2 p) {
  float r = length(p);
  if (cell < 0.5) return gauss(r, 0.22);                                     // SOFT_DOT
  if (cell < 1.5) {                                                           // STREAK (+U head)
    float body = gauss(p.y, 0.11) * smoothstep(0.5, 0.15, abs(p.x));
    return body * (0.45 + 0.55 * smoothstep(-0.5, 0.35, p.x));
  }
  if (cell < 2.5) {                                                           // TUFT
    float a = atan(p.y, p.x);
    float fib = 0.75 + 0.25 * sin(a * 9.0 + r * 18.0);
    return gauss(r, 0.2) * fib;
  }
  if (cell < 3.5) {                                                           // FIBRE
    float d = abs(p.y - 0.16 * sin(p.x * 7.0));
    return smoothstep(0.07, 0.0, d) * smoothstep(0.5, 0.3, abs(p.x));
  }
  if (cell < 5.5) {                                                           // CHIP (angular shell fragment)
    float d = max(max(-p.y - 0.28, p.y * 0.8 + p.x * 0.9 - 0.22), -p.x * 1.1 + p.y * 0.4 - 0.3);
    float curve = length(p - vec2(-0.05, 0.5)) - 0.62;
    d = max(d, curve);
    return smoothstep(0.05, -0.03, d);
  }
  if (cell < 7.5) {                                                           // GLASS (sliver)
    float d = abs(p.x) * 0.35 + abs(p.y) - 0.16;
    return smoothstep(0.03, -0.02, d) * (0.6 + 0.4 * step(0.0, p.x * p.y));
  }
  if (cell < 8.5) {                                                           // ASH flake
    vec2 q = abs(p);
    float d = max(q.x, q.y) - 0.3 + 0.06 * sin(p.x * 23.0 + p.y * 17.0);
    return smoothstep(0.06, -0.04, d) * 0.85;
  }
  if (cell < 9.5) {                                                           // PUFF
    float a = atan(p.y, p.x);
    float lobe = 0.85 + 0.15 * sin(a * 5.0 + 1.3);
    return gauss(r / lobe, 0.24);
  }
  if (cell < 13.5) {                                                          // RING
    return smoothstep(0.06, 0.0, abs(r - 0.36));
  }
  // PLUS (analytic only)
  vec2 q = abs(p);
  float d = min(max(q.x - 0.38, q.y - 0.11), max(q.x - 0.11, q.y - 0.38));
  return smoothstep(0.04, -0.02, d);
}

void main(void) {
  vec2 p = vUv; // -0.5..0.5
  float a;
  if (uUseAtlas > 0.5 && vCell < 15.5 && vCell != 0.0) {
    float c = floor(vCell + 0.5);
    vec2 cell = vec2(mod(c, 4.0), floor(c / 4.0));
    vec2 uv = (cell + (p + 0.5)) / 4.0;
    uv.y = 1.0 - uv.y;
    a = texture2D(uAtlas, uv).r;
  } else {
    a = shape(vCell, p);
  }
  // Soft edge toward the quad border so nothing ever shows a hard square.
  float edge = smoothstep(0.5, 0.5 - max(vSoft, 0.04), max(abs(p.x), abs(p.y)));
  a *= edge * vColor.a;
  if (a < 0.003) discard;
  if (uPremul > 0.5) {
    gl_FragColor = vec4(vColor.rgb * a, a);
  } else {
    gl_FragColor = vec4(vColor.rgb, a);
  }
}
`;

// ---------------------------------------------------------------------------
// Rings (SDF, anti-aliased with fwidth)
// ---------------------------------------------------------------------------

const RING_VS = `
precision highp float;
attribute vec3 position;
attribute vec4 a0; // centre.xyz, radius
attribute vec4 a1; // thickness, variant, alpha, spin
attribute vec4 a2; // rgb (HDR), unused
uniform mat4 viewProjection;
varying vec2 vP;
varying vec4 vA0;
varying vec4 vA1;
varying vec3 vColor;
void main(void) {
  float hs = a0.w + a1.x * 0.5 + 0.2;
  vec2 offs = position.xy * 2.0 * hs;
  vP = offs;
  vA0 = a0;
  vA1 = a1;
  vColor = a2.rgb;
  gl_Position = viewProjection * vec4(a0.xyz + vec3(offs, 0.0), 1.0);
}
`;

const RING_FS = `${DERIV}
precision highp float;
varying vec2 vP;
varying vec4 vA0;
varying vec4 vA1;
varying vec3 vColor;
const float TAU = 6.28318530718;
void main(void) {
  float r = length(vP);
  float radius = vA0.w;
  float th = max(vA1.x, 0.001);
  float variant = vA1.y;
  float ang = atan(vP.y, vP.x) + vA1.w;
  float d;
  if (variant > 2.5) {
    // STAR: a 4-point silk star outline plus a faint ring.
    float k = pow(abs(cos(2.0 * ang)), 6.0);
    float sr = radius * (0.42 + 0.58 * k);
    d = min(abs(r - sr) - th * 0.5, abs(r - radius) - th * 0.25);
  } else {
    d = abs(r - radius) - th * 0.5;
  }
  float aa = max(fwidth(d), 0.0015);
  float a = 1.0 - smoothstep(-aa, aa, d);
  if (variant > 0.5 && variant < 1.5) {
    // HATCHED: 45 degree stripes in world space.
    float s = fract((vP.x + vP.y) / 0.45);
    a *= smoothstep(0.42, 0.5, s) * (1.0 - smoothstep(0.92, 1.0, s)) + 0.25;
  } else if (variant > 1.5 && variant < 2.5) {
    // NOTCHED_3: three gaps.
    float seg = mod(ang, TAU / 3.0) / (TAU / 3.0);
    float gap = smoothstep(0.0, 0.06, seg) * (1.0 - smoothstep(0.94, 1.0, seg));
    a *= gap;
  }
  a *= vA1.z;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor * a, a);
}
`;

// ---------------------------------------------------------------------------
// Strand ribbons
// ---------------------------------------------------------------------------

const STRAND_VS = `
precision highp float;
attribute vec3 position;     // x: side (-0.5..0.5), y: k (0 head .. 1 tail)
attribute vec4 a0;           // head.xyz, length
attribute vec4 a1;           // heading, curl, phase, width
attribute vec4 a2;           // base rgb (HDR), alpha
attribute vec4 a3;           // tip rgb (HDR), age01
attribute vec4 a4;           // flutterAmp, flutterHz, unused, unused
uniform mat4 viewProjection;
uniform float uSimTime;
varying vec4 vColor;
varying float vSide;
varying float vK;
void main(void) {
  float k = position.y;
  vec2 dir = vec2(cos(a1.x), sin(a1.x));
  vec2 perp = vec2(-dir.y, dir.x);
  float flutter = sin(uSimTime * a4.y * 6.28318 + a1.z + k * 3.0) * a4.x * k;
  float bend = a1.y * k * k + flutter;
  vec2 p = a0.xy - dir * (k * a0.w) + perp * bend;
  float w = a1.w * (1.0 - 0.55 * k);
  p += perp * position.x * w;
  gl_Position = viewProjection * vec4(p, a0.z, 1.0);
  vColor = vec4(mix(a2.rgb, a3.rgb, k), a2.a);
  vSide = position.x;
  vK = k;
}
`;

const STRAND_FS = `
precision highp float;
varying vec4 vColor;
varying float vSide;
varying float vK;
uniform sampler2D uStrandTex;
uniform float uUseStrandTex;
void main(void) {
  float across = 1.0 - smoothstep(0.25, 0.5, abs(vSide));
  float ply = 0.8 + 0.2 * sin(vK * 40.0 + vSide * 6.0);
  if (uUseStrandTex > 0.5) {
    ply = texture2D(uStrandTex, vec2(vK * 2.0, vSide + 0.5)).r;
  }
  float tipFade = 1.0 - smoothstep(0.75, 1.0, vK);
  float a = across * ply * tipFade * vColor.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor.rgb, a);
}
`;

// ---------------------------------------------------------------------------
// Decals (alpha or multiply), analytic glyphs with optional T11 / T05
// ---------------------------------------------------------------------------

const DECAL_VS = `
precision highp float;
attribute vec3 position;
attribute vec4 a0; // centre.xyz, rotation
attribute vec4 a1; // sizeX, sizeY, glyph, alpha
attribute vec4 a2; // rgb, seed
uniform mat4 viewProjection;
varying vec2 vUv;
varying vec4 vA1;
varying vec4 vA2;
void main(void) {
  vec2 local = position.xy * a1.xy;
  float c = cos(a0.w);
  float s = sin(a0.w);
  vec2 r = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  gl_Position = viewProjection * vec4(a0.xyz + vec3(r, 0.0), 1.0);
  vUv = position.xy;
  vA1 = a1;
  vA2 = a2;
}
`;

const DECAL_FS = `${DERIV}
precision highp float;
varying vec2 vUv;
varying vec4 vA1;
varying vec4 vA2;
uniform float uMultiply;
uniform sampler2D uWeb;
uniform float uUseWeb;
uniform sampler2D uGrime;
uniform float uUseGrime;
const float TAU = 6.28318530718;
float hash(float n) { return fract(sin(n) * 43758.5453); }
float line(vec2 p, vec2 a, vec2 b, float w) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  float d = length(pa - ba * h);
  return 1.0 - smoothstep(w * 0.5, w, d);
}
float glyph(float g, vec2 p, float seed) {
  float r = length(p);
  float ang = atan(p.y, p.x);
  float edge = 1.0 - smoothstep(0.42, 0.5, r);
  if (g < 0.5) {
    // RADIAL_WEB: 12 spokes and 5 sagging rings.
    float spokes = 1.0 - smoothstep(0.0, 0.025, abs(sin(ang * 6.0)) * r);
    float ringR = r * 10.0 + 0.15 * sin(ang * 12.0);
    float rings = 1.0 - smoothstep(0.0, 0.12, abs(fract(ringR) - 0.5) * 2.0 - 0.8);
    return max(spokes, rings * step(0.08, r)) * edge;
  }
  if (g < 1.5) {
    // FIBRE_FAN: six fibres fanning from the base.
    float a = 0.0;
    for (int i = 0; i < 6; i++) {
      float t = (float(i) - 2.5) * 0.18 + (hash(seed + float(i)) - 0.5) * 0.08;
      a = max(a, line(p, vec2(0.0, -0.45), vec2(sin(t) * 0.45, -0.45 + cos(t) * 0.85), 0.03));
    }
    return a;
  }
  if (g < 2.5) {
    // CRACK: a jagged main fissure with two branches.
    float a = 0.0;
    vec2 prev = vec2(-0.45, (hash(seed) - 0.5) * 0.2);
    for (int i = 1; i <= 6; i++) {
      float fx = -0.45 + float(i) * 0.15;
      vec2 nxt = vec2(fx, (hash(seed + float(i) * 3.1) - 0.5) * 0.35);
      a = max(a, line(p, prev, nxt, 0.035));
      if (i == 2 || i == 4) {
        vec2 br = nxt + vec2(0.12, (hash(seed + float(i)) - 0.5) * 0.6);
        a = max(a, line(p, nxt, br, 0.022));
      }
      prev = nxt;
    }
    float stain = exp(-r * r / 0.05) * 0.35;
    return max(a, stain);
  }
  if (g < 5.5) {
    float d = abs(r - 0.4) - 0.04;
    float aa = max(fwidth(d), 0.002);
    float a = 1.0 - smoothstep(-aa, aa, d);
    if (g < 3.5) {
      float seg = mod(ang, TAU / 3.0) / (TAU / 3.0);
      a *= smoothstep(0.0, 0.06, seg) * (1.0 - smoothstep(0.94, 1.0, seg));
    } else if (g < 4.5) {
      float s = fract((p.x + p.y) * 7.0);
      a *= step(0.5, s) * 0.8 + 0.2;
    }
    return max(a, exp(-r * r / 0.06) * 0.3);
  }
  // SMEAR: soft vertical ellipse with streaks.
  float e = exp(-(p.x * p.x / 0.05 + p.y * p.y / 0.12));
  float streak = 0.75 + 0.25 * sin(p.x * 60.0 + seed);
  return e * streak;
}
void main(void) {
  vec2 p = vUv;
  float g = vA1.z;
  float a;
  if (g < 0.5 && uUseWeb > 0.5) {
    a = texture2D(uWeb, vec2(p.x + 0.5, 0.5 - p.y)).r;
  } else if (g > 1.5 && g < 2.5 && uUseGrime > 0.5) {
    // T05 cell 10 (crack with seepage).
    vec2 uv = (vec2(2.0, 2.0) + (p + 0.5)) / 4.0;
    a = texture2D(uGrime, vec2(uv.x, 1.0 - uv.y)).r;
  } else {
    a = glyph(g, p, vA2.a);
  }
  a *= vA1.w;
  if (a < 0.003) discard;
  if (uMultiply > 0.5) {
    gl_FragColor = vec4(mix(vec3(1.0), vA2.rgb, a), 1.0);
  } else {
    gl_FragColor = vec4(vA2.rgb, a);
  }
}
`;

let registered = false;

/** Registers every VFX shader once. */
export function registerVfxShaders(): void {
  if (registered) return;
  registered = true;
  const store = BABYLON.Effect.ShadersStore;
  store[`${VFX_SHADER.PARTICLE}VertexShader`] = PARTICLE_VS;
  store[`${VFX_SHADER.PARTICLE}FragmentShader`] = PARTICLE_FS;
  store[`${VFX_SHADER.RING}VertexShader`] = RING_VS;
  store[`${VFX_SHADER.RING}FragmentShader`] = RING_FS;
  store[`${VFX_SHADER.STRAND}VertexShader`] = STRAND_VS;
  store[`${VFX_SHADER.STRAND}FragmentShader`] = STRAND_FS;
  store[`${VFX_SHADER.DECAL}VertexShader`] = DECAL_VS;
  store[`${VFX_SHADER.DECAL}FragmentShader`] = DECAL_FS;
}

/**
 * Creates a mesh for thin-instanced VFX: `capacity` zero-scale matrices (so
 * foreign passes rasterize nothing) and one dynamic Float32 buffer per custom
 * attribute. Never culled, never pickable, not a shadow caster.
 */
export function createInstancedVfxMesh(
  name: string,
  geometry: BABYLON.VertexData,
  scene: BABYLON.Scene,
  capacity: number,
  attributes: ReadonlyArray<{ name: string; buffer: Float32Array }>
): BABYLON.Mesh {
  const mesh = new BABYLON.Mesh(name, scene);
  geometry.applyToMesh(mesh, false);
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.doNotSyncBoundingInfo = true;
  mesh.receiveShadows = false;
  const zero = new Float32Array(capacity * 16); // zero-scale matrices: degenerate in any foreign pass
  mesh.thinInstanceSetBuffer("matrix", zero, 16, true);
  for (const a of attributes) {
    mesh.thinInstanceSetBuffer(a.name, a.buffer, 4, false);
  }
  mesh.thinInstanceCount = 0;
  return mesh;
}

/** Unit quad in xy, corners at ±0.5. */
export function quadGeometry(): BABYLON.VertexData {
  const vd = new BABYLON.VertexData();
  vd.positions = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
  vd.indices = [0, 1, 2, 0, 2, 3];
  return vd;
}

/** Ribbon strip: `segments` along y (0 head .. 1 tail), two columns at x = ±0.5. */
export function ribbonGeometry(segments: number): BABYLON.VertexData {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const k = i / segments;
    positions.push(-0.5, k, 0, 0.5, k, 0);
    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  const vd = new BABYLON.VertexData();
  vd.positions = positions;
  vd.indices = indices;
  return vd;
}

/** A ShaderMaterial with the WP4 defaults: unlit, depth test on, depth write off, two-sided. */
export function createVfxMaterial(
  name: string,
  shader: string,
  scene: BABYLON.Scene,
  attributes: string[],
  uniforms: string[],
  samplers: string[],
  alphaMode: number
): BABYLON.ShaderMaterial {
  const mat = new BABYLON.ShaderMaterial(
    name,
    scene,
    { vertex: shader, fragment: shader },
    { attributes: ["position", ...attributes], uniforms, samplers, needAlphaBlending: true }
  );
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mat.alphaMode = alphaMode;
  return mat;
}
