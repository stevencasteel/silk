import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { TelegraphKind } from "../../contracts/Readouts";
import type { EncounterBeatId } from "../../contracts/GameplayTypes";
import { GameEvent } from "../../core/events/GameEvents";
import type { SystemContext } from "../../core/engine/SystemContext";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { SeededRng } from "../../core/utils/SeededRng";
import { ART_PHASES } from "../../core/config/actors";
import { PHASE_LIGHTING, SODIUM_LAMPS, WORLD_GRADE } from "../../core/config/world";
import { palLinearScaled } from "../../core/engine/Palette";
import type { WeaverAIComponent } from "../../core/ecs/components/weaver/WeaverComponents";
import type { LampRig, ShaftRegistry } from "./ShaftRegistry";
import type { RenderSystem } from "./RenderSystem";
import type { LightingSystem } from "../lighting/LightingSystem";
import type { PostFxController } from "./PostFxController";
import { WORLD_GRADE_STATE } from "../lighting/WorldGradePlugin";

/** Boss-top telegraphs that dim the Halo (D6); spawn warnings do not. */
const HALO_DIM_KINDS = new Set<TelegraphKind>([
  TelegraphKind.AIMED_SHOT,
  TelegraphKind.FAN_SHOT,
  TelegraphKind.LUNGE,
  TelegraphKind.SHOCKWAVE,
  TelegraphKind.WEB_RAIN,
  TelegraphKind.GATHER,
]);

/**
 * Phase lighting (02 §9, D2, D11; 03 §6 beats). The fight's light story:
 *
 *   P1 "Service Hours"  every sodium lamp lit, warm Halo, 3 god-rays
 *   P2 "Brown-out"      lamps die top→bottom (0.4 s apart, 0.6 s fades, never a
 *                       flicker) until half are dead; Halo × 0.7; 2 rays
 *   P3 "Brood Light"    the rest die; OXBLOOD Halo; BROOD beacons sweep; the
 *                       cocoon's CANDLE is the only warm light in the shaft
 *   Victory             lamps re-ignite bottom→top
 *
 * Driven by `WEAVER_PHASE_CHANGED` (WP3) and the `ENCOUNTER_BEAT` timeline
 * (INTRO_START/INTRO_LAMPS_ON/LAMPS_DIE/LIGHTS_OUT/DARKNESS/EYES_RELIGHT/
 * LAMPS_RETURN). Before WP3 lands it derives the phase from the Weaver's
 * HP fraction (ART_PHASES.HP_FRAC) and runs each sequence on entry.
 * Publishes `LAMP_CHANGED` for the ambience hum. Real-time domain.
 */
