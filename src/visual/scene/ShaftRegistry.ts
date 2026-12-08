/**
 * What the shaft build hands to the systems that animate it (WP6 internal).
 *
 * ArenaGeometry fills it once in RenderSystem.init; ParallaxScrollSystem
 * moves its items, PhaseLightingSystem drives its lamps/Halo/beacons,
 * SignalAssistSystem scales its pools. Created by installWorldArt and shared
 * by reference, so no system looks meshes up by name any more.
 */
import type * as BABYLON from "@babylonjs/core";

/** A recycled piece of set dressing that scrolls with the shaft. */
export interface ScrollItem {
  node: BABYLON.TransformNode;
  /** Shaft-space y at offset 0. */
  initialY: number;
  /** Scroll multiplier (02 §6: L0 0.5, L1/L2 1.0, L3 1.4). */
  parallax: number;
  /** Wrap range in world units; the item lives in [bottom, bottom + range) around the camera. */
  range: number;
  bottom: number;
  /** Times the item has wrapped (absolute shaft height = initialY + cycle × range). */
  cycle: number;
  /** Called when the item wraps (recycles to the other end). */
  onWrap?: (item: ScrollItem) => void;
}

/** Follows the (smoothed) camera height; never scrolls. */
export interface LockedItem {
  node: BABYLON.TransformNode;
  baseY: number;
}

/** A texture slid along V so a camera-locked surface reads as moving. */
export interface ScrollTexture {
  tex: BABYLON.Texture;
  /** World units per texture repeat along V (UVs are baked in world units). */
  repeatLen: number;
  parallax: number;
}

export type LampSide = -1 | 1;

export interface LampRig {
  index: number;
  side: LampSide;
  item: ScrollItem;
  glass: BABYLON.StandardMaterial;
  pool: BABYLON.StandardMaterial;
  halo: BABYLON.StandardMaterial;
  glassMesh: BABYLON.AbstractMesh;
  /** 0 dead … 1 lit; eased by PhaseLightingSystem. */
  level: number;
  target: number;
  /** Seconds left before this lamp starts its fade (staggered sequences). */
  delay: number;
  lit: boolean;
}

export class ShaftRegistry {
  public readonly scrolling: ScrollItem[] = [];
  public readonly locked: LockedItem[] = [];
  public readonly textures: ScrollTexture[] = [];
  public readonly lamps: LampRig[] = [];
  /** Additive sprites (pools, halos, god-rays, beacons): kept out of the glow layer. */
  public readonly additive: BABYLON.AbstractMesh[] = [];
  /** Additive / sprite materials whose alpha Signal Assist scales (pools). */
  public poolAlphaScale = 1;
  /** Environment albedo scale (Signal Assist ENV_ALBEDO_SCALE). */
  public envScale = 1;
  public built = false;

  public clear(): void {
    this.scrolling.length = 0;
    this.locked.length = 0;
    this.textures.length = 0;
    this.lamps.length = 0;
    this.additive.length = 0;
    this.built = false;
  }
}
