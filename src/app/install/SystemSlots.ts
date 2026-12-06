/**
 * Global system ordering and time domains (07 §4.10). Frozen (WP0); INT is
 * the only later editor.
 *
 * SystemManager orders by `phase`, then by slot `order`. Orders are banded per
 * phase (PreStep 0–999, Input 1000–1999, Intents 2000–2999, Kinematics
 * 3000–3999, Collision 4000–4999, PhysicsStep 5000–5999, Gameplay 6000–6999,
 * RenderSync 7000–7999, PostRender 8000–8999), so slot order and phase agree.
 * Existing systems keep today's relative order exactly.
 *
 * Domains follow 05 §4.3: 'sim' systems get `clock.simDt` (0 in a hit-stop),
 * 'real' systems get `clock.realDt`.
 *
 * Unplanned systems: use an UNALLOCATED number inside your WP's reserved gap
 * (`SLOT_GAPS`), with the domain the table above implies, and pass it to
 * SystemManager through your installer as a raw `order`
 * (`{ name, slot: "WP3_GAP", order: 2155, domain: "sim", system }`).
 */
import { SystemPhase } from "../../contracts/SystemPhase";
import type { TimeDomain } from "../../core/engine/SimClock";
import type { ISystem } from "../../contracts/ISystem";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { RenderSystem } from "../../visual/scene/RenderSystem";

export type WpId = "WP0" | "WP1" | "WP2" | "WP3" | "WP4" | "WP5" | "WP6" | "WP7" | "WP8";

export interface SlotSpec {
  order: number;
  domain: TimeDomain;
  /** Expected SystemPhase (dev builds warn on mismatch). */
  phase: SystemPhase;
  owner: WpId;
  /** True for planned systems that do not exist yet. */
  planned?: boolean;
}

const P = SystemPhase;

