/**
 * The Weaver's visual state, derived in one place (02 §3.2). Owner: WP7.
 * Slot WEAVER_VISUAL_STATE (RenderSync, sim time).
 *
 * Source of truth, in order:
 *   1. WP2: `ActorCosmeticComponent.visualState / telegraph` (or the
 *      `weaverReadout`, which WP2 writes every tick once merged).
 *   2. LEGACY BRIDGE (until WP2 lands): the 02 §3.2 table applied to the old
 *      FSM (`WeaverAIComponent.state`) plus `WEAVER_SHOOT` charge events.
 *      INT deletes the bridge (DEAD KEYS).
 *
 * Phases come from `WEAVER_PHASE_CHANGED` (WP3); until WP3 is live they are
 * derived from `WEAVER_HEALTH_CHANGED` against `ART_PHASES.HP_FRAC`.
 *
 * Publishes `WEAVER_VISUAL_STATE_CHANGED {state, kind}` on change only and
 * fills the preallocated `weaverVisual` readout the dressing, eyes and
 * telegraph systems read (single writer: this system).
 */
import type { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import type { SystemContext } from "../../core/engine/SystemContext";
import { TelegraphKind, WeaverVisualState } from "../../contracts/Readouts";
import type { ActorCosmeticComponent } from "../../core/ecs/Components";
import type { WeaverAIComponent } from "../../core/ecs/components/weaver/WeaverComponents";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { ART_PHASES, TELEGRAPH_DRAW, WEAVER_EYES } from "../../core/config/actors";
import { WEAVER_ATTACKS } from "../../core/config/weaverAttacks";
import { WEAVER_ENCOUNTER } from "../../core/config/encounter";
import { WEAVER_AI_TUNING } from "../../core/engine/ArenaConfig";

export interface WeaverVisualReadout {
  state: WeaverVisualState;
  kind: TelegraphKind | null;
  /** Sim seconds in `state`. */
  stateTime: number;
  /** Expected wind-up length for the current WINDUP (s). */
  windupDur: number;
  phase: 1 | 2 | 3;
  crescendo: boolean;
  /** Target crack level 0..3 (DYING = 3). The dressing animates toward it. */
  crackTarget: number;
  /** True once WP2 drives the state (bridge off). */
  wp2Live: boolean;
  /** Bumps on EYES_BLINK / phase blink requests (the eye controller consumes it). */
  blinkSerial: number;
  /** Intro control: 0 none, 1 eyes closed (INTRO_START), 2 open in pairs (INTRO_EYES_OPEN). */
  introEyes: 0 | 1 | 2;
  introSerial: number;
  /** CONVULSE: eyes shutter one by one, cracks to 255 at ×3. */
  convulse: boolean;
}

export const weaverVisual: WeaverVisualReadout = {
  state: WeaverVisualState.IDLE,
  kind: null,
  stateTime: 0,
  windupDur: 1,
  phase: 1,
  crescendo: false,
  crackTarget: 0,
  wp2Live: false,
  blinkSerial: 0,
  introEyes: 0,
  introSerial: 0,
  convulse: false
};

let forcedVisual: { state: WeaverVisualState; kind: TelegraphKind | null; windup: number } | null = null;

/** Dev only (`?debug=matlab`): pin the Weaver's visual state. */
export function setForcedWeaverVisual(v: { state: WeaverVisualState; kind: TelegraphKind | null; windup: number } | null): void {
  forcedVisual = v;
}

/** Dev only: jump the visual phase (cracks open as in play). */
export function forceWeaverVisualPhase(phase: 1 | 2 | 3): void {
  weaverVisual.phase = phase;
  weaverVisual.crackTarget = phase - 1;
  weaverVisual.blinkSerial++;
}

const SHOCK = WEAVER_ATTACKS.SHOCKWAVE;
const DASH = WEAVER_AI_TUNING.DASH;

export class WeaverVisualStateSystem implements ISystem {
  readonly phase = SystemPhase.RenderSync;
  readonly timeDomain = "sim" as const;
  private readonly subs = new SubscriptionTracker();

  private wp3Live = false;
  private cracksOpenedByBeat = false;
  private crackDelay = -1;
  private phaseShiftLeft = 0;
  private legacyShotLeft = 0;
  private dyingClock = 0;
  private lastTelegraphDur = 0;

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const b = this.context.broker;
    this.subs.add(
      b.subscribe(GameEvent.WEAVER_PHASE_CHANGED, (e) => {
        this.wp3Live = true;
        this.enterPhase(e.phase);
      })
    );
    this.subs.add(
      b.subscribe(GameEvent.WEAVER_HEALTH_CHANGED, (e) => {
        if (this.wp3Live || e.maxHp <= 0) return;
        const frac = e.hp / e.maxHp;
        const P = ART_PHASES.HP_FRAC;
        const derived: 1 | 2 | 3 = frac <= P[2] ? 3 : frac <= P[1] ? 2 : 1;
        if (derived > weaverVisual.phase) this.enterPhase(derived);
        weaverVisual.crescendo = frac <= WEAVER_ENCOUNTER.CRESCENDO_HP_FRAC && frac > 0;
      })
    );
    this.subs.add(
      b.subscribe(GameEvent.ENCOUNTER_BEAT, (e) => {
        switch (e.id) {
          case "CRACKS_OPEN":
            this.cracksOpenedByBeat = true;
            weaverVisual.crackTarget = Math.max(weaverVisual.crackTarget, weaverVisual.phase - 1);
            break;
          case "EYES_BLINK":
            weaverVisual.blinkSerial++;
            break;
          case "INTRO_START":
            weaverVisual.introEyes = 1;
            weaverVisual.introSerial++;
            break;
          case "INTRO_EYES_OPEN":
          case "EYES_RELIGHT":
            weaverVisual.introEyes = 2;
            weaverVisual.introSerial++;
            break;
          case "CONVULSE":
            weaverVisual.convulse = true;
            weaverVisual.crackTarget = 3;
            break;
          case "CRESCENDO":
            weaverVisual.crescendo = true;
            break;
          default:
            break;
        }
      })
    );
    this.subs.add(
      b.subscribe(GameEvent.TELEGRAPH_STARTED, (e) => {
        if (e.kind !== TelegraphKind.SPAWN_WARNING) this.lastTelegraphDur = e.duration;
      })
    );
    this.subs.add(
      b.subscribe(GameEvent.WEAVER_SHOOT, (e) => {
        if (weaverVisual.wp2Live) return;
        this.legacyShotLeft = e.isRelease ? 0 : TELEGRAPH_DRAW.LEGACY_SHOT_T;
      })
    );
    this.subs.add(b.subscribe(GameEvent.GAME_RESET, () => this.reset()));
  }

  public dispose(): void {
    this.subs.clear();
  }

  private reset(): void {
    weaverVisual.phase = 1;
    weaverVisual.crescendo = false;
    weaverVisual.crackTarget = 0;
    weaverVisual.convulse = false;
    weaverVisual.introEyes = 0;
    this.phaseShiftLeft = 0;
    this.legacyShotLeft = 0;
    this.crackDelay = -1;
    this.cracksOpenedByBeat = false;
    this.dyingClock = 0;
  }

  private enterPhase(phase: 1 | 2 | 3): void {
    if (phase <= weaverVisual.phase) return;
    weaverVisual.phase = phase;
    this.phaseShiftLeft = WEAVER_EYES.PHASE_SHIFT.dur;
    weaverVisual.blinkSerial++;
    // Cracks open on the CRACKS_OPEN beat (WP3); without one, shortly after the change.
    this.cracksOpenedByBeat = false;
    this.crackDelay = this.wp3Live ? WEAVER_EYES.PHASE_SHIFT.dur : 0;
  }

  public update(dt: number): void {
    const v = weaverVisual;
    const { stores, refs, runtime } = this.context;
    const cosmetic = stores.get<ActorCosmeticComponent>("cosmetic").get(refs.weaver);
    const ai = stores.get<WeaverAIComponent>("weaverAI").get(refs.weaver);

    if (this.crackDelay >= 0) {
      this.crackDelay -= dt;
      if (this.crackDelay < 0 && !this.cracksOpenedByBeat) v.crackTarget = Math.max(v.crackTarget, v.phase - 1);
    }
    if (this.phaseShiftLeft > 0) this.phaseShiftLeft -= dt;
    if (this.legacyShotLeft > 0) this.legacyShotLeft -= dt;

    v.wp2Live = v.wp2Live || runtime.weaverReadout.maxHp > 0 || (cosmetic?.visualState !== undefined);

    let state: WeaverVisualState = WeaverVisualState.IDLE;
    let kind: TelegraphKind | null = null;
    let windup = this.lastTelegraphDur > 0 ? this.lastTelegraphDur : 1;

    if (forcedVisual) {
      state = forcedVisual.state;
      kind = forcedVisual.kind;
      windup = forcedVisual.windup;
    } else if (v.wp2Live) {
      state = cosmetic?.visualState ?? runtime.weaverReadout.visualState;
      kind = cosmetic?.telegraph !== undefined ? cosmetic.telegraph : runtime.weaverReadout.telegraph;
    } else if (ai) {
      // 02 §3.2 table on the legacy FSM.
      const t = ai.timeInState;
      switch (ai.state) {
        case "STRIKING":
          if (ai.isThrusting) {
            state = WeaverVisualState.ACTIVE;
            kind = TelegraphKind.LUNGE;
          } else if (t < DASH.PREP_TIME) {
            state = WeaverVisualState.WINDUP;
            kind = TelegraphKind.LUNGE;
            windup = DASH.PREP_TIME;
          } else {
            state = WeaverVisualState.EXPOSED;
          }
          break;
        case "SHOCKWAVE":
          if (t < SHOCK.DELAY + SHOCK.TELEGRAPH) {
            state = WeaverVisualState.WINDUP;
            windup = SHOCK.DELAY + SHOCK.TELEGRAPH;
          } else if (t < SHOCK.DELAY + SHOCK.TELEGRAPH + SHOCK.BLAST + SHOCK.HOLD) {
            state = WeaverVisualState.ACTIVE;
          }
          kind = TelegraphKind.SHOCKWAVE;
          break;
        case "DEFEATED":
          this.dyingClock += dt;
          state = this.dyingClock < WEAVER_EYES.DYING_FADE ? WeaverVisualState.DYING : WeaverVisualState.DEAD;
          break;
        default:
          if (this.legacyShotLeft > 0) {
            state = WeaverVisualState.WINDUP;
            kind = TelegraphKind.AIMED_SHOT;
            windup = TELEGRAPH_DRAW.LEGACY_SHOT_T;
          }
          break;
      }
      if (state === WeaverVisualState.IDLE && this.phaseShiftLeft > 0) state = WeaverVisualState.PHASE_SHIFT;
    }

    if (state === WeaverVisualState.DYING || state === WeaverVisualState.DEAD) v.crackTarget = 3;

    if (state !== v.state || kind !== v.kind) {
      if (state === WeaverVisualState.WINDUP) v.windupDur = windup;
      v.state = state;
      v.kind = kind;
      v.stateTime = 0;
      this.context.broker.publish(GameEvent.WEAVER_VISUAL_STATE_CHANGED, { state, kind });
    } else {
      v.stateTime += dt;
    }
  }
}
