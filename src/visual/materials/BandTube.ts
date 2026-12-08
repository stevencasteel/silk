/**
 * Zero-allocation dynamic tube (01 §8.3: "preallocated path arrays, zero
 * allocations"). Owner: WP7.
 *
 * `MeshBuilder.CreateTube({instance})` rebuilds a Path3D (fresh vectors) on
 * every call; this builds the ring vertices straight into preallocated
 * Float32Arrays and uploads them with `updateVerticesData`. Frames use the
 * camera axis (+Z) as the reference, which is stable for a rope that lies
 * near the play plane. UV.x runs 0 (anchor) → 1 (cocoon); UV.y wraps the
 * circumference.
 *
 * Culling: the bounding box is not recomputed per frame, so the mesh is
 * always selected (`alwaysSelectAsActiveMesh`).
 */
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Scene } from "@babylonjs/core/scene";

export class BandTube {
  public readonly mesh: Mesh;
  /** Path: xyz per point. Fill, then call `commit`. */
  public readonly path: Float32Array;
  /** Radius per point. */
  public readonly radii: Float32Array;
  public readonly points: number;
  private readonly sides: number;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;

  constructor(name: string, scene: Scene, points: number, sides: number) {
    this.points = points;
    this.sides = sides;
    this.path = new Float32Array(points * 3);
    this.radii = new Float32Array(points);
    const ring = sides + 1;
    const vCount = points * ring;
    this.positions = new Float32Array(vCount * 3);
    this.normals = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const indices = new Uint32Array((points - 1) * sides * 6);
    let k = 0;
    for (let i = 0; i < points; i++) {
      for (let j = 0; j <= sides; j++) {
        const v = i * ring + j;
        uvs[v * 2] = i / (points - 1);
        uvs[v * 2 + 1] = j / sides;
        if (i < points - 1 && j < sides) {
          const a = v;
          const b = v + ring;
          indices[k++] = a;
          indices[k++] = b;
          indices[k++] = a + 1;
          indices[k++] = a + 1;
          indices[k++] = b;
          indices[k++] = b + 1;
        }
      }
    }
    this.mesh = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = this.positions;
    vd.normals = this.normals;
    vd.uvs = uvs;
    vd.indices = indices;
    vd.applyToMesh(this.mesh, true);
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.doNotSyncBoundingInfo = true;
    this.mesh.isPickable = false;
  }

  /** Rebuilds ring vertices from `path` / `radii` and uploads them. */
  public commit(): void {
    const P = this.path;
    const n = this.points;
    const s = this.sides;
    const pos = this.positions;
    const nor = this.normals;
    const ring = s + 1;
    for (let i = 0; i < n; i++) {
      const i0 = i > 0 ? i - 1 : i;
      const i1 = i < n - 1 ? i + 1 : i;
      let tx = P[i1 * 3] - P[i0 * 3];
      let ty = P[i1 * 3 + 1] - P[i0 * 3 + 1];
      let tz = P[i1 * 3 + 2] - P[i0 * 3 + 2];
      const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      // N = normalize(T × Z); fallback to X when the tangent is along Z.
      let nx = ty;
      let ny = -tx;
      let nz = 0;
      let nl = Math.sqrt(nx * nx + ny * ny);
      if (nl < 1e-4) {
        nx = 1;
        ny = 0;
        nl = 1;
      }
      nx /= nl;
      ny /= nl;
      nz /= nl;
      // B = T × N
      const bx = ty * nz - tz * ny;
      const by = tz * nx - tx * nz;
      const bz = tx * ny - ty * nx;
      const r = this.radii[i];
      const px = P[i * 3];
      const py = P[i * 3 + 1];
      const pz = P[i * 3 + 2];
      for (let j = 0; j <= s; j++) {
        const a = (j / s) * Math.PI * 2;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const ox = c * nx + sn * bx;
        const oy = c * ny + sn * by;
        const oz = c * nz + sn * bz;
        const v = (i * ring + j) * 3;
        pos[v] = px + ox * r;
        pos[v + 1] = py + oy * r;
        pos[v + 2] = pz + oz * r;
        nor[v] = ox;
        nor[v + 1] = oy;
        nor[v + 2] = oz;
      }
    }
    this.mesh.updateVerticesData(VertexBuffer.PositionKind, pos, false, false);
    this.mesh.updateVerticesData(VertexBuffer.NormalKind, nor, false, false);
  }

  /** Length of the current path (u). */
  public length(): number {
    const P = this.path;
    let L = 0;
    for (let i = 1; i < this.points; i++) {
      const dx = P[i * 3] - P[i * 3 - 3];
      const dy = P[i * 3 + 1] - P[i * 3 - 2];
      const dz = P[i * 3 + 2] - P[i * 3 - 1];
      L += Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    return L;
  }
}
