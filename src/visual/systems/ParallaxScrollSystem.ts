import { ARENA_CONFIG, POST_PROCESSING_PRESETS } from "../../core/engine/ArenaConfig";
import type { ISystem } from "../../contracts/ISystem";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { HealthComponent } from "../../core/ecs/components/CombatComponents";
import type { WeaverAIComponent } from "../../core/ecs/components/weaver/WeaverComponents";
import type { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import type { ShaftRegistry } from "../scene/ShaftRegistry";

/** Scenery follows slow camera moves (scroll framing) but not shake (≈ 0.25 s low-pass). */
const CAMERA_FOLLOW_TAU = 0.25;
/** Scroll speed easing toward the target (s). */
const SPEED_TAU = 0.12;

/**
 * Scrolls the shaft (02 §6 layers). Sim-time domain: the shaft stops dead
 * in a hit-stop (05 §4.3), so no hit-pause timers are needed here any more.
 *
 * Speed: `runtime.targetScrollSpeed` (WP3 writes it from
 * WEAVER_PHASES[i].scroll; 0 in set pieces). Until WP3 lands, a legacy
 * bridge derives it from the Weaver's AI state as before.
 *
 * Items come from the ShaftRegistry (no name lookups): recycled set dressing
 * wraps inside its range with its own parallax (L0 0.5, L1/L2 1.0, L3 1.4),
 * locked surfaces follow the smoothed camera, and their textures slide along V.
 */
export class ParallaxScrollSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;

  private currentScrollOffset = 0.0;
  private prevScrollOffset = 0.0;
  private scrollSpeed: number = ARENA_CONFIG.SCROLL_SPEED.BASE;
  private camFollow = 0;
  private camInit = false;
  private lastRealT = 0;
  private _tracker = new SubscriptionTracker();

  constructor(
    private context: SystemContext,
    private readonly registry: ShaftRegistry
  ) {}

  public init(): void {
    this._tracker.add(
      this.context.broker.subscribe(GameEvent.GAME_RESET, () => {
        this.currentScrollOffset = 0.0;
        this.prevScrollOffset = 0.0;
        this.scrollSpeed = ARENA_CONFIG.SCROLL_SPEED.BASE;
        this.context.runtime.currentScrollSpeed = ARENA_CONFIG.SCROLL_SPEED.BASE;
        this.context.runtime.altitude = 0;
        for (const item of this.registry.scrolling) item.cycle = 0;
      })
    );
  }

  public update(dt: number): void {
    if (dt <= 0) return;
    const target = this.context.services.isProvided("attackGate")
      ? this.context.runtime.targetScrollSpeed
      : this.legacyTargetSpeed();
    this.scrollSpeed += (target - this.scrollSpeed) * (1 - Math.exp(-dt / SPEED_TAU));
    this.context.runtime.currentScrollSpeed = this.scrollSpeed;

    this.prevScrollOffset = this.currentScrollOffset;
    this.currentScrollOffset += this.scrollSpeed * dt;
    if (this.scrollSpeed > 0) this.context.runtime.altitude += this.scrollSpeed * dt;
  }

  /** @deprecated INT: remove with the legacy Weaver FSM (WP3 writes targetScrollSpeed). */
  private legacyTargetSpeed(): number {
    const ai = this.context.stores.get<WeaverAIComponent>("weaverAI").get(this.context.refs.weaver);
    const hp = this.context.stores.get<HealthComponent>("health").get(this.context.refs.weaver);
    if (!hp || hp.current <= 0 || !ai) return 0;
    if (ai.state !== "PATROLLING" && ai.state !== "ASCENDING") return 0;
    const base = this.context.runtime.activeProfile.scrollSpeed;
    return hp.current < hp.max * 0.5 ? base * 1.5 : base;
  }

  public render(alpha: number): void {
    const scene = this.context.visualQuery.getScene();
    if (!scene || !this.registry.built) return;

    const offset = this.prevScrollOffset + (this.currentScrollOffset - this.prevScrollOffset) * alpha;
    const defaultCameraY = POST_PROCESSING_PRESETS.CAMERA.DEFAULT_POS.y;
    const camRaw = scene.activeCamera ? scene.activeCamera.position.y - defaultCameraY : 0.0;
    const now = this.context.runtime.clock.realTime;
    const realDt = Math.min(0.1, Math.max(0, now - this.lastRealT));
    this.lastRealT = now;
    if (!this.camInit) {
      this.camFollow = camRaw;
      this.camInit = true;
    } else {
      this.camFollow += (camRaw - this.camFollow) * (1 - Math.exp(-realDt / CAMERA_FOLLOW_TAU));
    }
    const cam = this.camFollow;

    const locked = this.registry.locked;
    for (let i = 0; i < locked.length; i++) locked[i].node.position.y = locked[i].baseY + cam;

    const texs = this.registry.textures;
    for (let i = 0; i < texs.length; i++) {
      const s = texs[i];
      const v = (offset * s.parallax - cam) / s.repeatLen;
      s.tex.vOffset = v - Math.floor(v);
    }

    const items = this.registry.scrolling;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const q = it.initialY - offset * it.parallax - it.bottom;
      const cycle = -Math.floor(q / it.range);
      it.node.position.y = it.bottom + q + cycle * it.range + cam;
      if (cycle !== it.cycle) {
        it.cycle = cycle;
        if (it.onWrap) it.onWrap(it);
      }
    }
  }

  public dispose(): void {
    this._tracker.clear();
  }
}
