/**
 * Broker → UI stores, and the per-frame HUD projection (04 §14.2; replaces
 * HudSyncSystem). No window events, no hue strings, no per-frame allocation.
 */
import type { ISystem, IUpdateable, IRenderable, IDisposable, IInitializable } from "../../contracts/ISystem";
import { SystemPhase, InitPhase } from "../../contracts/SystemPhase";
import { GameEvent } from "../../core/events/GameEvents";
import type { SystemContext } from "../../core/engine/SystemContext";
import type { TraversalStateComponent, TransformComponent } from "../../core/ecs/Components";
import { SubscriptionTracker } from "../../core/utils/EngineUtils";
import { attachUiBridge, detachUiBridge, uiPublish, requestUiFlash, type UiBridge } from "./uiBridge";
import { runHudWriters, worldToFrame } from "./hudTicker";
import { useSession } from "../stores/sessionStore";
import { useUiStore } from "../stores/uiStore";
import { useSettings } from "../stores/settingsStore";
import { useProfile } from "../stores/profileStore";
import { pushCallout, pushDamage, requestCoach, completeCoach, clearFeeds } from "../stores/feedQueues";
import { announce } from "../kit/liveRegion";
import { PHASE_NAMES } from "../strings/en";

export class HudBridgeSystem implements ISystem, IInitializable, IUpdateable, IRenderable, IDisposable {
  readonly phase = SystemPhase.RenderSync;
  readonly initPhase = InitPhase.UI;
  readonly timeDomain = "real" as const;

  private readonly tracker = new SubscriptionTracker();
  private readonly bridge: UiBridge;
  private readonly scratch = { x: 0, y: 0 };
  private lastTrapped = false;
  private lastProgress = -1;
  private phaseCardTimer = 0;

  constructor(private readonly context: SystemContext) {
    this.bridge = { broker: context.broker, runtime: context.runtime, services: context.services };
    attachUiBridge(this.bridge);
  }

  public init(): void {
    const b = this.context.broker;
    const sub = this.tracker.add.bind(this.tracker);
    const session = useSession.getState;
    const profile = useProfile.getState;

    // Persisted settings/profile reach the game once at boot (SettingsSync applies them).
    useSettings.getState().publish();
    profile().publish();

    sub(b.subscribe(GameEvent.PLAYER_HEALTH_CHANGED, ({ hp, maxHp }) => {
      const prev = session().hp;
      const now = Date.now();
      session().set({ hp, maxHp, hurtAt: hp < prev ? now : session().hurtAt, healAt: hp > prev ? now : session().healAt });
      if (hp < prev && hp > 0) {
        requestUiFlash(0.002);
        announce(hp === 1 ? "Last thread" : `Health ${hp} of ${maxHp}`, hp === 1);
      }
    }));
    sub(b.subscribe(GameEvent.WEAVER_HEALTH_CHANGED, ({ hp, maxHp }) => {
      const prev = session().bossHp;
      session().set({ bossHp: hp, bossMax: Math.max(1, maxHp), bossHitAt: hp < prev ? Date.now() : session().bossHitAt });
    }));
    sub(b.subscribe(GameEvent.WEAVER_PHASE_CHANGED, ({ phase }) => {
      session().set({ phase });
      window.clearTimeout(this.phaseCardTimer);
      // Fallback card if the encounter timeline never sends PHASE_CARD.
      this.phaseCardTimer = window.setTimeout(() => {
        if (session().phaseCard?.phase !== phase) this.showPhaseCard(phase);
      }, 2600);
    }));
    sub(b.subscribe(GameEvent.WEAVER_EXPOSED_STARTED, () => session().set({ exposed: true })));
    sub(b.subscribe(GameEvent.WEAVER_EXPOSED_ENDED, () => session().set({ exposed: false })));
    sub(b.subscribe(GameEvent.WEAVER_VULN_CHANGED, ({ state }) =>
      session().set({ exposed: state === "EXPOSED" || state === "STAGGER", braced: state === "INVULNERABLE" })
    ));
    sub(b.subscribe(GameEvent.CHAIN_CHANGED, ({ chain }) => {
      session().set({ chain });
      if (chain >= 1) profile().note("chain");
    }));
    sub(b.subscribe(GameEvent.PLAYER_WEBBED, () => session().set({ trapped: true })));
    sub(b.subscribe(GameEvent.WEB_STRUGGLE, (s) => session().set({ trapped: true, struggle: { ...s } })));
    sub(b.subscribe(GameEvent.PLAYER_WEB_BROKEN, () => {
      session().set({ trapped: false, freedAt: Date.now() });
      profile().note("breakfree");
    }));
    sub(b.subscribe(GameEvent.GAME_PAUSED, ({ isPaused }) => this.onPaused(isPaused)));
    sub(b.subscribe(GameEvent.GAME_WIN, () => this.onEnd(true)));
    sub(b.subscribe(GameEvent.GAME_OVER, () => this.onEnd(false)));
    sub(b.subscribe(GameEvent.RUN_SUMMARY, (r) => {
      useUiStore.getState().setSummary(r);
    }));
    sub(b.subscribe(GameEvent.GAME_RESET, () => {
      session().reset();
      clearFeeds();
    }));
    sub(b.subscribe(GameEvent.CALLOUT_REQUESTED, (c) => this.onCallout(c)));
    sub(b.subscribe(GameEvent.COACH_REQUESTED, ({ id }) => requestCoach(id)));
    sub(b.subscribe(GameEvent.COACH_COMPLETED, ({ id, how }) => completeCoach(id, how)));
    sub(b.subscribe(GameEvent.TUTORIAL_STATE, ({ firstThread }) => {
      if (firstThread === "DONE") profile().setFirstThreadDone();
    }));
    sub(b.subscribe(GameEvent.ENCOUNTER_BEAT, ({ id, phase }) => {
      if (id === "INTRO_NAME_CARD") session().set({ nameCardAt: Date.now() });
      if (id === "PHASE_CARD" && phase > 1) this.showPhaseCard(phase as 2 | 3);
    }));
    sub(b.subscribe(GameEvent.ENCOUNTER_CHECKPOINT, ({ phase }) => profile().setCheckpoint(phase)));

    // Field Notes (04 §7.5): first time each verb is performed.
    sub(b.subscribe(GameEvent.ATTACK_GRIPPED, () => profile().note("grab")));
    sub(b.subscribe(GameEvent.TENSION_STATE_CHANGED, ({ state }) => {
      if (state === "READY") profile().note("draw");
    }));
    sub(b.subscribe(GameEvent.ATTACK_LOOSED, ({ perfect }) => {
      profile().note("letgo");
      if (perfect) profile().note("perfect");
    }));
    sub(b.subscribe(GameEvent.ATTACK_CANCELLED, ({ kind }) => profile().note(kind === "HOP" ? "hop" : kind === "DROP" ? "drop" : "blur")));
    sub(b.subscribe(GameEvent.ATTACK_RESOLVED, ({ outcome }) => {
      if (outcome === "CRIT") profile().note("crit");
    }));
    sub(b.subscribe(GameEvent.WEB_SHREDDED, () => profile().note("shred")));
    sub(b.subscribe(GameEvent.PLAYER_HEALED, () => profile().note("heal")));
    sub(b.subscribe(GameEvent.TELEGRAPH_STARTED, () => profile().note("hatch")));
  }

