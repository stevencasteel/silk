/**
 * Run lifecycle plumbing (07 WP3; 04 §10.1). Encounter flow, cinematics and
 * slow-mo live in EncounterFlow / FeedbackDirector now; this system only:
 * - starts a run on UI_START_RUN_REQUESTED (difficulty, checkpoint, First
 *   Thread), restarts on GAME_RESTART_REQUESTED (from a checkpoint on Story
 *   and Normal), and returns to the title on QUIT_TO_TITLE_REQUESTED;
 *   respawning the actors and applying the difficulty's Weaver HP;
 * - legacy start: until WP8 publishes UI_START_RUN_REQUESTED, the first
 *   GAME_STARTED starts a run (unless WP8 holds the camera in TITLE mode);
 * - marks the run finished on GAME_OVER / GAME_WIN (published by EncounterFlow
 *   at the DEFEAT_CARD / RESULTS beats);
 * - decays the deprecated per-entity HitStopComponent and
 *   `tetherDamagePauseTimer` until INT deletes them (other WPs still set them);
 * - dev cheats behind CHEATS_ENABLED (DEV && ?cheats): K kill, J 60 damage,
 *   H heal, I skip intro.
 */
import { ISystem } from "../../contracts/ISystem";
import { SystemPhase } from "../../contracts/SystemPhase";
import { GameEvent, type CheckpointIndex } from "../../core/events/GameEvents";
import { SystemContext } from "../../core/engine/SystemContext";
import { HitStopComponent, HealthComponent } from "../../core/ecs/Components";
import { EntitySpawnerSystem } from "../EntitySpawnerSystem";
import { ATTACK, ENCOUNTER_DIFFICULTY, WEAVER_ENCOUNTER } from "../../core/engine/ArenaConfig";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { CHEATS_ENABLED } from "../../debug/cheats";
import type { Difficulty } from "../../core/config/settings";
import type { EncounterFlow, RunOptions } from "../pacing/EncounterFlow";

export class GameDirectorSystem implements ISystem {
  readonly phase = SystemPhase.Gameplay;

  private readonly tracker = new SubscriptionTracker();
  /** A run has been played on the current actors (the next start respawns them). */
  private dirty = false;
  private busy = false;
  private legacyStartPending = false;
  private uiDrivesRuns = false;

  constructor(
    private readonly context: SystemContext,
    private readonly spawner: EntitySpawnerSystem,
    private readonly flow: EncounterFlow
  ) {}

