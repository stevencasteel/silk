/**
 * Mesh metadata contract (07 §4.7, frozen). WP6's GlowLayer includes exactly
 * the meshes with `metadata.glow`; WP6's Signal Assist outlines meshes whose
 * `metadata.signal` is DANGER or CAUTION. Every factory owner tags its meshes.
 *
 * Structural typing (`{ metadata: unknown }`) keeps this file Babylon-free;
 * any Babylon Node satisfies it. Merges into existing metadata objects
 * (e.g. the `{ type, index, initialY }` scrolling tags).
 */
import { SignalRole } from "../contracts/GameplayTypes";

export { SignalRole };

export interface MeshMeta {
  glow?: { intensity: number };
  signal?: SignalRole;
  type?: string;
  initialY?: number;
  [key: string]: unknown;
}

interface HasMetadata {
  metadata: unknown;
}

function metaOf(mesh: HasMetadata): MeshMeta {
  const m = mesh.metadata;
  if (m !== null && typeof m === "object") return m as MeshMeta;
  const fresh: MeshMeta = {};
  mesh.metadata = fresh;
  return fresh;
}

/** Include the mesh in the glow layer at `intensity`. */
export function markGlow(mesh: HasMetadata, intensity: number): void {
  const meta = metaOf(mesh);
  if (meta.glow) meta.glow.intensity = intensity;
  else meta.glow = { intensity };
}

/** Remove the mesh from the glow layer. */
export function clearGlow(mesh: HasMetadata): void {
  const m = mesh.metadata;
  if (m !== null && typeof m === "object") delete (m as MeshMeta).glow;
}

/** Tag the mesh's semantic role (Signal Assist, audits). */
export function markSignal(mesh: HasMetadata, role: SignalRole): void {
  metaOf(mesh).signal = role;
}

/** Read the metadata if it is an object (null otherwise). */
export function readMeshMeta(mesh: HasMetadata): MeshMeta | null {
  const m = mesh.metadata;
  return m !== null && typeof m === "object" ? (m as MeshMeta) : null;
}
