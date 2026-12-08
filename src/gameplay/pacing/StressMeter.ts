/**
 * Stress meter (03 §7.7): how hard the last few seconds felt, 0–100.
 * Decays at STRESS.DECAY per second; hurts, traps, near misses, frays and
 * low HP add; boss hits subtract. At FORCE_RELAX_AT the director forces a
 * RELAX ×0.5 for FORCE_RELAX_TIME (once per FORCE_RELAX_COOLDOWN).
 */
import { PACING } from "../../core/engine/ArenaConfig";

const S = PACING.STRESS;

export class StressMeter {
  public value = 0;
  private cooldown = 0;

  public reset(): void {
    this.value = 0;
    this.cooldown = 0;
  }

  public add(amount: number): void {
    this.value = Math.max(0, Math.min(100, this.value + amount));
  }

  public hurt(): void {
    this.add(S.HURT);
  }
  public trapped(): void {
    this.add(S.TRAP);
  }
  public nearMiss(): void {
    this.add(S.NEAR_MISS);
  }
  public fray(): void {
    this.add(S.FRAY);
  }
  public bossHit(): void {
    this.add(S.BOSS_HIT);
  }

  /**
   * Advance by `dt` sim seconds. Returns true when the director should force
   * a relax now (and starts the cooldown).
   */
  public tick(dt: number, playerHp: number): boolean {
    if (playerHp > 0 && playerHp <= S.LOW_HP) this.add(S.LOW_HP_PER_S * dt);
    this.value = Math.max(0, this.value - S.DECAY * dt);
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.value >= S.FORCE_RELAX_AT && this.cooldown <= 0) {
      this.cooldown = S.FORCE_RELAX_COOLDOWN;
      return true;
    }
    return false;
  }
}