  public init(): void {
    const b = this.context.broker;
    this.tracker.add(
      b.subscribe(GameEvent.UI_START_RUN_REQUESTED, (p) => {
        this.uiDrivesRuns = true;
        this.legacyStartPending = false;
        this.startRun({
          difficulty: p.difficulty,
          fromCheckpoint: p.fromCheckpoint,
          forceFirstThread: p.forceFirstThread,
          keepRunTime: p.fromCheckpoint > 0
        });
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.GAME_STARTED, () => {
        if (!this.uiDrivesRuns) this.legacyStartPending = true;
      })
    );
    this.tracker.add(
      b.subscribe(GameEvent.GAME_RESTART_REQUESTED, (p) => {
        this.startRun({
          difficulty: this.context.runtime.settings.difficulty,
          fromCheckpoint: p.fromCheckpoint,
          forceFirstThread: false,
          keepRunTime: p.fromCheckpoint > 0
        });
      })
    );
    this.tracker.add(b.subscribe(GameEvent.QUIT_TO_TITLE_REQUESTED, () => this.quitToTitle()));
    const finish = (): void => {
      this.clearLegacyHitStops();
      this.context.runtime.gameFinished = true;
    };
    this.tracker.add(b.subscribe(GameEvent.GAME_OVER, finish));
    this.tracker.add(b.subscribe(GameEvent.GAME_WIN, finish));
    this.tracker.add(b.subscribe(GameEvent.GAME_RESET, () => this.clearLegacyHitStops()));

    if (CHEATS_ENABLED) window.addEventListener("keydown", this.onCheatKey);
  }

  // ---------------------------------------------------------------------------
  // Runs
  // ---------------------------------------------------------------------------

  private weaverMaxHp(difficulty: Difficulty): number {
    return Math.round(ATTACK.WEAVER_MAX_HP * ENCOUNTER_DIFFICULTY[difficulty].HP);
  }

  /** 03 §11.2 (HP ×0.70 / ×1.15) and §6.6 (checkpoint entry HP 600 / 396 / 198 at Normal). */
  private applyWeaverHp(difficulty: Difficulty, checkpoint: CheckpointIndex): void {
    const health = this.context.stores.get<HealthComponent>("health").get(this.context.refs.weaver);
    if (!health) return;
    const max = this.weaverMaxHp(difficulty);
    const cpOk = checkpoint > 1 && ENCOUNTER_DIFFICULTY[difficulty].CHECKPOINTS && WEAVER_ENCOUNTER.CHECKPOINTS.ENABLED;
    health.max = max;
    health.current = cpOk ? Math.round(max * WEAVER_ENCOUNTER.PHASE_HP_FRAC[checkpoint - 1]) : max;
    this.context.broker.publish(GameEvent.WEAVER_HEALTH_CHANGED, { hp: health.current, maxHp: health.max });
  }

  private publishPlayerHealth(): void {
    const p = this.context.stores.get<HealthComponent>("health").get(this.context.refs.player);
    if (p) this.context.broker.publish(GameEvent.PLAYER_HEALTH_CHANGED, { hp: p.current, maxHp: p.max });
  }

  private startRun(opts: RunOptions): void {
    if (this.busy) return;
    const cp = (Math.max(0, Math.min(3, opts.fromCheckpoint)) | 0) as CheckpointIndex;
    const o: RunOptions = { ...opts, fromCheckpoint: cp };
    if (!this.dirty) {
      // Fresh actors from boot (or after Quit to Title): no respawn needed.
      this.dirty = true;
      this.context.runtime.gameFinished = false;
      this.context.runtime.gameStarted = true;
      this.applyWeaverHp(o.difficulty, cp);
      this.publishPlayerHealth();
      this.flow.beginRun(o);
      return;
    }
    this.respawn(true, () => {
      this.applyWeaverHp(o.difficulty, cp);
      this.publishPlayerHealth();
      this.flow.beginRun(o);
    });
  }

  private quitToTitle(): void {
    this.legacyStartPending = false;
    this.respawn(false, () => {
      this.applyWeaverHp(this.context.runtime.settings.difficulty, 0);
      this.publishPlayerHealth();
      this.flow.enterTitle();
      this.dirty = false;
    });
  }

  /** Full actor respawn; `then` runs after GAME_RESET is published. */
  private respawn(started: boolean, then: () => void): void {
    if (this.busy) return;
    this.busy = true;
    this.flow.hold();
    this.context.runtime.reset();
    this.context.runtime.gameStarted = started;
    this.clearLegacyHitStops();
    Promise.all([
      this.spawner.spawnWeaver(this.context.refs.weaver),
      this.spawner.spawnPlayer(this.context.refs.player)
    ])
      .then(() => {
        this.context.broker.publish(GameEvent.GAME_RESET, undefined);
        then();
      })
      .catch((err: unknown) => {
        console.error("[GameDirector] respawn failed", err);
      })
      .finally(() => {
        this.busy = false;
      });
  }

  // ---------------------------------------------------------------------------

  public update(dt: number): void {
    // Legacy start (until WP8): GAME_STARTED begins the first run unless the UI holds the title.
    if (
      this.legacyStartPending &&
      !this.uiDrivesRuns &&
      this.flow.state === "TITLE" &&
      this.context.runtime.cameraDirective.mode !== "TITLE"
    ) {
      this.legacyStartPending = false;
      this.startRun({
        difficulty: this.context.runtime.settings.difficulty,
        fromCheckpoint: 0,
        forceFirstThread: false,
        keepRunTime: false
      });
    }

    // Deprecated timers other WPs still set (INT deletes both).
    const rt = this.context.runtime;
    if (rt.tetherDamagePauseTimer > 0) rt.tetherDamagePauseTimer = Math.max(0, rt.tetherDamagePauseTimer - dt);
    this.hitStopDt = dt;
    this.context.stores.get<HitStopComponent>("hitStop").forEach(this.decayHitStop);
  }

  private hitStopDt = 0;
  private readonly decayHitStop = (_id: number, hs: HitStopComponent): void => {
    if (hs.timeRemaining > 0) hs.timeRemaining = Math.max(0, hs.timeRemaining - this.hitStopDt);
  };
  private readonly zeroHitStop = (_id: number, hs: HitStopComponent): void => {
    hs.timeRemaining = 0;
  };

  private clearLegacyHitStops(): void {
    this.context.stores.get<HitStopComponent>("hitStop").forEach(this.zeroHitStop);
    this.context.runtime.hitLagTimer = 0;
    this.context.runtime.hitLagScale = 1.0;
  }

  // ---------------------------------------------------------------------------
  // Dev cheats (DEV && ?cheats only; compiled out of production)
  // ---------------------------------------------------------------------------

  private readonly onCheatKey = (e: KeyboardEvent): void => {
    if (!CHEATS_ENABLED || e.repeat) return;
    const healths = this.context.stores.get<HealthComponent>("health");
    const key = e.key.toLowerCase();
    if (key === "k") {
      const w = healths.get(this.context.refs.weaver);
      if (!w || w.current <= 0) return;
      w.current = 0;
      this.context.broker.publish(GameEvent.WEAVER_DAMAGED, { amount: w.max, source: "DEBUG" });
      this.context.broker.publish(GameEvent.WEAVER_HEALTH_CHANGED, { hp: 0, maxHp: w.max });
      this.context.broker.publish(GameEvent.WEAVER_DIED, undefined);
    } else if (key === "j") {
      this.context.commands.dispatch({ type: "DAMAGE_REQUEST", targetId: this.context.refs.weaver, amount: 60, source: "DEBUG" });
    } else if (key === "h") {
      const p = healths.get(this.context.refs.player);
      if (!p) return;
      p.current = p.max;
      this.publishPlayerHealth();
    } else if (key === "i") {
      this.flow.trySkipIntro();
    }
  };

  public dispose(): void {
    if (CHEATS_ENABLED) window.removeEventListener("keydown", this.onCheatKey);
    this.tracker.clear();
  }
}
