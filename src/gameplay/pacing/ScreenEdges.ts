/**
 * Visible play-plane edges at z = 0 (03 §7.5: hazards spawn one body length
 * outside the visible edge, warnings sit on it).
 *
 * Reads the active camera directly and honours its FOV mode: the render
 * camera uses FOVMODE_HORIZONTAL_FIXED, so `fov` is the horizontal angle and
 * the visible half-height is halfWidth / aspect. (The WP0 CameraReadoutShim
 * treats fov as vertical; CONTRACT REQUEST to WP4.) Falls back to
 * `runtime.cameraReadout` when there is no camera. Zero allocation.
 */
import * as BABYLON from "@babylonjs/core";
import type { RuntimeState } from "../../core/engine/RuntimeState";
import { POST_PROCESSING_PRESETS } from "../../core/engine/ArenaConfig";

export interface ScreenEdgesOut {
  centerY: number;
  top: number;
  bottom: number;
  halfHeight: number;
  halfWidth: number;
}

export function readScreenEdges(
  scene: BABYLON.Scene | null | undefined,
  runtime: RuntimeState,
  out: ScreenEdgesOut
): ScreenEdgesOut {
  const cam = scene?.activeCamera ?? null;
  if (cam) {
    const dist = Math.max(1, Math.abs(cam.position.z));
    const aspect = Math.max(0.1, scene!.getEngine().getAspectRatio(cam));
    const t = Math.tan(cam.fov * 0.5) * dist;
    const horizontal = cam.fovMode === BABYLON.Camera.FOVMODE_HORIZONTAL_FIXED;
    out.halfWidth = horizontal ? t : t * aspect;
    out.halfHeight = horizontal ? t / aspect : t;
    out.centerY = cam.position.y;
  } else {
    const r = runtime.cameraReadout;
    out.halfHeight = r.visibleHalfHeight > 0 ? r.visibleHalfHeight : 28;
    out.halfWidth = r.visibleHalfWidth > 0 ? r.visibleHalfWidth : 16;
    out.centerY = r.visibleHalfHeight > 0 ? r.y : POST_PROCESSING_PRESETS.CAMERA.DEFAULT_POS.y;
  }
  out.top = out.centerY + out.halfHeight;
  out.bottom = out.centerY - out.halfHeight;
  return out;
}

export function createScreenEdges(): ScreenEdgesOut {
  return { centerY: 0, top: 0, bottom: 0, halfHeight: 0, halfWidth: 0 };
}
