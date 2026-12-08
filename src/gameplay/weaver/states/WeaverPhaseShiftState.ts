/**
 * PHASE_SHIFT: the boss side of the two transitions (03 §6.2, §6.3).
 *
 * P2 "Brown-out" (INVULNERABLE 6.5 s): purge (0.25), eyes blink (0.30),
 * climb to ceiling centre (0.60), slam (1.20), demo LUNGE at 2.40 toward the
 * opposite wall (hitbox off) ending ANCHORED with a visible EXPOSED, ascend;
 * RELAX: no telegraph before 8.0 s, first phrase P2-b.
 * P3 "Lights Out" (INVULNERABLE 8.0 s): purge, retreat into the Halo grate
 * (+6 u at 14 u/s, 0.40), darkness, eyes relight (3.50), demo GATHER at 4.30
 * (T 2.0, never damages); RELAX: no telegraph before 10.0 s, first phrase P3-a.
 * The demo's EXPOSED may outlast the invulnerability: strikes after it count ×1.5.
 *
 * When WP3's EncounterFlow drives the run its ENCOUNTER_BEATs lead (PURGE,
 * SLAM, DEMO_LUNGE / DEMO_GATHER, INVULN_END); the config timestamps are the
 * fallback so the set piece also plays on its own.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { WEAVER_ENCOUNTER } from "../../../core/config/encounter";
import { WeaverVisualState } from "../../../contracts/Readouts";

/** Beats that arrive late (EncounterFlow lagging) still win, up to this long after our own timestamp. */
const BEAT_GRACE = 1.5;

export class WeaverPhaseShiftState implements IWeaverState {
  public readonly type: WeaverStateType = "PHASE_SHIFT";
  public readonly legacyName = "PHASE_SHIFT";
  public readonly interruptible = false;

  private t = 0;
  private to: 2 | 3 = 2;
  private purged = false;
  private slammed = false;
  /** Set by the brain before entering. */
  public target: 2 | 3 = 2;
  /** The selector's RELAX hold is written through this callback (brain-owned). */
  public onRelax: ((untilSim: number) => void) | null = null;

  public enter(kit: WeaverKit): void {
    this.to = this.target;
    this.t = 0;
    this.purged = false;
    this.slammed = false;
    kit.beats.PURGE = false;
    kit.beats.SLAM = false;
    kit.beats.DEMO_LUNGE = false;
    kit.beats.DEMO_GATHER = false;
    kit.beats.INVULN_END = false;
    const tr = this.to === 2 ? WEAVER_ENCOUNTER.TRANSITION_12 : WEAVER_ENCOUNTER.TRANSITION_23;
    kit.invulnerableUntil = kit.simTime + tr.INVULN;
    this.onRelax?.(kit.simTime + tr.FIRST_TELEGRAPH_AT);
    kit.stop();
    kit.setVuln("INVULNERABLE", tr.INVULN);
    kit.setVisual(WeaverVisualState.PHASE_SHIFT, null);
    kit.resolveAllTelegraphs("CANCELLED");
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    this.t += dt;
    const driven = kit.flowDriven();
    kit.setVulnRemaining(Math.max(0, kit.invulnerableUntil - kit.simTime));

    if (!this.purged && (this.t >= 0.25 || kit.beats.PURGE)) {
      this.purged = true;
      kit.shots?.dissolveAll();
      kit.resolveAllTelegraphs("CANCELLED");
    }
    if (kit.beats.INVULN_END) {
      kit.beats.INVULN_END = false;
      kit.invulnerableUntil = kit.simTime;
    }

    const blink = this.t >= 0.3 && this.t < 0.6;
    if (this.to === 2) {
      const T = WEAVER_ENCOUNTER.TRANSITION_12;
      if (this.t >= 0.6) kit.seek(0, WEAVER_MOTION.CEILING_Y, WEAVER_MOTION.RETURN_SPEED, dt);
      else kit.stop();
      if (!this.slammed && (this.t >= T.SLAM_AT || kit.beats.SLAM)) this.slammed = true;
      const slamK = this.slammed ? Math.max(0, 1 - (this.t - T.SLAM_AT) / 0.4) : 0;
      kit.pose(1 + 0.25 * slamK, (blink ? 0.92 : 1) - 0.3 * slamK, 1 + 0.25 * slamK, kit.shudder(this.t, 2.0, 0.03), 0, 0.12, 0, 0.2);
      if (this.demoDue(kit.beats.DEMO_LUNGE, T.DEMO_AT, driven)) {
        kit.plan.kind = "LUNGE";
        kit.plan.trigger = "DEMO";
        kit.plan.demo = true;
        return "LUNGE";
      }
      return null;
    }

    const T = WEAVER_ENCOUNTER.TRANSITION_23;
    if (this.t >= 0.4) kit.seek(kit.wx * 0.98, WEAVER_MOTION.CEILING_Y + WEAVER_MOTION.HALO_RETREAT_ADD, 14, dt);
    else kit.stop();
    const dark = this.t >= T.LIGHTS_OUT_AT && this.t < T.EYES_AT;
    kit.pose(dark ? 0.92 : 1, dark ? 0.92 : blink ? 0.92 : 1, dark ? 0.92 : 1, 0, 0, dark ? 0 : 0.08, 0, dark ? 0.8 : 0.3);
    if (this.demoDue(kit.beats.DEMO_GATHER, T.DEMO_AT, driven)) {
      kit.plan.kind = "GATHER";
      kit.plan.trigger = "DEMO";
      kit.plan.demo = true;
      return "GATHER";
    }
    return null;
  }

  private demoDue(beat: boolean, at: number, driven: boolean): boolean {
    if (beat) return true;
    return driven ? this.t >= at + BEAT_GRACE : this.t >= at;
  }
}
