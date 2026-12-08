/**
 * Cocoon ring (01 §8.2, 05 §2.1, TD1). Owner: WP7. Slot COCOON_RING
 * (RenderSync, sim time: it holds through a hit-stop).
 *
 * Reads `attackReadout` only (ring glyph, charge, strain, chain, dir, power).
 *   DRAW      ARC_NOTCH filling clockwise, PEARL on a THREAD track
 *   READY     CLOSED_CHEVRON (CYAN), snap 1.15 → 1.0, 1 Hz pulse (RM: static +15%),
 *             one rim ping through the flash limiter (downgraded: thicker outline)
 *   PERFECT   STAR (ARC) + PEARL_RIM inner rim, steady (no blink)
 *   STRAINED  SAWTOOTH, DANGER tips, a gap opens per crack (RM: thickening outline)
 *   FRAY      three DANGER shards fall over 0.4 s
 *   LOOSE     the ring collapses into the chevron
 *   DROP      the arc drains at 2× and greys (ASH); HOP vanishes; TRAPPED hidden
 *   + `chain` beads at 6 o'clock, the newest pops 0 → 1.2 → 1.
 */
import * as BABYLON from "@babylonjs/core";
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { AttackPhase } from "../../contracts/Readouts";
import type { SystemContext } from "../../core/engine/SystemContext";
import { POWER_VISUALS } from "../../core/config/power";
import { ATTACK } from "../../core/config/attack";
import { RING_DRAW, RING_FX_COCOON } from "../../core/config/actors";
import { SIGNAL_EMISSIVE, palLinear } from "../../core/engine/Palette";
import { markGlow, markSignal, SignalRole } from "../meshMeta";
import { attackReadoutOf, isGrippingPhase } from "./PowerReadout";
import { approach, clamp01 } from "./Spring";
import { createRingMaterial, RING_GLYPH_ID, RING_QUAD_HALF, type RingMaterial } from "./ringShader";

const TAU = Math.PI * 2;
const RING_Z = -0.9;

const enum Mode {
  HIDDEN,
  LIVE,
  COLLAPSE,
  DRAIN,
  SHARDS
}

