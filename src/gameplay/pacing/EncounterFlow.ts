/**
 * EncounterFlow (03 §2, §6; TD4, TD5, TD9; owner WP3). The encounter state
 * machine and the set-piece timelines:
 *
 *   TITLE → INTRO → ONBOARD → PHASE(1) → TRANSITION 1→2 → PHASE(2)
 *         → TRANSITION 2→3 → PHASE(3) → CRESCENDO → DYING → SEVER → OUTRO
 *         → RESULTS;  any combat state → DEFEAT.
 *
 * - Every row of the 03 §6 tables is an `ENCOUNTER_BEAT` published at its
 *   timestamp (ENCOUNTER_TIMELINES in encounter.ts). Intro and transitions
 *   run on sim time; DYING / OUTRO / DEFEAT run on real time (TD4/TD5).
 * - Sole publisher of WEAVER_PHASE_CHANGED (TD9), from WEAVER_HEALTH_CHANGED.
 *   Phases are entered one at a time: if damage skips a threshold, the next
 *   transition starts as soon as the current one ends, so every set piece
 *   plays (the HP clamp itself is WP1's).
 * - Writes `encounterReadout` (flow fields), `cameraDirective` (play /
 *   cinematic, intro offsets, fall FOV) and `targetScrollSpeed`.
 * - Publishes GAME_WIN at the RESULTS beat and GAME_OVER at DEFEAT_CARD.
 * - Checkpoints (03 §6.6): `beginRun({ fromCheckpoint })` starts at that
 *   phase with the 2.0 s mini-intro; Hard has none.
 */
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { SystemContext } from "../../core/engine/SystemContext";
import { GameEvent } from "../../core/events/GameEvents";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import {
  ATTACK,
  ENCOUNTER_DIFFICULTY,
  ENCOUNTER_FLOW,
  ENCOUNTER_TIMELINES,
  TIME,
  WEAVER_ENCOUNTER,
  WEAVER_PHASES,
  type EncounterTimelineId,
  type EncounterTimelineStep
} from "../../core/engine/ArenaConfig";
import type { EncounterState } from "../../contracts/Readouts";
import type { EncounterBeatId } from "../../contracts/GameplayTypes";
import type { Difficulty } from "../../core/config/settings";
import type { HealthComponent } from "../../core/ecs/Components";
import { phaseThresholdsHp } from "../player/attack/AttackTuning";
import "./pacing.events";

export interface RunOptions {
  difficulty: Difficulty;
  fromCheckpoint: 0 | 1 | 2 | 3;
  forceFirstThread: boolean;
  /** Keep the run timer (checkpoint retry, 03 §6.6). */
  keepRunTime: boolean;
}