export const SYSTEM_SLOTS = {
  // ---- PreStep -----------------------------------------------------------------
  TRANSFORM_HISTORY:     { order: 100,  domain: "sim",  phase: P.PreStep,     owner: "WP0" },

  // ---- Input -------------------------------------------------------------------
  SETTINGS_SYNC:         { order: 1050, domain: "real", phase: P.Input,       owner: "WP0" },
  INPUT_GAMEPAD:         { order: 1100, domain: "sim",  phase: P.Input,       owner: "WP1", planned: true },
  PLAYER_INPUT:          { order: 1120, domain: "sim",  phase: P.Input,       owner: "WP1" },

  // ---- Intents -----------------------------------------------------------------
  ENTITY_SPAWNER:        { order: 2100, domain: "sim",  phase: P.Intents,     owner: "WP3" },
  PACING_DIRECTOR:       { order: 2120, domain: "sim",  phase: P.Intents,     owner: "WP3", planned: true },
  ENCOUNTER_FLOW:        { order: 2140, domain: "sim",  phase: P.Intents,     owner: "WP3", planned: true },
  WEAVER_BRAIN:          { order: 2200, domain: "sim",  phase: P.Intents,     owner: "WP2" },

  // ---- Kinematics --------------------------------------------------------------
  KINEMATIC_INTEGRATION: { order: 3100, domain: "sim",  phase: P.Kinematics,  owner: "WP1" },
  ATTACK_STATE:          { order: 3120, domain: "sim",  phase: P.Kinematics,  owner: "WP1", planned: true },
  PLAYER_KINEMATICS:     { order: 3140, domain: "sim",  phase: P.Kinematics,  owner: "WP1" },
  TETHER_REELING:        { order: 3160, domain: "sim",  phase: P.Kinematics,  owner: "WP1" },
  WEAVER_TRAVERSAL:      { order: 3200, domain: "sim",  phase: P.Kinematics,  owner: "WP2" },

  // ---- Collision ---------------------------------------------------------------
  ENVIRONMENT_CLAMPING:  { order: 4100, domain: "sim",  phase: P.Collision,   owner: "WP1" },
  ATTACK_RESOLVER:       { order: 4120, domain: "sim",  phase: P.Collision,   owner: "WP1", planned: true },
  COLLISION_RESOLUTION:  { order: 4140, domain: "sim",  phase: P.Collision,   owner: "WP1" },
  VERTICAL_BOUNDARY:     { order: 4160, domain: "sim",  phase: P.Collision,   owner: "WP1" },
  TETHER_STRAIN:         { order: 4180, domain: "sim",  phase: P.Collision,   owner: "WP1" },

  // ---- PhysicsStep -------------------------------------------------------------
  KINEMATIC_COMMIT:      { order: 5100, domain: "sim",  phase: P.PhysicsStep, owner: "WP1" },

  // ---- Gameplay ----------------------------------------------------------------
  WEAVER_ACTION:         { order: 6100, domain: "sim",  phase: P.Gameplay,    owner: "WP2" },
  WALL_BUG:              { order: 6200, domain: "sim",  phase: P.Gameplay,    owner: "WP3" },
  HEALTH_BUG:            { order: 6220, domain: "sim",  phase: P.Gameplay,    owner: "WP3" },
  SPIKE_BUG:             { order: 6240, domain: "sim",  phase: P.Gameplay,    owner: "WP3" },
  TUTORIAL:              { order: 6300, domain: "sim",  phase: P.Gameplay,    owner: "WP1" },
  COMBAT:                { order: 6320, domain: "sim",  phase: P.Gameplay,    owner: "WP1" },
  HEALTH:                { order: 6340, domain: "sim",  phase: P.Gameplay,    owner: "WP1" },
  PROJECTILE:            { order: 6400, domain: "sim",  phase: P.Gameplay,    owner: "WP2" },
  GAME_DIRECTOR:         { order: 6500, domain: "sim",  phase: P.Gameplay,    owner: "WP3" },
  RUN_STATS:             { order: 6600, domain: "sim",  phase: P.Gameplay,    owner: "WP8", planned: true },

  // ---- RenderSync ----------------------------------------------------------------
  PLAYER_ANIMATION:      { order: 7100, domain: "sim",  phase: P.RenderSync,  owner: "WP7" },
  PARALLAX_SCROLL:       { order: 7120, domain: "sim",  phase: P.RenderSync,  owner: "WP6" },
  ENTITY_INTERPOLATION:  { order: 7140, domain: "sim",  phase: P.RenderSync,  owner: "WP0" },
  WEAVER_VISUAL_STATE:   { order: 7180, domain: "sim",  phase: P.RenderSync,  owner: "WP7", planned: true },
  VISUAL_STATE_DRESSING: { order: 7200, domain: "sim",  phase: P.RenderSync,  owner: "WP7" },
  LEG_JOINT_ANIMATION:   { order: 7220, domain: "sim",  phase: P.RenderSync,  owner: "WP7" },
  TETHER_VISUALIZER:     { order: 7240, domain: "sim",  phase: P.RenderSync,  owner: "WP7" },
  TELEGRAPH_VFX:         { order: 7260, domain: "sim",  phase: P.RenderSync,  owner: "WP7", planned: true },
  COCOON_RING:           { order: 7280, domain: "sim",  phase: P.RenderSync,  owner: "WP7", planned: true },
  STRIKE_RETICLE:        { order: 7300, domain: "sim",  phase: P.RenderSync,  owner: "WP7", planned: true },
  FEEDBACK_DIRECTOR:     { order: 7360, domain: "real", phase: P.RenderSync,  owner: "WP4", planned: true },
  FREEZE_STUB:           { order: 7370, domain: "real", phase: P.RenderSync,  owner: "WP4" },
  CINEMATIC_DIRECTOR:    { order: 7380, domain: "real", phase: P.RenderSync,  owner: "WP4", planned: true },
  CAMERA:                { order: 7400, domain: "real", phase: P.RenderSync,  owner: "WP4" },
  CAMERA_READOUT_SHIM:   { order: 7410, domain: "real", phase: P.RenderSync,  owner: "WP4" },
  CLOCK_BRIDGE:          { order: 7420, domain: "real", phase: P.RenderSync,  owner: "WP0" },
  JUICE:                 { order: 7500, domain: "sim",  phase: P.RenderSync,  owner: "WP4" },
  SOFT_PARTICLES:        { order: 7520, domain: "sim",  phase: P.RenderSync,  owner: "WP4", planned: true },
  RING_FX:               { order: 7540, domain: "sim",  phase: P.RenderSync,  owner: "WP4", planned: true },
  STRAND_DEBRIS:         { order: 7560, domain: "sim",  phase: P.RenderSync,  owner: "WP4", planned: true },
  DECALS:                { order: 7580, domain: "sim",  phase: P.RenderSync,  owner: "WP4", planned: true },
  WEAVER_SHATTER:        { order: 7600, domain: "sim",  phase: P.RenderSync,  owner: "WP4" },
  WEB_SHATTER:           { order: 7620, domain: "sim",  phase: P.RenderSync,  owner: "WP4" },
  HAPTICS:               { order: 7640, domain: "real", phase: P.RenderSync,  owner: "WP4" },
  LIGHTING:              { order: 7700, domain: "real", phase: P.RenderSync,  owner: "WP6" },
  PHASE_LIGHTING:        { order: 7720, domain: "real", phase: P.RenderSync,  owner: "WP6", planned: true },
  SIGNAL_ASSIST:         { order: 7740, domain: "real", phase: P.RenderSync,  owner: "WP6", planned: true },
  HUD_SYNC:              { order: 7800, domain: "real", phase: P.RenderSync,  owner: "WP8" },
  HUD_BRIDGE:            { order: 7820, domain: "real", phase: P.RenderSync,  owner: "WP8", planned: true },

  // ---- PostRender ----------------------------------------------------------------
  RENDER:                { order: 8100, domain: "real", phase: P.PostRender,  owner: "WP6" },
  AUDIO:                 { order: 8200, domain: "real", phase: P.PostRender,  owner: "WP5" },
  AUDIO_DIRECTOR:        { order: 8220, domain: "real", phase: P.PostRender,  owner: "WP5", planned: true },
  MUSIC_DIRECTOR:        { order: 8240, domain: "real", phase: P.PostRender,  owner: "WP5", planned: true },
  AMBIENCE_BED:          { order: 8260, domain: "real", phase: P.PostRender,  owner: "WP5", planned: true },
  PROFILE_PERSISTENCE:   { order: 8300, domain: "real", phase: P.PostRender,  owner: "WP8" },
} as const satisfies Record<string, SlotSpec>;

