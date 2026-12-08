/**
 * The tether as a living band (01 §8.3, 02 §3.1 / §7.2, 05 §7.6, TD1/TD2).
 * Owner: WP7. Slot TETHER_VISUALIZER (RenderSync, sim time).
 *
 * Everything reads `attackReadout.power` → `POWER_VISUALS` (nobody re-derives
 * power) and moves on sim time (`clock.simTime` / sim dt), so the band
 * freezes in a hit-stop and the hit's standing wave plays after it.
 *
 * - Geometry: zero-allocation BandTube, 12 sides HIGH / 8 LOW, 24 points,
 *   anchored on the spinneret (`getWeaverAbdomenTip`, 01 §6.1).
 * - Radius THINS under draw: 0.14 → 0.09 by charge01 (TD2); emissive core
 *   0.6 → 3.0 carries visibility; sag 0.6 → 0 over DRAW.
 * - STRAINED: lateral vibration amp = BASE + K × strain01 (the old
 *   `(tension − 1)` sign bug made it shrink at max strain; fixed), DANGER
 *   fresnel edge. Reduced motion caps it at 0.02.
 * - READY shimmer band (1.5 Hz, position not luminance), LOOSE contraction
 *   pulse cocoon → anchor in 0.10 s, HIT standing wave (3 nodes, 7 Hz, 0.35,
 *   0.6 s decay, ×0.3 under RM), whip-catch wobble, FRAY knot.
 * - Chain strands: `chain` helical strands (HIGH tier; ring beads carry the
 *   count on LOW).
 * - GATHER (03 §5.7): CAUTION knots crawl down the band at 2 Hz spacing and a
 *   hand-grip glyph sits above the cocoon; RM fills them in place instead.
 */
import * as BABYLON from "@babylonjs/core";
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { TelegraphKind, type AttackPhase } from "../../contracts/Readouts";
import { SystemContext } from "../../core/engine/SystemContext";
import { TransformComponent, TetherComponent } from "../../core/ecs/Components";
import { ARENA_CONFIG } from "../../core/engine/ArenaConfig";
import { GameEvent } from "../../core/events/GameEvents";
import { getWeaverAbdomenTip, SubscriptionTracker } from "../../core/utils/EngineUtils";
import { POWER_VISUALS } from "../../core/config/power";
import { ACTOR_MATERIALS, TETHER_BAND, RING_DRAW } from "../../core/config/actors";
import { WEAVER_ATTACKS } from "../../core/config/weaverAttacks";
import { SIGNAL_EMISSIVE, palLinear } from "../../core/engine/Palette";
import { getQualityTier } from "../../visual/scene/QualityTier";
import { markGlow, markSignal, SignalRole } from "../../visual/meshMeta";
import { BandTube } from "../../visual/materials/BandTube";
import { TetherBandPlugin } from "../../visual/materials/TetherBandPlugin";
import { createStrandTexture } from "../../visual/materials/StrandTexture";
import { createGlyphQuad, setGlyphRect, type GlyphQuad } from "../../visual/materials/GlyphQuadMaterial";
import { attackReadoutOf, isGrippingPhase } from "../../visual/player/PowerReadout";
import { approach, clamp01 } from "../../visual/player/Spring";
import type { GlyphUv } from "../../contracts/IServices";

const B = TETHER_BAND;
const TAU = Math.PI * 2;
const SNAP_POINTS = 12;
const STRAND_SIDES = 6;
const MAX_STRANDS = 3;

interface KnotSlot {
  mesh: BABYLON.Mesh;
  q: GlyphQuad;
}

