/**
 * Service interfaces (07 §4.2). WP0 registers a working stub for every key
 * (`createDefaultServices`); the owning WP's installer replaces it with
 * `services.provide(key, impl)` during construction, before `initAll`.
 *
 * | key         | WP0 ships           | owner |
 * |-------------|---------------------|-------|
 * | hitStop     | real impl           | WP0 (tuned by WP4) |
 * | flash       | real impl           | WP0 (tuned by WP4) |
 * | shake       | no-op               | WP4 |
 * | postFx      | no-op               | WP6 |
 * | fxLight     | no-op               | WP6 |
 * | textures    | always null         | WP6 |
 * | glyphAtlas  | null texture        | WP7 |
 * | attackGate  | always GO           | WP3 |
 * | lanes       | always free         | WP3 |
 * | hudAnchors  | legacy (-12.5, camY + 11.5) | WP8 |
 *
 * Frozen. Babylon types are `unknown` here so UI code can import this file.
 */
import type { HitStopReason, SlowMoId } from "../core/engine/SimClock";
import type { PaletteToken } from "../core/engine/Palette";
import type { TextureId } from "../core/config/textures";
import type { GlyphName } from "../visual/palette/Glyphs";

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

export interface IHitStop {
  /** Longest wins, capped at ATTACK.HITSTOP.CAP (0.25). Takes effect from the next tick. */
  request(duration: number, reason: HitStopReason): void;
  /** Effective timeScale = min(active layers). Ramps are linear in real time. */
  slowMo(id: SlowMoId, scale: number, holdReal: number, rampOutReal: number, cooldownReal?: number): void;
  clearSlowMo(id: SlowMoId): void;
  readonly frozen: boolean;
  /** Real seconds. */
  readonly remaining: number;
}

// ---------------------------------------------------------------------------
// Photosensitivity
// ---------------------------------------------------------------------------

export type FlashKind = "FX_LIGHT" | "RIM" | "VIGNETTE" | "EXPOSURE" | "IMPACT_FRAME" | "UI";
/** DOWNGRADED: the caller uses its non-flash variant. DENIED: the caller drops the effect. */
export type FlashGrant = "GRANTED" | "MERGED" | "DOWNGRADED" | "DENIED";

export interface IFlashLimiter {
  /** kind: what is flashing; areaFrac: approx screen fraction; returns the granted form. */
  request(kind: FlashKind, areaFrac: number, intensity: number): FlashGrant;
}

// ---------------------------------------------------------------------------
// Feel (WP4) and rendering (WP6)
// ---------------------------------------------------------------------------

export type ShakeFloorId = "STRAINED" | "TOW" | "LUNGE_PREP" | "SHOCK_TELEGRAPH";

export interface IShake {
  addVoice(add: number, dur: number, dirX: number, dirY: number, hz: number, climax?: boolean): void;
  setFloor(id: ShakeFloorId, value: number, hz: number): void;
  clearFloor(id: ShakeFloorId): void;
  fovPunch(pct: number, inS: number, outS: number): void;
  rollKick(deg: number): void;
}

export interface IPostFx {
  pulseVignette(add: number, dur: number): void;      // neutral VOID vignette
  desaturate(amount: number, dur: number): void;
  chromatic(amount: number, dur: number): void;        // clamped to PHOTOSENSITIVITY.CA_MAX, 0 under RM
  exposureKick(delta: number, dur: number): void;      // clamped to EXPOSURE_KICK_MAX
  impactFrame(active: boolean): void;                  // 05 §7.7, held for the freeze
  setLowHp(active: boolean): void;                     // 0.5 Hz breathe, static under RM
}

export interface IFxLight {
  flash(token: PaletteToken, intensity: number, range: number, dur: number, x: number, y: number): void;
}

// ---------------------------------------------------------------------------
// Textures (WP6) and glyph atlas (WP7)
// ---------------------------------------------------------------------------

export interface TextureHandle {
  id: TextureId;
  texture: unknown /* BABYLON.Texture */;
  meanLinearLuma: number;
  nr?: unknown /* BABYLON.Texture, normal RGB + roughness A */;
  packed?: Record<string, unknown>; // e.g. T06m pack, T09 sheen/aniso pack
  source: "authored" | "procedural";
}

export type DomTextureId = "T14a" | "T14b" | "T18";

export interface ITextureLibrary {
  /** Resolves to null when neither an authored file nor a registered procedural fallback exists. Never rejects. */
  get(id: TextureId, scene: unknown): Promise<TextureHandle | null>;
  /** DOM URLs for T14a/T14b/T18; null when missing (UI uses its code fallback). */
  domUrl(id: DomTextureId, width: number): string | null;
  readonly manifestLoaded: Promise<void>;
  /** For the loading screen (04 §5.3). */
  bytesTotal(): number;
  bytesLoaded(): number;
}

export interface GlyphUv {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface IGlyphAtlas {
  texture(scene: unknown): unknown | null;
  uv(name: GlyphName, out: GlyphUv): void;
}

// ---------------------------------------------------------------------------
// Pacing (WP3) and HUD (WP8)
// ---------------------------------------------------------------------------

export type WeaverAttackKind =
  | "AIMED_SHOT"
  | "WHIFF_PUNISH"
  | "FAN3"
  | "FAN5"
  | "DROP_LINE"
  | "SHOCKWAVE"
  | "LUNGE"
  | "LUNGE2"
  | "COUNTER_LUNGE"
  | "WEB_RAIN"
  | "GATHER";

export interface AttackGateAnswer {
  verdict: "GO" | "WAIT" | "GO_AND_CLEAR";
  wait: number;
}

export interface IAttackGate {
  canStartAttack(kind: WeaverAttackKind, cost: number, out: AttackGateAnswer): AttackGateAnswer;
}

export interface ILaneMap {
  isFree(x0: number, x1: number, fromSim: number, toSim: number): boolean;
  reserve(x0: number, x1: number, untilSim: number, owner: number): void;
  release(owner: number): void;
}

export type HudAnchorId = "hp-next";

export interface IHudAnchors {
  worldPoint(anchor: HudAnchorId, out: { x: number; y: number }): boolean;
}

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

export interface ServiceMap {
  hitStop: IHitStop;           // WP0 real impl (tuned by WP4)
  flash: IFlashLimiter;        // WP0 real impl (tuned by WP4)
  shake: IShake;               // stub no-op → WP4
  postFx: IPostFx;             // stub no-op → WP6
  fxLight: IFxLight;           // stub no-op → WP6
  textures: ITextureLibrary;   // stub: always null → WP6
  glyphAtlas: IGlyphAtlas;     // stub: null texture → WP7
  attackGate: IAttackGate;     // stub: always GO → WP3
  lanes: ILaneMap;             // stub: always free, reserve no-op → WP3
  hudAnchors: IHudAnchors;     // stub: legacy (-12.5, camY+11.5) → WP8
}

export type ServiceKey = keyof ServiceMap;