export type SlotName = keyof typeof SYSTEM_SLOTS;

/**
 * Reserved gaps: unallocated numbers each WP may use for unplanned systems
 * (10 numbers next to its systems, per phase band it works in). Inclusive.
 */
export const SLOT_GAPS: Readonly<Record<WpId, ReadonlyArray<readonly [number, number]>>> = {
  WP0: [[110, 119], [1060, 1069], [7150, 7159], [7430, 7439]],
  WP1: [[1130, 1139], [3170, 3179], [4190, 4199], [5110, 5119], [6350, 6359]],
  WP2: [[2210, 2219], [3210, 3219], [6110, 6119], [6410, 6419]],
  WP3: [[2150, 2159], [6250, 6259], [6510, 6519]],
  WP4: [[7340, 7349], [7590, 7599], [7650, 7659]],
  WP5: [[8270, 8279]],
  WP6: [[7130, 7139], [7750, 7759], [8110, 8119]],
  WP7: [[7110, 7119], [7310, 7319]],
  WP8: [[6610, 6619], [7830, 7839], [8310, 8319]],
};

/** One system to register (returned by every installer). */
export interface SystemEntry {
  name: string;
  slot: SlotName | `${WpId}_GAP`;
  system: ISystem;
  /** Only for `<WP>_GAP` slots: a number inside the WP's SLOT_GAPS range. */
  order?: number;
  /** Only for `<WP>_GAP` slots. */
  domain?: TimeDomain;
}

/** Resolves an entry's order and domain (dev builds validate gaps and phases). */
export function resolveSlot(entry: SystemEntry): { order: number; domain: TimeDomain } {
  if (entry.slot in SYSTEM_SLOTS) {
    const spec: SlotSpec = SYSTEM_SLOTS[entry.slot as SlotName];
    if (import.meta.env.DEV && spec.phase !== entry.system.phase) {
      console.warn(
        `[SystemSlots] ${entry.name} is in phase ${SystemPhase[entry.system.phase]} but slot ${entry.slot} expects ${SystemPhase[spec.phase]}.`
      );
    }
    return { order: spec.order, domain: spec.domain };
  }
  const wp = entry.slot.slice(0, 3) as WpId;
  const order = entry.order ?? Number.NaN;
  const domain = entry.domain ?? entry.system.timeDomain;
  if (import.meta.env.DEV) {
    const ok = SLOT_GAPS[wp]?.some(([a, b]) => order >= a && order <= b);
    if (!ok) throw new Error(`[SystemSlots] ${entry.name}: order ${order} is outside ${wp}'s reserved gaps.`);
    if (!domain) throw new Error(`[SystemSlots] ${entry.name}: gap slots must declare a domain.`);
  }
  return { order, domain: domain ?? "sim" };
}

/** What every installer receives (07 §4.10). */
export interface InstallContext {
  context: SystemContext;
  canvas: HTMLCanvasElement;
  renderSystem: RenderSystem;
}

/** Every installer's signature. */
export type Installer = (ctx: InstallContext) => SystemEntry[];