export class TetherVisualizerSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;

  private band: BandTube | null = null;
  private strands: BandTube[] = [];
  private snapA: BandTube | null = null;
  private snapB: BandTube | null = null;
  private mat: BABYLON.PBRMaterial | null = null;
  private strandMat: BABYLON.PBRMaterial | null = null;
  private fx: TetherBandPlugin | null = null;
  private strandTex: BABYLON.Texture | null = null;
  private knots: KnotSlot[] = [];
  private grip: KnotSlot | null = null;
  private frayKnot: KnotSlot | null = null;
  private readonly subs = new SubscriptionTracker();
  private readonly lowTier = getQualityTier().name === "low";

  // ---- eased visual state --------------------------------------------------------
  private readonly core = new BABYLON.Color3();
  private coreI = POWER_VISUALS.SWING.coreEmissive;
  private radius = POWER_VISUALS.SWING.radius[0];
  private sag = B.SAG_FREE;
  private edgeI = 0;
  private readonly _c = new BABYLON.Color3();
  private strandAlpha = [0, 0, 0];

  // ---- timers (sim seconds; < 0 = idle) ---------------------------------------------
  private waveT = -1;
  private pulseT = -1;
  private catchT = -1;
  private frayT = -1;
  private snapT = -1;
  private wasAttached = true;
  private prevPhase: AttackPhase = "FREE";
  private gatherId = -1;
  private gatherT = -1;
  private gatherDur = 0;

  // ---- scratch ---------------------------------------------------------------------
  private readonly anchor = new BABYLON.Vector3();
  private readonly player = new BABYLON.Vector3();
  private readonly ctrl = new BABYLON.Vector3();
  private readonly _local = new BABYLON.Vector3();
  private readonly _q = new BABYLON.Quaternion();
  private readonly _uv: GlyphUv = { u0: 0, v0: 0, u1: 1, v1: 1 };

  constructor(private context: SystemContext) {}

  public init(): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene) return;
    const sides = this.lowTier ? ACTOR_MATERIALS.TETHER.sides.LOW : ACTOR_MATERIALS.TETHER.sides.HIGH;

    const mat = new BABYLON.PBRMaterial("tetherMat", scene);
    palLinear(ACTOR_MATERIALS.TETHER.albedo, mat.albedoColor);
    mat.metallic = ACTOR_MATERIALS.TETHER.metallic;
    mat.roughness = ACTOR_MATERIALS.TETHER.roughness;
    mat.sheen.isEnabled = true;
    mat.sheen.intensity = 0.5;
    this.strandTex = createStrandTexture(scene);
    mat.emissiveTexture = this.strandTex;
    palLinear("THREAD", this.core);
    mat.emissiveColor.copyFrom(this.core).scaleInPlace(this.coreI);
    mat.backFaceCulling = true;
    this.fx = new TetherBandPlugin(mat);
    this.mat = mat;

    this.band = new BandTube("tetherBand", scene, B.PATH_POINTS, sides);
    this.band.mesh.material = mat;
    markGlow(this.band.mesh, ACTOR_MATERIALS.TETHER.glow);
    markSignal(this.band.mesh, SignalRole.POWER);

    const strandMat = new BABYLON.PBRMaterial("tetherStrandMat", scene);
    palLinear("PEARL", strandMat.albedoColor);
    strandMat.metallic = 0;
    strandMat.roughness = 0.5;
    strandMat.alpha = 0;
    this.strandMat = strandMat;
    if (!this.lowTier) {
      for (let i = 0; i < MAX_STRANDS; i++) {
        const s = new BandTube(`tetherStrand_${i}`, scene, B.PATH_POINTS, STRAND_SIDES);
        s.mesh.material = strandMat;
        s.mesh.setEnabled(false);
        markGlow(s.mesh, ACTOR_MATERIALS.TETHER.glow * 0.5);
        this.strands.push(s);
      }
    }

    this.snapA = new BandTube("tetherSnapA", scene, SNAP_POINTS, sides);
    this.snapB = new BandTube("tetherSnapB", scene, SNAP_POINTS, sides);
    this.snapA.mesh.material = mat;
    this.snapB.mesh.material = mat;
    this.snapA.mesh.setEnabled(false);
    this.snapB.mesh.setEnabled(false);

    // GATHER knots, the grip glyph and the FRAY knot (glyph atlas quads).
    const atlas = this.context.services.glyphAtlas.texture(scene) as BABYLON.BaseTexture | null;
    const makeQuad = (name: string, size: number): KnotSlot => {
      const mesh = BABYLON.MeshBuilder.CreatePlane(name, { size }, scene);
      const q = createGlyphQuad(name + "Mat", scene, atlas);
      mesh.material = q.mat;
      mesh.renderingGroupId = RING_DRAW.GROUP;
      mesh.isPickable = false;
      mesh.setEnabled(false);
      markGlow(mesh, 0.6);
      return { mesh, q };
    };
    for (let i = 0; i < B.KNOT_POOL; i++) {
      const k = makeQuad(`tetherKnot_${i}`, B.KNOT_SIZE);
      this.context.services.glyphAtlas.uv("KNOT", this._uv);
      setGlyphRect(k.q, this._uv);
      palLinear("CAUTION", k.q.color).scaleInPlace(SIGNAL_EMISSIVE.CAUTION_START);
      palLinear("CAUTION_INK", k.q.outline);
      markSignal(k.mesh, SignalRole.CAUTION);
      this.knots.push(k);
    }
    this.grip = makeQuad("tetherGripGlyph", B.KNOT_SIZE * 1.4);
    this.context.services.glyphAtlas.uv("HAND_GRIP", this._uv);
    setGlyphRect(this.grip.q, this._uv);
    palLinear("CAUTION", this.grip.q.color).scaleInPlace(SIGNAL_EMISSIVE.CAUTION_START);
    palLinear("CAUTION_INK", this.grip.q.outline);
    this.frayKnot = makeQuad("tetherFrayKnot", B.KNOT_SIZE * 1.2);
    this.context.services.glyphAtlas.uv("KNOT_FRAYED", this._uv);
    setGlyphRect(this.frayKnot.q, this._uv);
    palLinear("DANGER", this.frayKnot.q.color).scaleInPlace(SIGNAL_EMISSIVE.DANGER);
    palLinear("VOID", this.frayKnot.q.outline);

    // Authored strand mask (T10) when present.
    void this.context.services.textures.get("T10", scene).then((h) => {
      if (h && h.source === "authored" && this.mat) {
        const t = h.texture as BABYLON.Texture;
        t.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
        this.mat.emissiveTexture = t;
      }
    });

    const b = this.context.broker;
    this.subs.add(
      b.subscribe(GameEvent.TELEGRAPH_STARTED, (e) => {
        if (e.kind !== TelegraphKind.GATHER) return;
        this.gatherId = e.id;
        this.gatherT = 0;
        this.gatherDur = e.duration;
      })
    );
    this.subs.add(
      b.subscribe(GameEvent.TELEGRAPH_RESOLVED, (e) => {
        if (e.id === this.gatherId) this.gatherT = -1;
      })
    );
    this.subs.add(b.subscribe(GameEvent.WHIP_CAUGHT, () => (this.catchT = 0)));
    this.subs.add(
      b.subscribe(GameEvent.GAME_RESET, () => {
        this.gatherT = -1;
        this.waveT = this.pulseT = this.catchT = this.frayT = this.snapT = -1;
      })
    );
  }

  // ===================================================================================
  // update (sim): timers, transitions, eased colour / radius
  // ===================================================================================

  public update(dt: number): void {
    const a = attackReadoutOf(this.context.runtime);
    const phase = a.phase;
    const prev = this.prevPhase;
    if (phase !== prev) {
      if ((phase === "LOOSE" || phase === "STRIKE") && isGrippingPhase(prev)) this.pulseT = 0;
      if (phase === "HIT") this.waveT = 0;
      if (phase === "TUMBLE" && prev === "MISS") this.catchT = 0;
      if (phase === "FRAY") this.frayT = 0;
      this.prevPhase = phase;
    }
    if (this.waveT >= 0) this.waveT = this.waveT + dt > B.WAVE_DECAY ? -1 : this.waveT + dt;
    if (this.pulseT >= 0) this.pulseT = this.pulseT + dt > B.PULSE_TIME ? -1 : this.pulseT + dt;
    if (this.catchT >= 0) this.catchT = this.catchT + dt > B.CATCH_TIME ? -1 : this.catchT + dt;
    if (this.frayT >= 0) this.frayT = this.frayT + dt > B.FRAY_KNOT_TIME ? -1 : this.frayT + dt;
    if (this.snapT >= 0) this.snapT = this.snapT + dt > B.SNAP_TIME ? -1 : this.snapT + dt;
    if (this.gatherT >= 0) {
      this.gatherT += dt;
      if (this.gatherT > this.gatherDur + WEAVER_ATTACKS.GATHER.REEL_TIME) this.gatherT = -1;
    }

    const tether = this.context.stores.get<TetherComponent>("tether").get(this.context.refs.player);
    if (tether) {
      if (this.wasAttached && !tether.isAttached) this.snapT = 0;
      this.wasAttached = tether.isAttached;
    }

    // ---- colour / intensity / radius / sag targets (TD1 / TD2) ------------------
    const row = POWER_VISUALS[a.power];
    let targetI = row.coreEmissive;
    let rT = 0;
    let sagTarget = 0;
    if (a.power === "DRAW") {
      targetI = POWER_VISUALS.SWING.coreEmissive + (row.coreEmissive - POWER_VISUALS.SWING.coreEmissive) * a.charge01;
      rT = a.charge01;
      sagTarget = B.SAG_REST * (1 - a.charge01);
    } else if (a.power === "FRAY") {
      rT = clamp01(a.phaseTime / B.FRAY_KNOT_TIME);
    } else if (a.power === "SWING") {
      sagTarget = isGrippingPhase(phase) ? B.SAG_REST : B.SAG_FREE * (1 - Math.min(1, tether ? tether.tension : 0));
    }
    const k = approach(B.COLOUR_RATE, dt);
    palLinear(row.coreToken, this._c);
    BABYLON.Color3.LerpToRef(this.core, this._c, k, this.core);
    this.coreI += (targetI - this.coreI) * k;
    const rTarget = row.radius[0] + (row.radius[1] - row.radius[0]) * rT;
    this.radius += (rTarget - this.radius) * k;
    this.sag += (sagTarget - this.sag) * approach(B.COLOUR_RATE * 0.5, dt);
    this.edgeI += ((row.edgeToken ? (phase === "STRAINED" ? a.strain01 * SIGNAL_EMISSIVE.DANGER : SIGNAL_EMISSIVE.DANGER_EDGE) : 0) - this.edgeI) * k;

    const rm = this.context.runtime.settings.reducedMotionEffective;
    if (this.mat && this.fx) {
      this.mat.emissiveColor.copyFrom(this.core).scaleInPlace(this.coreI);
      const tex = this.mat.emissiveTexture as BABYLON.Texture | null;
      if (tex && !rm) tex.uOffset = (tex.uOffset - (row.scrollUps * dt) / B.STRAND_PITCH) % 1;
      this.fx.core.copyFrom(this.core).scaleInPlace(this.coreI);
      palLinear(row.edgeToken ?? "DANGER", this.fx.edge);
      this.fx.edgeIntensity = this.edgeI;
      // READY shimmer: travels cocoon → anchor at 1.5 Hz (≤ 2 Hz), static +15% under RM.
      const shimmerOn = a.power === "READY" || a.power === "PERFECT";
      if (shimmerOn && !rm) {
        const simT = this.context.runtime.clock.simTime;
        this.fx.shimmerCenter = 1 - ((simT * B.SHIMMER_HZ) % 1);
        this.fx.shimmerWidth = B.SHIMMER_WIDTH;
        this.fx.shimmerGain = B.SHIMMER_GAIN;
      } else {
        this.fx.shimmerGain = 0;
        if (shimmerOn) this.mat.emissiveColor.scaleInPlace(1 + RING_DRAW.RM_STATIC_BOOST);
      }
      if (this.pulseT >= 0) {
        this.fx.pulseCenter = 1 - this.pulseT / B.PULSE_TIME;
        this.fx.pulseWidth = B.PULSE_WIDTH;
        this.fx.pulseGain = B.PULSE_GAIN;
      } else {
        this.fx.pulseGain = 0;
      }
    }

    // ---- chain strands fade (HIGH) ---------------------------------------------------
    for (let i = 0; i < this.strands.length; i++) {
      const target = i < a.chain && tether?.isAttached ? 1 : 0;
      const step = dt / B.STRAND_FADE;
      this.strandAlpha[i] = clamp01(this.strandAlpha[i] + (target > this.strandAlpha[i] ? step : -step));
    }
    if (this.strandMat) {
      palLinear("PEARL", this.strandMat.emissiveColor).scaleInPlace(this.coreI * 0.5);
      let maxA = 0;
      for (let i = 0; i < this.strandAlpha.length; i++) maxA = Math.max(maxA, this.strandAlpha[i]);
      this.strandMat.alpha = maxA;
    }
  }

  // ===================================================================================
  // render: path + geometry (positions follow the interpolated nodes)
  // ===================================================================================

  private endpoints(alpha: number): boolean {
    const { stores, refs, visualQuery } = this.context;
    const pTrans = stores.get<TransformComponent>("transform").get(refs.player);
    const tether = stores.get<TetherComponent>("tether").get(refs.player);
    if (!pTrans || !tether) return false;
    const pNode = visualQuery.getTransformNode(refs.player);
    if (pNode) {
      this._local.set(0, ARENA_CONFIG.ENTITY.PLAYER_HEIGHT / 2, 0);
      BABYLON.Vector3.TransformCoordinatesToRef(this._local, pNode.computeWorldMatrix(true), this.player);
    } else {
      this.player.set(pTrans.prevX + (pTrans.x - pTrans.prevX) * alpha, pTrans.prevY + (pTrans.y - pTrans.prevY) * alpha, 0);
    }
    const wNode = visualQuery.getTransformNode(refs.weaver);
    if (wNode) {
      const q = wNode.rotationQuaternion ?? BABYLON.Quaternion.FromEulerAnglesToRef(wNode.rotation.x, wNode.rotation.y, wNode.rotation.z, this._q);
      const tip = getWeaverAbdomenTip(wNode.position.x, wNode.position.y, wNode.position.z, q.x, q.y, q.z, q.w, ARENA_CONFIG.ENTITY.WEAVER_RADIUS, 1);
      this.anchor.copyFrom(tip);
    } else {
      this.anchor.set(tether.anchorX, tether.anchorY, tether.anchorZ);
    }
    return true;
  }

  public render(alpha: number): void {
    const band = this.band;
    if (!band || !this.mat) return;
    const tether = this.context.stores.get<TetherComponent>("tether").get(this.context.refs.player);
    if (!tether || !this.endpoints(alpha)) return;

    if (!tether.isAttached) {
      band.mesh.setEnabled(false);
      for (let i = 0; i < this.strands.length; i++) this.strands[i].mesh.setEnabled(false);
      this.renderSnap();
      this.hideGlyphs();
      return;
    }
    this.snapA?.mesh.setEnabled(false);
    this.snapB?.mesh.setEnabled(false);
    band.mesh.setEnabled(true);

    const a = attackReadoutOf(this.context.runtime);
    const rm = this.context.runtime.settings.reducedMotionEffective;
    const simT = this.context.runtime.clock.simTime;
    const ax = this.anchor.x, ay = this.anchor.y, az = this.anchor.z;
    const px = this.player.x, py = this.player.y, pz = this.player.z;
    let dx = px - ax;
    let dy = py - ay;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= len;
    dy /= len;
    const nx = -dy; // in-plane normal
    const ny = dx;
    this.ctrl.set((ax + px) * 0.5, (ay + py) * 0.5 - this.sag, (az + pz) * 0.5 + B.BEZIER_DEPTH);

    // Lateral displacement amplitudes.
    let vib = 0;
    if (a.phase === "STRAINED") {
      vib = B.VIB_BASE + B.VIB_K * a.strain01;
      if (rm) vib = Math.min(B.VIB_RM_MAX, vib * B.RM_SCALE);
    }
    const vibS = vib > 0 ? Math.sin(simT * B.VIB_HZ * TAU) * vib : 0;
    let wave = 0;
    let waveC = 0;
    if (this.waveT >= 0) {
      wave = B.WAVE_AMP * (1 - this.waveT / B.WAVE_DECAY) * (rm ? B.RM_SCALE : 1);
      waveC = Math.cos(this.waveT * B.WAVE_HZ * TAU);
    }
    let wob = 0;
    if (this.catchT >= 0) wob = B.CATCH_AMP * Math.sin((this.catchT / B.CATCH_TIME) * TAU) * (rm ? B.RM_SCALE : 1);
    const pulseC = this.pulseT >= 0 ? 1 - this.pulseT / B.PULSE_TIME : -10;

    const P = band.path;
    const n = band.points;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const u = 1 - t;
      let x = u * u * ax + 2 * u * t * this.ctrl.x + t * t * px;
      let y = u * u * ay + 2 * u * t * this.ctrl.y + t * t * py;
      const z = u * u * az + 2 * u * t * this.ctrl.z + t * t * pz;
      const env = Math.sin(Math.PI * t);
      const d = env * (vibS + wob) + wave * Math.sin(B.WAVE_NODES * Math.PI * t) * waveC;
      x += nx * d;
      y += ny * d;
      P[i * 3] = x;
      P[i * 3 + 1] = y;
      P[i * 3 + 2] = z;
      const pd = (t - pulseC) / B.PULSE_WIDTH;
      band.radii[i] = this.radius * (1 - 0.35 * Math.exp(-pd * pd));
    }
    band.commit();
    const tex = this.mat.emissiveTexture as BABYLON.Texture | null;
    if (tex) tex.uScale = Math.max(1, len / B.STRAND_PITCH);

    this.renderStrands(band, len);
    this.renderGlyphs(band, rm);
  }

  private renderStrands(band: BandTube, len: number): void {
    const P = band.path;
    const n = band.points;
    for (let s = 0; s < this.strands.length; s++) {
      const strand = this.strands[s];
      const on = this.strandAlpha[s] > 0.01;
      strand.mesh.setEnabled(on);
      if (!on) continue;
      const SP = strand.path;
      const phase0 = (s * TAU) / MAX_STRANDS;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const i0 = i > 0 ? i - 1 : i;
        const i1 = i < n - 1 ? i + 1 : i;
        let tx = P[i1 * 3] - P[i0 * 3];
        let ty = P[i1 * 3 + 1] - P[i0 * 3 + 1];
        const tl = Math.sqrt(tx * tx + ty * ty) || 1;
        tx /= tl;
        ty /= tl;
        const ang = phase0 + t * len * B.STRAND_TWIST * TAU;
        const off = B.STRAND_OFFSET * Math.sin(Math.PI * Math.min(1, t * 6)) * this.strandAlpha[s];
        const c = Math.cos(ang) * off;
        SP[i * 3] = P[i * 3] - ty * c;
        SP[i * 3 + 1] = P[i * 3 + 1] + tx * c;
        SP[i * 3 + 2] = P[i * 3 + 2] + Math.sin(ang) * off;
        strand.radii[i] = B.STRAND_R;
      }
      strand.commit();
    }
  }

  /** Position along the band path at t (0 anchor .. 1 cocoon), written into out; returns tangent angle. */
  private along(band: BandTube, t: number, out: BABYLON.Vector3): number {
    const n = band.points;
    const f = clamp01(t) * (n - 1);
    const i = Math.min(n - 2, Math.floor(f));
    const r = f - i;
    const P = band.path;
    out.set(
      P[i * 3] + (P[i * 3 + 3] - P[i * 3]) * r,
      P[i * 3 + 1] + (P[i * 3 + 4] - P[i * 3 + 1]) * r,
      P[i * 3 + 2] + (P[i * 3 + 5] - P[i * 3 + 2]) * r - 0.05
    );
    return Math.atan2(P[i * 3 + 4] - P[i * 3 + 1], P[i * 3 + 3] - P[i * 3]);
  }

  private renderGlyphs(band: BandTube, rm: boolean): void {
    // GATHER knots crawl anchor → cocoon (one every 0.5 s, each over 0.6 s).
    const gathering = this.gatherT >= 0 && this.gatherT <= this.gatherDur;
    for (let i = 0; i < this.knots.length; i++) {
      const k = this.knots[i];
      if (!gathering) {
        k.mesh.setEnabled(false);
        continue;
      }
      let t: number;
      let alphaK: number;
      if (rm) {
        // Reduced motion: knots fill in place from the anchor end (opacity fill).
        t = (i + 0.5) / this.knots.length;
        alphaK = clamp01((this.gatherT - i * B.KNOT_SPACING) / B.KNOT_TRAVEL);
      } else {
        // Knot slot i carries knots i, i + POOL, ... in turn.
        const cycle = B.KNOT_SPACING * this.knots.length;
        const local = (this.gatherT - i * B.KNOT_SPACING) % cycle;
        const started = this.gatherT >= i * B.KNOT_SPACING;
        t = local / B.KNOT_TRAVEL;
        alphaK = started && t <= 1 ? Math.min(1, t * 6, (1 - t) * 6) : 0;
      }
      k.mesh.setEnabled(alphaK > 0.01);
      if (alphaK <= 0.01) continue;
      k.mesh.rotation.z = this.along(band, t, k.mesh.position);
      k.q.alphas.set(alphaK, 0.9 * alphaK);
    }
    if (this.grip) {
      this.grip.mesh.setEnabled(gathering);
      if (gathering) {
        this.grip.mesh.position.set(this.player.x, this.player.y + ARENA_CONFIG.ENTITY.PLAYER_HEIGHT * 0.9, this.player.z - 0.1);
        this.grip.q.alphas.set(1, 0.9);
      }
    }
    if (this.frayKnot) {
      const on = this.frayT >= 0;
      this.frayKnot.mesh.setEnabled(on);
      if (on) {
        this.frayKnot.mesh.rotation.z = this.along(band, 0.9, this.frayKnot.mesh.position);
        const fa = 1 - this.frayT / B.FRAY_KNOT_TIME;
        this.frayKnot.q.alphas.set(fa, 0.9 * fa);
      }
    }
  }

  private hideGlyphs(): void {
    for (let i = 0; i < this.knots.length; i++) this.knots[i].mesh.setEnabled(false);
    this.grip?.mesh.setEnabled(false);
    this.frayKnot?.mesh.setEnabled(false);
  }

  /** Legacy release: the two halves whip back and fade (deterministic, sim time). */
  private renderSnap(): void {
    const A = this.snapA;
    const Bt = this.snapB;
    if (!A || !Bt) return;
    const on = this.snapT >= 0;
    A.mesh.setEnabled(on);
    Bt.mesh.setEnabled(on);
    if (!on) return;
    const T = this.snapT / B.SNAP_TIME;
    const ax = this.anchor.x, ay = this.anchor.y, az = this.anchor.z;
    const px = this.player.x, py = this.player.y, pz = this.player.z;
    const whip = Math.sin(T * Math.PI * 5) * (1 - T) * 1.8;
    const reachA = (1 - T) * 0.5;
    const reachB = 0.5 + T * 0.5;
    const r = this.radius * (1 - T);
    for (let i = 0; i < SNAP_POINTS; i++) {
      const w = i / (SNAP_POINTS - 1);
      const ta = w * reachA;
      A.path[i * 3] = ax + (px - ax) * ta + whip * w;
      A.path[i * 3 + 1] = ay + (py - ay) * ta + Math.abs(whip) * 0.4 * w;
      A.path[i * 3 + 2] = az + (pz - az) * ta;
      A.radii[i] = r;
      const tb = reachB + w * (1 - reachB);
      const e = 1 - w;
      Bt.path[i * 3] = ax + (px - ax) * tb - whip * e;
      Bt.path[i * 3 + 1] = ay + (py - ay) * tb + (-whip * 0.4 - T * T * 7.8) * e;
      Bt.path[i * 3 + 2] = az + (pz - az) * tb;
      Bt.radii[i] = r;
    }
    A.commit();
    Bt.commit();
  }

  public dispose(): void {
    this.subs.clear();
    this.band?.mesh.dispose();
    for (let i = 0; i < this.strands.length; i++) this.strands[i].mesh.dispose();
    this.snapA?.mesh.dispose();
    this.snapB?.mesh.dispose();
    for (let i = 0; i < this.knots.length; i++) this.knots[i].mesh.dispose();
    this.grip?.mesh.dispose();
    this.frayKnot?.mesh.dispose();
    this.mat?.dispose();
    this.strandMat?.dispose();
    this.strandTex?.dispose();
  }
}