export class PhaseLightingSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "real" as const;
  readonly initPhase = InitPhase.UI;

  private readonly tracker = new SubscriptionTracker();
  private readonly rng = new SeededRng().fork("world.lamps");
  private phaseNow: 1 | 2 | 3 = 1;
  private beatsSeen = false;
  private readonly telegraphs = new Set<number>();
  private pendingReturn = -1;
  private readonly sorted: LampRig[] = [];

  constructor(
    private readonly context: SystemContext,
    private readonly registry: ShaftRegistry,
    private readonly renderSys: RenderSystem,
    private readonly lighting: LightingSystem,
    private readonly postFx: PostFxController
  ) {}

  public init(): void {
    for (const lamp of this.registry.lamps) {
      lamp.item.onWrap = () => this.onRecycle(lamp);
    }
    const b = this.context.broker;
    this.tracker.add(b.subscribe(GameEvent.WEAVER_PHASE_CHANGED, ({ phase }) => this.enterPhase(phase, !this.beatsSeen)));
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_HEALTH_CHANGED, ({ hp, maxHp }) => {
        // Legacy bridge (no EncounterFlow yet): HP fraction → visual phase (D11).
        if (this.context.services.isProvided("attackGate") || maxHp <= 0) return;
        const f = hp / maxHp;
        const p = f <= ART_PHASES.HP_FRAC[2] ? 3 : f <= ART_PHASES.HP_FRAC[1] ? 2 : 1;
        if (p > this.phaseNow) this.enterPhase(p as 2 | 3, true);
      })
    );
    this.tracker.add(b.subscribe(GameEvent.ENCOUNTER_BEAT, ({ id }) => this.onBeat(id)));
    this.tracker.add(
      b.subscribe(GameEvent.TELEGRAPH_STARTED, (p) => {
        if (HALO_DIM_KINDS.has(p.kind)) this.telegraphs.add(p.id);
      })
    );
    this.tracker.add(b.subscribe(GameEvent.TELEGRAPH_RESOLVED, (p) => this.telegraphs.delete(p.id)));
    this.tracker.add(
      b.subscribe(GameEvent.WEAVER_DIED, () => {
        if (!this.beatsSeen) this.pendingReturn = 2.4;
      })
    );
    this.tracker.add(b.subscribe(GameEvent.GAME_RESET, () => this.reset()));
    this.reset();
  }

  private reset(): void {
    this.phaseNow = 1;
    this.telegraphs.clear();
    this.pendingReturn = -1;
    for (const lamp of this.registry.lamps) {
      lamp.level = 1;
      lamp.target = 1;
      lamp.delay = 0;
      lamp.lit = true;
    }
    this.applyLooks(1);
    this.renderSys.halo?.setPower(1, 0);
    this.renderSys.atmosphere?.setPower(1, 0);
    this.postFx.reset();
  }

  private applyLooks(phase: 1 | 2 | 3): void {
    this.renderSys.halo?.setPhase(phase);
    this.renderSys.atmosphere?.setPhase(phase);
    this.lighting.setPhase(phase);
    WORLD_GRADE_STATE.floorMul = phase === 3 ? WORLD_GRADE.P3_FLOOR_MUL : WORLD_GRADE.FLOOR_MUL;
  }

  private enterPhase(phase: 2 | 3, runSequence: boolean): void {
    if (phase <= this.phaseNow) return;
    this.phaseNow = phase;
    this.postFx.setPhase(phase);
    if (phase === 2) {
      this.applyLooks(2);
      if (runSequence) this.lampsDieP2();
    } else {
      if (runSequence) {
        this.lightsOut();
        this.applyLooks(3);
      } else {
        // Beats drive LIGHTS_OUT / EYES_RELIGHT; keep P2 looks until then.
        this.lighting.setPhase(3);
      }
    }
  }

  private onBeat(id: EncounterBeatId): void {
    this.beatsSeen = true;
    const halo = this.renderSys.halo;
    const atmo = this.renderSys.atmosphere;
    switch (id) {
      case "INTRO_START":
        for (const lamp of this.registry.lamps) {
          lamp.level = 0;
          lamp.target = 0;
          lamp.lit = false;
        }
        halo?.setPower(0.3, 0);
        atmo?.setPower(0.2, 0);
        break;
      case "INTRO_LAMPS_ON":
        this.ignite(true, 0.25);
        halo?.setPower(1, 2.0);
        atmo?.setPower(1, 2.0);
        break;
      case "INTRO_SCREECH":
        halo?.setTelegraphDim(true);
        break;
      case "INTRO_RETURN":
        halo?.setTelegraphDim(false);
        break;
      case "LAMPS_DIE":
        this.applyLooks(2);
        this.lampsDieP2();
        break;
      case "LIGHTS_OUT":
        this.lightsOut();
        halo?.setPhase(3);
        atmo?.setPhase(3);
        break;
      case "DARKNESS":
        halo?.setPower(0.12, 0.8);
        atmo?.setPower(0, 0.8);
        break;
      case "EYES_RELIGHT":
        this.applyLooks(3);
        halo?.setPower(1, 1.2);
        atmo?.setPower(1, 1.2);
        break;
      case "LAMPS_RETURN":
        this.lampsReturn();
        break;
      default:
        break;
    }
  }

  private lampsSortedByY(topFirst: boolean): LampRig[] {
    const out = this.sorted;
    out.length = 0;
    for (const l of this.registry.lamps) out.push(l);
    out.sort((a, b) => (topFirst ? b.item.node.position.y - a.item.node.position.y : a.item.node.position.y - b.item.node.position.y));
    return out;
  }

  private kill(lamp: LampRig, delay: number): void {
    lamp.target = 0;
    lamp.delay = delay;
  }

  /** P2: top→bottom, 0.4 s apart, until DEAD_FRACTION of all lamps are dead. */
  private lampsDieP2(): void {
    const lamps = this.lampsSortedByY(true);
    const want = Math.round(lamps.length * PHASE_LIGHTING.P2.DEAD_FRACTION);
    let dead = 0;
    for (const l of lamps) if (l.target === 0) dead++;
    let k = 0;
    // Every other lamp, so the dark is spread through the frame.
    for (let i = 0; i < lamps.length && dead < want; i += 2) {
      if (lamps[i].target === 0) continue;
      this.kill(lamps[i], k * PHASE_LIGHTING.P2.DIE_STAGGER);
      k++;
      dead++;
    }
  }

  /** P3: the remaining lamps die 0.3 s apart over ≤ 2 s. */
  private lightsOut(): void {
    const lamps = this.lampsSortedByY(true);
    const alive = lamps.filter((l) => l.target > 0);
    const stagger = Math.min(PHASE_LIGHTING.P3.DIE_STAGGER, 2 / Math.max(1, alive.length));
    alive.forEach((l, i) => this.kill(l, i * stagger));
  }

  private ignite(topFirst: boolean, stagger: number): void {
    const lamps = this.lampsSortedByY(topFirst);
    lamps.forEach((l, i) => {
      l.target = 1;
      l.delay = i * stagger;
    });
  }

  /** Victory: bottom→top, 0.15 s apart; Halo back to sodium, beacons stop. */
  private lampsReturn(): void {
    this.phaseNow = 1;
    this.ignite(false, 0.15);
    this.applyLooks(1);
    this.renderSys.halo?.setPower(1, 1.0);
    this.renderSys.atmosphere?.setPower(1, 1.0);
    this.postFx.setPhase(1);
  }

  /** A lamp scrolled off and came back at the other end (02 §9 recycling). */
  private onRecycle(lamp: LampRig): void {
    const alive = this.phaseNow === 1 ? true : this.phaseNow === 2 ? !this.rng.chance(SODIUM_LAMPS.P2_RECYCLE_DEAD_P) : false;
    lamp.target = alive ? 1 : 0;
    lamp.level = lamp.target;
    lamp.delay = 0;
    this.setLit(lamp, alive);
  }

  private setLit(lamp: LampRig, lit: boolean): void {
    if (lamp.lit === lit) return;
    lamp.lit = lit;
    let alive = 0;
    for (const l of this.registry.lamps) if (l.lit) alive++;
    const p = lamp.item.node.position;
    this.context.broker.publish(GameEvent.LAMP_CHANGED, {
      index: lamp.index,
      lit,
      x: p.x,
      y: p.y,
      aliveFraction: this.registry.lamps.length > 0 ? alive / this.registry.lamps.length : 0,
    });
  }

  /** Legacy telegraph dim from the AI state until WP2 publishes telegraphs. */
  private legacyDim(): boolean {
    if (this.context.services.isProvided("lanes")) return false;
    const ai = this.context.stores.get<WeaverAIComponent>("weaverAI").get(this.context.refs.weaver);
    return !!ai && ((ai.state === "STRIKING" && !ai.isThrusting) || ai.state === "SHOCKWAVE");
  }

  public update(dt: number): void {
    if (this.pendingReturn > 0) {
      this.pendingReturn -= dt;
      if (this.pendingReturn <= 0) this.lampsReturn();
    }
    this.renderSys.halo?.setTelegraphDim(this.telegraphs.size > 0 || this.legacyDim());

    const fadeRate = 1 / PHASE_LIGHTING.P2.FADE;
    for (const lamp of this.registry.lamps) {
      if (lamp.delay > 0) {
        lamp.delay -= dt;
        continue;
      }
      if (lamp.level !== lamp.target) {
        if (lamp.target < lamp.level) this.setLit(lamp, false);
        const step = fadeRate * dt;
        lamp.level = Math.abs(lamp.target - lamp.level) <= step ? lamp.target : lamp.level + Math.sign(lamp.target - lamp.level) * step;
        if (lamp.level >= 1) this.setLit(lamp, true);
      }
    }
  }

  /** Lamp materials follow their level and the screen-space value ramp (02 §6 bands). */
  public render(): void {
    const scene = this.context.visualQuery.getScene();
    const cam = scene?.activeCamera;
    if (!cam) return;
    const camY = cam.position.y;
    const poolScale = this.registry.poolAlphaScale;
    for (const lamp of this.registry.lamps) {
      const l = lamp.level;
      const glass = SODIUM_LAMPS.DEAD_GLASS_EMISSIVE + (SODIUM_LAMPS.GLASS_EMISSIVE - SODIUM_LAMPS.DEAD_GLASS_EMISSIVE) * l;
      palLinearScaled("SODIUM_GLASS", glass, lamp.glass.emissiveColor);
      // Screen-height fraction of the lamp (z ≈ 7.5: half-height ≈ 33 u on the portrait frame).
      const fy = Math.min(1, Math.max(0, ((lamp.item.node.position.y - camY) / 33 + 1) * 0.5));
      const ramp = WORLD_GRADE_STATE.floorMul + (1 - WORLD_GRADE_STATE.floorMul) * smooth(WORLD_GRADE_STATE.floorAt, WORLD_GRADE_STATE.fullAt, fy);
      lamp.pool.alpha = SODIUM_LAMPS.POOL_ALPHA * l * poolScale * ramp;
      lamp.halo.alpha = SODIUM_LAMPS.HALO_ALPHA * l * ramp;
    }
  }

  public dispose(): void {
    this.tracker.clear();
  }
}

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