  private showPhaseCard(phase: 2 | 3): void {
    useSession.getState().set({ phaseCard: { phase, at: Date.now() } });
    announce(`The Weaver: phase ${phase}, ${PHASE_NAMES[phase].toLowerCase()}`);
  }

  private onCallout(c: { id: import("../../contracts/GameplayTypes").CalloutId; value?: number; worldX?: number; worldY?: number; anchor: "COCOON" | "WORLD" }): void {
    const rt = this.context.runtime;
    const p = this.scratch;
    if (c.anchor === "WORLD" && c.worldX !== undefined && c.worldY !== undefined) worldToFrame(rt, c.worldX, c.worldY, p);
    else {
      p.x = rt.hudReadout.cocoonScreenX;
      p.y = rt.hudReadout.cocoonScreenY;
    }
    if (c.id === "HIT_BODY" || c.id === "HIT_CRIT") {
      pushDamage(c.value ?? 0, c.id === "HIT_CRIT", p.x, p.y);
      return;
    }
    pushCallout(c.id, c.value ?? 0, p.x, p.y);
  }

  private onPaused(isPaused: boolean): void {
    useSession.getState().set({ paused: isPaused });
    const ui = useUiStore.getState();
    if (ui.screen !== "playing") return;
    if (isPaused) {
      if (ui.overlays.length === 0) {
        ui.push("pause");
        announce("Paused");
        // Blur/visibility pauses stay paused until the player resumes (04 §10.1).
        uiPublish(GameEvent.PAUSE_REQUESTED, { paused: true, reason: "USER" });
      }
    } else if (ui.overlays.length) {
      ui.clearOverlays();
      announce("Resumed");
    }
  }

  private onEnd(victory: boolean): void {
    if (useUiStore.getState().screen !== "playing") return;
    clearFeeds();
    useUiStore.getState().showResult(victory);
    announce(victory ? "Victory. The Weaver falls." : "Defeat. Wrapped.", true);
  }

  public update(): void {
    // Legacy web-trap readout until WP1's WEB_STRUGGLE lands (cheap component read).
    const trav = this.context.stores.get<TraversalStateComponent>("traversal").get(this.context.refs.player);
    if (!trav) return;
    const trapped = !!trav.isWebTrapped;
    const progress = trav.escapeProgress || 0;
    if (trapped !== this.lastTrapped || (trapped && progress !== this.lastProgress)) {
      this.lastTrapped = trapped;
      this.lastProgress = progress;
      const s = useSession.getState();
      if (trapped) {
        s.set({ trapped: true, struggle: { progress, required: trav.escapeRequired || 5, mass: trav.webMass || 1, nextDir: 0 } });
      } else if (s.trapped) s.set({ trapped: false, freedAt: Date.now() });
    }
  }

  public render(): void {
    const rt = this.context.runtime;
    const ui = useUiStore.getState();
    const dir = rt.cameraDirective;
    if (ui.screen === "title" || ui.screen === "loading") dir.mode = "TITLE";
    else if (dir.mode === "TITLE") dir.mode = "PLAY";

    const a = rt.attackReadout;
    let wx = a.cocoonX;
    let wy = a.cocoonY;
    if (wx === 0 && wy === 0) {
      const t = this.context.stores.get<TransformComponent>("transform").get(this.context.refs.player);
      if (t) {
        wx = t.x;
        wy = t.y;
      }
    }
    worldToFrame(rt, wx, wy, this.scratch);
    const h = rt.hudReadout;
    h.cocoonScreenX = this.scratch.x;
    h.cocoonScreenY = this.scratch.y;
    h.depthM = Math.max(0, Math.round(Math.abs(rt.cameraReadout.y)));
    h.runTimeS = rt.encounterReadout.runTimeS;
    if (ui.screen === "playing") runHudWriters(rt, Date.now());
  }

  public dispose(): void {
    this.tracker.clear();
    window.clearTimeout(this.phaseCardTimer);
    detachUiBridge(this.bridge);
  }
}