const COMBAT_STATES: ReadonlySet<EncounterState> = new Set<EncounterState>(["ONBOARD", "PHASE", "TRANSITION", "CRESCENDO"]);
const CINEMATIC_STATES: ReadonlySet<EncounterState> = new Set<EncounterState>(["INTRO", "DYING", "SEVER", "OUTRO", "DEFEAT", "RESULTS"]);
const SKIP_IGNORED_KEYS: ReadonlySet<string> = new Set(["Escape", "KeyP", "Tab", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight", "F4", "F5", "F12"]);

function smooth01(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

export class EncounterFlow implements ISystem {
  readonly phase = SystemPhase.Intents;

  public state: EncounterState = "TITLE";
  public stateTime = 0;
  public phaseN: 1 | 2 | 3 = 1;
  public crescendo = false;
  public checkpoint: 1 | 2 | 3 = 1;
  public difficulty: Difficulty = "NORMAL";
  public runTime = 0;
  public runsThisSession = 0;

  // ---- timeline --------------------------------------------------------------
  public timelineId: EncounterTimelineId | null = null;
  private timeline: ReadonlyArray<EncounterTimelineStep> | null = null;
  public timelineT = 0;
  private timelineIdx = 0;
  private timelineReal = false;

  // ---- encounter bookkeeping -------------------------------------------------
  private hp = 0;
  private maxHp = 1;
  private readonly thresholds: number[] = [];
  private thresholdsFor = -1;
  private onboardT = 0;
  private onboardMax: number = ATTACK.ONBOARD_PASSIVE_MAX;
  private severT = 0;
  private fromCheckpoint: 0 | 1 | 2 | 3 = 0;
  private holding = false;

  // ---- camera ----------------------------------------------------------------
  private camOffset = 0;
  private camFrom = 0;
  private camTo = 0;
  private camT = 0;
  private camDur = 0;
  private fovPct = 0;

  private readonly tracker = new SubscriptionTracker();

  constructor(private readonly context: SystemContext) {}

  public init(): void {
    const b = this.context.broker;
    const t = this.tracker;
    t.add(
      b.subscribe(GameEvent.WEAVER_HEALTH_CHANGED, (p) => {
        this.hp = p.hp;
        this.maxHp = Math.max(1, p.maxHp);
        if (p.hp <= 0) this.onWeaverDied();
        else this.evaluatePhase();
      })
    );
    t.add(b.subscribe(GameEvent.WEAVER_DIED, () => this.onWeaverDied()));
    t.add(
      b.subscribe(GameEvent.PLAYER_DIED, () => {
        if (this.state === "INTRO" || COMBAT_STATES.has(this.state)) this.startDefeat();
      })
    );
    t.add(
      b.subscribe(GameEvent.ATTACK_RESOLVED, (p) => {
        if (this.state === "ONBOARD" && (p.outcome === "BODY" || p.outcome === "CRIT")) this.endOnboarding();
      })
    );
    t.add(
      b.subscribe(GameEvent.WEAVER_DAMAGED, (p) => {
        if (this.state === "ONBOARD" && p.amount > 0 && (p.source === "PLAYER_STRIKE" || p.source === "PLAYER_FLING")) {
          this.endOnboarding();
        }
      })
    );
    t.add(
      b.subscribe(GameEvent.WEAVER_SEVERED, () => {
        if (this.state === "SEVER") this.startOutro();
      })
    );
    t.add(b.subscribe("wp3:SKIP_INTRO", () => this.trySkipIntro()));

    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this.onKeyDown);
      window.addEventListener("pointerdown", this.onPointerDown);
    }
    this.writeReadout();
  }

  // ---------------------------------------------------------------------------
  // Run lifecycle (GameDirectorSystem drives these)
  // ---------------------------------------------------------------------------

  /** Freeze the flow while GameDirector respawns the actors (async). */
  public hold(): void {
    this.holding = true;
    this.timeline = null;
    this.timelineId = null;
    const r = this.context.runtime.encounterReadout;
    r.bossPassive = true;
    r.spawnsAllowed = false;
  }

  public beginRun(opts: RunOptions): void {
    this.holding = false;
    this.difficulty = opts.difficulty;
    const cpAllowed = WEAVER_ENCOUNTER.CHECKPOINTS.ENABLED && ENCOUNTER_DIFFICULTY[opts.difficulty].CHECKPOINTS;
    const cp = cpAllowed ? opts.fromCheckpoint : 0;
    this.fromCheckpoint = cp;
    if (!opts.keepRunTime || cp === 0) this.runTime = 0;
    this.phaseN = cp > 0 ? (cp as 1 | 2 | 3) : 1;
    this.checkpoint = this.phaseN;
    this.crescendo = false;
    this.severT = 0;
    this.onboardT = 0;
    this.fovPct = 0;
    this.readWeaverHp();

    const profile = this.context.runtime.profile;
    let intro: EncounterTimelineId;
    if (cp > 0) intro = "CHECKPOINT";
    else if (opts.forceFirstThread || (!profile.firstThreadDone && this.runsThisSession === 0)) intro = "INTRO_FULL";
    else intro = "INTRO_SHORT";
    this.onboardMax = profile.firstThreadDone || this.runsThisSession > 0 ? ENCOUNTER_FLOW.ONBOARD_REPEAT_MAX : ATTACK.ONBOARD_PASSIVE_MAX;
    if (opts.forceFirstThread) this.onboardMax = ATTACK.ONBOARD_PASSIVE_MAX;
    this.runsThisSession++;

    this.setCam(0, 0, 0);
    this.setState("INTRO");
    this.context.broker.publish(GameEvent.ENCOUNTER_CHECKPOINT, { phase: this.phaseN });
    this.startTimeline(intro, false);
  }

  /** Back to the title (QUIT_TO_TITLE_REQUESTED): nothing runs, boss passive. */
  public enterTitle(): void {
    this.holding = false;
    this.timeline = null;
    this.timelineId = null;
    this.crescendo = false;
    this.phaseN = 1;
    this.fovPct = 0;
    this.setCam(0, 0, 0);
    this.setState("TITLE");
  }

  // ---------------------------------------------------------------------------
  // State and beats
  // ---------------------------------------------------------------------------

  private setState(next: EncounterState): void {
    const prev = this.state;
    this.state = next;
    this.stateTime = 0;
    this.writeReadout();
    if (prev !== next || next === "INTRO") {
      this.context.broker.publish(GameEvent.ENCOUNTER_STATE_CHANGED, { state: next, prev, phase: this.phaseN });
    }
  }

  private startTimeline(id: EncounterTimelineId, real: boolean): void {
    this.timelineId = id;
    this.timeline = ENCOUNTER_TIMELINES[id];
    this.timelineT = 0;
    this.timelineIdx = 0;
    this.timelineReal = real;
    this.advanceTimeline(0);
  }

  private advanceTimeline(dt: number): void {
    const steps = this.timeline;
    if (!steps) return;
    this.timelineT += dt;
    while (this.timeline === steps && this.timelineIdx < steps.length && steps[this.timelineIdx].at <= this.timelineT) {
      const step = steps[this.timelineIdx++];
      this.fire(step.beat, step.at);
    }
    if (this.timeline === steps && this.timelineIdx >= steps.length) {
      this.timeline = null;
    }
  }

  private publishBeat(id: EncounterBeatId, t: number): void {
    this.context.broker.publish(GameEvent.ENCOUNTER_BEAT, { id, phase: this.phaseN, t });
    if (import.meta.env.DEV) {
      this.context.broker.publish("wp3:PACING_LOG", { t: this.runTime, text: `beat ${id} @${t.toFixed(2)}`, beat: id });
    }
  }

  private fire(id: EncounterBeatId, t: number): void {
    const I = WEAVER_ENCOUNTER.INTRO;
    const rm = this.context.runtime.settings.reducedMotionEffective;
    switch (id) {
      case "INTRO_START":
        this.setCam(this.timelineId === "INTRO_FULL" && !rm ? I.CAM_START_OFFSET : 0, 0, 0);
        this.publishBeat(id, t);
        return;
      case "INTRO_CAM_RISE":
        if (!rm) this.setCam(this.camOffset, ENCOUNTER_FLOW.INTRO_CAM_PEAK_OFFSET, I.CAM_RISE_TIME);
        this.publishBeat(id, t);
        return;
      case "INTRO_RETURN":
        this.setCam(this.camOffset, 0, rm ? 0 : ENCOUNTER_FLOW.INTRO_RETURN_TIME);
        this.publishBeat(id, t);
        return;
      case "CONTROL":
        this.setCam(this.camOffset, 0, 0);
        if (this.fromCheckpoint > 0) this.setState("PHASE");
        else {
          this.onboardT = 0;
          this.setState("ONBOARD");
        }
        this.publishBeat(id, t);
        // A checkpoint retry may already sit at/under a threshold (it never should; be safe).
        this.evaluatePhase();
        return;
      case "PHASE_BREAK":
        this.publishBeat(id, t);
        this.context.broker.publish(GameEvent.WEAVER_PHASE_CHANGED, {
          phase: this.phaseN as 2 | 3,
          hpFrac: this.hp / this.maxHp
        });
        this.context.broker.publish(GameEvent.CALLOUT_REQUESTED, { id: "PHASE_BREAK", anchor: "COCOON" });
        if (ENCOUNTER_DIFFICULTY[this.difficulty].CHECKPOINTS) {
          this.context.broker.publish(GameEvent.ENCOUNTER_CHECKPOINT, { phase: this.phaseN });
        }
        return;
      case "INVULN_END":
        this.setState("PHASE");
        this.publishBeat(id, t);
        // Skip-proofing: damage that arrived during the set piece starts the next one now.
        this.evaluatePhase();
        return;
      case "CONVULSE": {
        const S = TIME.SLOWMO.KILL;
        this.context.services.hitStop.slowMo("KILL", S.scale, S.hold, S.rampOut);
        this.publishBeat(id, t);
        return;
      }
      case "FALL":
        this.fovPct = rm ? 0 : ENCOUNTER_FLOW.FALL_FOV_PCT;
        this.publishBeat(id, t);
        return;
      case "SEVER_PROMPT":
        this.severT = 0;
        this.setState("SEVER");
        this.publishBeat(id, t);
        this.context.broker.publish(GameEvent.SEVER_PROMPT, { autoAfter: ENCOUNTER_FLOW.SEVER_AUTO_AFTER });
        this.context.broker.publish(GameEvent.CALLOUT_REQUESTED, { id: "SEVER", anchor: "COCOON" });
        return;
      case "RESULTS":
        this.setState("RESULTS");
        this.publishBeat(id, t);
        this.context.broker.publish(GameEvent.GAME_WIN, undefined);
        return;
      case "DEFEAT_SLOWMO": {
        const S = TIME.SLOWMO.DEATH;
        this.context.services.hitStop.slowMo("DEATH", S.scale, S.hold, S.rampOut);
        this.publishBeat(id, t);
        return;
      }
      case "DEFEAT_CARD":
        this.publishBeat(id, t);
        this.context.broker.publish(GameEvent.GAME_OVER, undefined);
        return;
      default:
        this.publishBeat(id, t);
    }
  }

  // ---------------------------------------------------------------------------
  // Phases
  // ---------------------------------------------------------------------------

  private readWeaverHp(): void {
    const h = this.context.stores.get<HealthComponent>("health").get(this.context.refs.weaver);
    if (h) {
      this.hp = h.current;
      this.maxHp = Math.max(1, h.max);
    }
  }

  private crescendoHp(): number {
    return Math.round(this.maxHp * WEAVER_ENCOUNTER.CRESCENDO_HP_FRAC);
  }

  private evaluatePhase(): void {
    const st = this.state;
    if (st !== "PHASE" && st !== "ONBOARD" && st !== "CRESCENDO") return;
    if (this.hp <= 0) return;
    phaseThresholdsHp(this.maxHp, this.thresholds);
    this.thresholdsFor = this.maxHp;
    if (this.phaseN === 1 && this.hp <= this.thresholds[0]) {
      this.startTransition(2);
    } else if (this.phaseN === 2 && this.hp <= this.thresholds[1]) {
      this.startTransition(3);
    } else if (this.phaseN === 3 && !this.crescendo && this.hp <= this.crescendoHp()) {
      this.enterCrescendo();
    }
  }

  private startTransition(to: 2 | 3): void {
    this.phaseN = to;
    this.checkpoint = Math.max(this.checkpoint, to) as 1 | 2 | 3;
    this.setState("TRANSITION");
    this.startTimeline(to === 2 ? "TRANSITION_12" : "TRANSITION_23", false);
  }

  private enterCrescendo(): void {
    this.crescendo = true;
    this.setState("CRESCENDO");
    this.publishBeat("CRESCENDO", 0);
    this.context.broker.publish(GameEvent.CALLOUT_REQUESTED, { id: "LAST_THREAD", anchor: "COCOON" });
  }

  private endOnboarding(): void {
    if (this.state !== "ONBOARD") return;
    this.setState("PHASE");
    this.evaluatePhase();
  }

  private onWeaverDied(): void {
    if (this.state === "INTRO" || COMBAT_STATES.has(this.state)) this.startDying();
  }

  private startDying(): void {
    this.setState("DYING");
    this.startTimeline("DYING", true);
  }

  private startOutro(): void {
    if (this.state !== "SEVER") return;
    this.setState("OUTRO");
    this.startTimeline("OUTRO", true);
  }

  private startDefeat(): void {
    this.setState("DEFEAT");
    this.startTimeline("DEFEAT", true);
  }

  // ---------------------------------------------------------------------------
  // Intro skip (03 §6.1: any key or tap after 1.0 s jumps to 9.4 s)
  // ---------------------------------------------------------------------------

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || SKIP_IGNORED_KEYS.has(e.code)) return;
    this.trySkipIntro();
  };

  private readonly onPointerDown = (): void => {
    this.trySkipIntro();
  };

  public trySkipIntro(): boolean {
    const I = WEAVER_ENCOUNTER.INTRO;
    if (this.state !== "INTRO" || this.timelineId !== "INTRO_FULL" || !this.timeline) return false;
    if (this.timelineT < I.SKIP_AFTER || this.timelineT >= I.SKIP_TO) return false;
    // Fire everything up to (not including) INTRO_RETURN so every listener lands in its end state.
    const steps = this.timeline;
    while (this.timelineIdx < steps.length && steps[this.timelineIdx].at < I.SKIP_TO) {
      const step = steps[this.timelineIdx++];
      this.fire(step.beat, step.at);
    }
    this.timelineT = I.SKIP_TO;
    this.advanceTimeline(0);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------

  private setCam(from: number, to: number, dur: number): void {
    this.camFrom = from;
    this.camTo = to;
    this.camT = 0;
    this.camDur = dur;
    this.camOffset = dur <= 0 ? to : from;
  }

  public update(dt: number): void {
    if (this.holding) {
      this.writeReadout();
      return;
    }
    const realDt = this.context.runtime.clock.realDt;
    const st = this.state;
    if (st === "INTRO" || COMBAT_STATES.has(st)) this.runTime += dt;
    this.stateTime += this.timelineReal ? realDt : dt;

    if (this.timeline) this.advanceTimeline(this.timelineReal ? realDt : dt);

    if (this.camDur > 0 && this.camT < this.camDur) {
      this.camT = Math.min(this.camDur, this.camT + (this.timelineReal ? realDt : dt));
      this.camOffset = this.camFrom + (this.camTo - this.camFrom) * smooth01(this.camT / this.camDur);
    }

    if (this.state === "ONBOARD") {
      this.onboardT += dt;
      if (this.onboardT >= this.onboardMax) this.endOnboarding();
    } else if (this.state === "SEVER") {
      // WP1 publishes WEAVER_SEVERED on release or at autoAfter; this is the safety net.
      this.severT += realDt;
      if (this.severT >= ENCOUNTER_FLOW.SEVER_AUTO_AFTER + ENCOUNTER_FLOW.SEVER_FALLBACK_GRACE) this.startOutro();
    }

    this.writeReadout();
  }

  private writeReadout(): void {
    const rt = this.context.runtime;
    const r = rt.encounterReadout;
    const st = this.state;
    r.state = st;
    r.stateTime = this.stateTime;
    r.phase = this.phaseN;
    r.crescendo = this.crescendo;
    r.checkpoint = this.checkpoint;
    r.difficulty = this.difficulty;
    r.runTimeS = this.runTime;
    r.bossPassive = this.holding || st === "TITLE" || st === "INTRO" || st === "ONBOARD";
    r.spawnsAllowed = !this.holding && st === "PHASE";

    // Phase progress (03 §7.2): damage dealt within the current pool, 0..1.
    if (this.thresholdsFor !== this.maxHp) {
      phaseThresholdsHp(this.maxHp, this.thresholds);
      this.thresholdsFor = this.maxHp;
    }
    const t66 = this.thresholds[0] ?? this.maxHp;
    const t33 = this.thresholds[1] ?? 0;
    const t12 = this.crescendoHp();
    let entry = this.maxHp;
    let exit = t66;
    if (this.crescendo) {
      entry = t12;
      exit = 0;
    } else if (this.phaseN === 2) {
      entry = t66;
      exit = t33;
    } else if (this.phaseN === 3) {
      entry = t33;
      exit = t12;
    }
    r.phaseProgress = entry > exit ? Math.min(1, Math.max(0, (entry - this.hp) / (entry - exit))) : 0;

    // Scroll: the phase's speed in play, 0 in set pieces (WP6 Parallax reads it).
    const scroll = WEAVER_PHASES[this.phaseN - 1].scroll;
    rt.targetScrollSpeed =
      st === "ONBOARD" || st === "PHASE" || st === "CRESCENDO" ? scroll : st === "TITLE" ? WEAVER_PHASES[0].scroll * 0.5 : 0;

    const d = rt.cameraDirective;
    if (st !== "TITLE") d.mode = CINEMATIC_STATES.has(st) ? "CINEMATIC" : "PLAY";
    d.scrollOffsetY = this.camOffset;
    d.fovPct = this.fovPct;
    d.pushTargetX = null;
    d.pushZ = null;
  }

  public dispose(): void {
    this.tracker.clear();
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this.onKeyDown);
      window.removeEventListener("pointerdown", this.onPointerDown);
    }
  }
}