export class CocoonRingSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private mesh: BABYLON.Mesh | null = null;
  private ring: RingMaterial | null = null;
  private mode: Mode = Mode.HIDDEN;
  private modeT = 0;
  private prevPhase: AttackPhase = "FREE";
  private glyph = 0;
  private fill = 0;
  private alpha = 0;
  private snapT = -1;
  private pingT = -1;
  private outlineBoost = 0;
  private cracks = 0;
  private prevChain = 0;
  private beadPop = 1;
  private clock = 0;
  private dirAngle = 0;
  private readonly _c = new BABYLON.Color3();

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    const mesh = BABYLON.MeshBuilder.CreatePlane("ringCocoon", { size: RING_QUAD_HALF * 2 }, scene);
    mesh.isPickable = false;
    mesh.renderingGroupId = RING_DRAW.GROUP;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.setEnabled(false);
    markGlow(mesh, 0.7);
    markSignal(mesh, SignalRole.POWER);
    this.ring = createRingMaterial("ringCocoonMat", scene);
    mesh.material = this.ring.mat;
    palLinear("VOID", this.ring.outline);
    this.mesh = mesh;
  }

  private enter(mode: Mode): void {
    this.mode = mode;
    this.modeT = 0;
  }

  public update(dt: number): void {
    const a = attackReadoutOf(this.context.runtime);
    const phase = a.phase;
    const prev = this.prevPhase;
    this.clock += dt;
    this.modeT += dt;
    const rm = this.context.runtime.settings.reducedMotionEffective;

    if (phase !== prev) {
      if (isGrippingPhase(phase)) {
        if (!isGrippingPhase(prev)) this.cracks = 0;
        this.enter(Mode.LIVE);
        if (phase === "READY") {
          this.snapT = rm ? -1 : 0;
          // One rim ping through the photosensitivity limiter (05 §2.1: R, 120 ms).
          const grant = this.context.services.flash.request("RIM", 0.01, RING_DRAW.EDGE_I);
          if (grant === "GRANTED" || grant === "MERGED") this.pingT = 0;
          else if (grant === "DOWNGRADED") this.outlineBoost = 1;
        }
      } else if ((phase === "LOOSE" || phase === "STRIKE") && isGrippingPhase(prev)) {
        this.glyph = RING_GLYPH_ID.CLOSED_CHEVRON;
        this.enter(Mode.COLLAPSE);
      } else if (phase === "DROP" && isGrippingPhase(prev)) {
        this.enter(Mode.DRAIN);
      } else if (phase === "FRAY") {
        this.glyph = RING_GLYPH_ID.SHARDS;
        this.enter(Mode.SHARDS);
      } else if (this.mode === Mode.LIVE) {
        this.enter(Mode.HIDDEN); // HOP, TRAPPED, damage: the ring vanishes
      }
      this.prevPhase = phase;
    }

    // ---- per-mode state ---------------------------------------------------------------
    switch (this.mode) {
      case Mode.LIVE:
        this.glyph = RING_GLYPH_ID[a.ring];
        this.fill = phase === "DRAW" ? a.charge01 : 1;
        this.alpha = Math.min(1, this.alpha + dt / 0.06);
        break;
      case Mode.COLLAPSE:
        this.alpha = 1 - clamp01(this.modeT / RING_DRAW.COLLAPSE_TIME);
        if (this.modeT >= RING_DRAW.COLLAPSE_TIME) this.enter(Mode.HIDDEN);
        break;
      case Mode.DRAIN:
        this.glyph = RING_GLYPH_ID.ARC_NOTCH;
        this.fill = Math.max(0, this.fill - (dt * RING_FX_COCOON.DROP_DRAIN_MULT) / Math.max(0.1, a.drawTime || ATTACK.DRAW_TIME));
        this.alpha = this.fill > 0 ? 1 : Math.max(0, this.alpha - dt / 0.15);
        if (this.alpha <= 0) this.enter(Mode.HIDDEN);
        break;
      case Mode.SHARDS:
        this.alpha = 1 - clamp01(this.modeT / RING_FX_COCOON.FRAY_FALL);
        if (this.modeT >= RING_FX_COCOON.FRAY_FALL) this.enter(Mode.HIDDEN);
        break;
      default:
        this.alpha = Math.max(0, this.alpha - dt / 0.08);
        break;
    }

    // cracks: one gap per third of STRAIN_TIME (RM: instant, outline thickens instead)
    const crackTarget = phase === "STRAINED" ? Math.min(RING_FX_COCOON.STRAIN_GAPS, Math.floor(a.strain01 * RING_FX_COCOON.STRAIN_GAPS + 1e-3)) : 0;
    if (rm) this.cracks = crackTarget;
    else this.cracks += (crackTarget - this.cracks) * approach(18, dt);

    // beads (chain), newest pops
    if (a.chain > this.prevChain) this.beadPop = 0;
    this.prevChain = a.chain;
    if (this.beadPop < 1) this.beadPop = Math.min(1, this.beadPop + dt / RING_DRAW.BEAD_POP_TIME);

    if (this.snapT >= 0) this.snapT = this.snapT + dt > RING_DRAW.SNAP_TIME ? -1 : this.snapT + dt;
    if (this.pingT >= 0) this.pingT = this.pingT + dt > 0.12 ? -1 : this.pingT + dt;
    if (phase !== "READY") this.outlineBoost = Math.max(0, this.outlineBoost - dt * 4);
    if (a.dirX !== 0 || a.dirY !== 0) this.dirAngle = Math.atan2(a.dirX, a.dirY);
  }

  public render(): void {
    const mesh = this.mesh;
    const ring = this.ring;
    if (!mesh || !ring) return;
    const visible = this.alpha > 0.003;
    mesh.setEnabled(visible);
    if (!visible) return;
    const pNode = this.context.visualQuery.getTransformNode(this.context.refs.player);
    if (!pNode) return;
    const pos = pNode.getAbsolutePosition();
    mesh.position.set(pos.x, pos.y, pos.z + RING_Z);

    const a = attackReadoutOf(this.context.runtime);
    const rm = this.context.runtime.settings.reducedMotionEffective;
    const row = POWER_VISUALS[a.power];

    // ---- colours (TD1 tokens) ---------------------------------------------------------
    let fillI = RING_DRAW.FILL_I;
    let token = row.coreToken;
    if (this.mode === Mode.DRAIN) token = RING_DRAW.DRAIN_TOKEN;
    if (this.mode === Mode.SHARDS) token = "DANGER";
    if (this.mode === Mode.LIVE && row.ringPulseHz && rm) fillI *= 1 + RING_DRAW.RM_STATIC_BOOST;
    if (this.pingT >= 0) fillI *= 1 + 1.5 * (1 - this.pingT / 0.12);
    palLinear(token, ring.fill).scaleInPlace(fillI);
    palLinear("THREAD", ring.track).scaleInPlace(0.9);
    palLinear(row.edgeToken ?? "DANGER", ring.edge).scaleInPlace(SIGNAL_EMISSIVE.DANGER);
    if (this.glyph === RING_GLYPH_ID.STAR) palLinear("PEARL_RIM", ring.accent).scaleInPlace(RING_DRAW.EDGE_I);
    else ring.accent.copyFrom(ring.fill);
    palLinear("PEARL", this._c).scaleInPlace(RING_DRAW.FILL_I);
    ring.bead.copyFrom(this._c);

    // ---- scale: READY snap, ≤ 1 Hz pulse, LOOSE collapse ---------------------------------
    let scale = 1;
    if (this.snapT >= 0) scale *= RING_DRAW.SNAP_SCALE + (1 - RING_DRAW.SNAP_SCALE) * (this.snapT / RING_DRAW.SNAP_TIME);
    if (this.mode === Mode.LIVE && row.ringPulseHz && !rm) {
      const hz = Math.min(row.ringPulseHz, RING_FX_COCOON.PULSE_MAX_HZ);
      scale *= 1 + RING_DRAW.PULSE_SCALE * 0.5 * (1 - Math.cos(this.clock * TAU * hz));
    }
    if (this.mode === Mode.COLLAPSE) scale *= Math.max(0.05, 1 - clamp01(this.modeT / RING_DRAW.COLLAPSE_TIME));

    // ---- pixel size for the 2 px under-stroke --------------------------------------------
    const scene = mesh.getScene();
    const cam = scene.activeCamera;
    const engine = scene.getEngine();
    let wpp = 0.02;
    if (cam) {
      const dist = Math.abs(mesh.position.z - cam.position.z) || 38;
      wpp = (2 * Math.tan(cam.fov * 0.5) * dist) / Math.max(1, engine.getRenderHeight());
    }
    const strainOutline = rm && this.glyph === RING_GLYPH_ID.SAWTOOTH ? this.cracks : 0;
    const outlinePx = RING_FX_COCOON.OUTLINE_PX + 2 * this.outlineBoost + strainOutline;

    ring.a.set(RING_FX_COCOON.RADIUS, RING_DRAW.BAND * 0.5, this.fill, this.glyph);
    ring.b.set(this.dirAngle, this.mode === Mode.SHARDS ? 0 : a.chain, this.cracks, this.mode === Mode.SHARDS ? clamp01(this.modeT / RING_FX_COCOON.FRAY_FALL) : 0);
    ring.c.set(this.alpha, scale, wpp, outlinePx);
    ring.d.set(this.beadPop, RING_DRAW.TRACK_ALPHA, a.perfectOpen ? 1 : 0, 0);
  }

  public dispose(): void {
    this.mesh?.dispose();
    this.ring?.mat.dispose();
  }
}
