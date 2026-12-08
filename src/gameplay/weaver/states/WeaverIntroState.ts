/**
 * INTRO (03 §6.1), boss side: the Weaver waits out of sight in the Halo
 * (y = 44), INVULNERABLE. On INTRO_DESCEND it descends to the ceiling line
 * (44 → 34 over 1.0 s, legs unfurling); on CONTROL (or when EncounterFlow
 * leaves INTRO, e.g. the 3.5 s repeat intro or a checkpoint mini-intro) it
 * starts patrolling. Eyes, lamps, the screech and the name card belong to
 * WP7 / WP6 / WP5 / WP8 and react to the same beats.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_MOTION } from "../../../core/config/weaverAttacks";
import { WEAVER_ENCOUNTER } from "../../../core/config/encounter";
import { WeaverVisualState } from "../../../contracts/Readouts";

export class WeaverIntroState implements IWeaverState {
  public readonly type: WeaverStateType = "INTRO";
  public readonly legacyName = "INTRO";
  public readonly interruptible = false;
  private descending = false;
  private t = 0;

  public enter(kit: WeaverKit): void {
    this.t = 0;
    this.descending = false;
    kit.beats.INTRO_DESCEND = false;
    kit.beats.CONTROL = false;
    kit.invulnerableHold = true;
    kit.teleport(0, WEAVER_MOTION.INTRO_PARK_Y);
    kit.setVuln("INVULNERABLE", 0);
    kit.setVisual(WeaverVisualState.IDLE, null);
  }

  public exit(kit: WeaverKit): void {
    kit.invulnerableHold = false;
  }

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    this.t += dt;
    const enc = kit.ctx.runtime.encounterReadout;
    if (kit.beats.INTRO_DESCEND) this.descending = true;
    const control = kit.beats.CONTROL || enc.state !== "INTRO";
    const speed =
      (WEAVER_MOTION.INTRO_PARK_Y - WEAVER_MOTION.CEILING_Y) / WEAVER_ENCOUNTER.INTRO.DESCEND_TIME;
    if (this.descending || control) {
      const arrived = kit.seek(0, WEAVER_MOTION.CEILING_Y, control ? speed * 2 : speed, dt);
      kit.pose(1, 1.06, 1, 0, 0, 0.16, 12, -0.4);
      if (arrived && control) return "PATROL";
    } else {
      kit.stop();
      kit.pose(0.94, 0.94, 0.94, 0, 0, 0, 0, 0.9);
    }
    return null;
  }
}
