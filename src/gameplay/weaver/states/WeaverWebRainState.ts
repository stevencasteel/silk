/**
 * WEB_RAIN "Downpour" (03 §5.6), P3: area denial that pushes the player off a
 * comfortable wall.
 *
 * The Weaver climbs +4 u into the Halo while 5 columns (2.4 u wide, chosen
 * from 9 lanes with a seeded RNG) telegraph for T = 1.30 s. Rules: never both
 * wall lanes; never more than 2 adjacent columns; a gap ≥ 5.4 u touching a
 * wall's grip band always exists; at most 2 THORNWEB columns (DANGER-tipped
 * chevrons; the rest GAUZE, PEARL-outlined: WP7 reads `variant`). Then 3
 * drops per column, 0.35 s apart (columns staggered 0.1 s), falling at 22 u/s.
 * The Weaver hangs still (OPEN, crit-friendly) through the rain, then is
 * EXPOSED 1.0 s (spent) and comes back down to the ceiling line.
 * Each column is its own TELEGRAPH_STARTED (kind WEB_RAIN, width 2.4) so the
 * decals know every x; WEAVER_ATTACK_STARTED/RESOLVED wrap them as one attack.
 */
import { IWeaverState, WeaverStateType } from "../IWeaverState";
import type { WeaverKit } from "../WeaverKit";
import { WEAVER_ATTACKS, WEAVER_MOTION, WEAVER_SHOTS } from "../../../core/config/weaverAttacks";
import { TelegraphKind, WeaverVisualState } from "../../../contracts/Readouts";
import type { ShotVariant } from "../../../contracts/GameplayTypes";
import { rng } from "../../../core/utils/SeededRng";

const RNG = rng("weaver.rain");
const COLS = WEAVER_ATTACKS.WEB_RAIN.COLUMNS;
/** Lane indices used when the seeded search finds nothing (both gap rules hold). */
const FALLBACK = [2, 3, 5, 6, 8] as const;

export class WeaverWebRainState implements IWeaverState {
  public readonly type: WeaverStateType = "WEB_RAIN";
  public readonly legacyName = "PATROLLING";
  public readonly interruptible = false;

  private sub: "WIND" | "RAIN" = "WIND";
  private t = 0;
  private T = 1.3;
  private haloY = 38;
  private readonly lanes: number[] = [];
  private readonly scratch: number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  private readonly colX: number[] = new Array(COLS).fill(0);
  private readonly colVariant: ShotVariant[] = new Array(COLS).fill("GAUZE");
  private readonly colTid: number[] = new Array(COLS).fill(-1);
  private readonly dropped: number[] = new Array(COLS).fill(0);
  private atk = -1;

  public enter(kit: WeaverKit): void {
    const R = WEAVER_ATTACKS.WEB_RAIN;
    this.T = kit.tele(R.T);
    this.t = 0;
    this.sub = "WIND";
    this.haloY = WEAVER_MOTION.CEILING_Y + R.CLIMB;
    kit.stop();
    this.atk = kit.beginAttack("WEB_RAIN", R.COST, false);
    this.chooseColumns(kit);
    const bottom = kit.camY - kit.camHalfH;
    for (let c = 0; c < COLS; c++) {
      this.dropped[c] = 0;
      this.colTid[c] = kit.telegraph(TelegraphKind.WEB_RAIN, this.colX[c], this.haloY, this.colX[c], bottom, this.T, 0, {
        width: R.COL_WIDTH,
        variant: this.colVariant[c],
        count: c
      });
    }
    // One reservation spanning the columns would block the gaps; reserve each.
    for (let c = 0; c < COLS; c++) {
      kit.reserveLanes(this.colX[c] - R.COL_WIDTH / 2, this.colX[c] + R.COL_WIDTH / 2, this.T + R.HANG);
    }
    kit.setVuln("WINDUP", this.T);
    kit.setVisual(WeaverVisualState.WINDUP, TelegraphKind.WEB_RAIN);
  }

  public exit(): void {}

  public update(kit: WeaverKit, dt: number): WeaverStateType | null {
    const R = WEAVER_ATTACKS.WEB_RAIN;
    this.t += dt;
    if (this.sub === "WIND") {
      kit.setVulnRemaining(this.T - this.t);
      kit.seek(kit.wx, this.haloY, WEAVER_MOTION.RETURN_SPEED, dt);
      const p = Math.min(1, this.t / this.T);
      kit.pose(1.1, 0.95 - 0.05 * p, 1.1, 0, 0, 0.03, 0, -0.4);
      if (this.t < this.T) return null;
      for (let c = 0; c < COLS; c++) kit.resolveTelegraph(this.colTid[c], "LIVE");
      this.sub = "RAIN";
      this.t = 0;
      kit.setVuln("OPEN", 0);
      kit.setVisual(WeaverVisualState.ACTIVE, TelegraphKind.WEB_RAIN);
      return null;
    }

    // RAIN: the Weaver hangs motionless in the Halo.
    kit.stop();
    kit.pose(1.06, 1.0, 1.06, 0, 0, 0.0, 0, -0.5);
    const spawnY = Math.min(this.haloY + WEAVER_SHOTS.RAIN_SPAWN_ADD_Y, kit.camY + kit.camHalfH + 2);
    let pending = 0;
    for (let c = 0; c < COLS; c++) {
      while (this.dropped[c] < R.DROPS_PER_COL && this.t >= c * 0.1 + this.dropped[c] * R.DROP_INTERVAL) {
        kit.shots?.spawnRain(this.atk, this.colX[c], spawnY, R.DROP_SPEED, this.colVariant[c]);
        this.dropped[c]++;
      }
      if (this.dropped[c] < R.DROPS_PER_COL) pending++;
    }
    const rainTime = R.HANG - R.T; // the Weaver hangs 2.4 s in all, of which 1.1 s is pure rain
    if (pending > 0 || this.t < rainTime) return null;

    for (let c = 0; c < COLS; c++) kit.resolveTelegraph(this.colTid[c], "FIRED");
    // Charged until the last drop resolves (03 §7.3).
    kit.endAttackWhenShotsResolve();
    kit.exposed.duration = kit.exposedTime(R.EXPOSED);
    kit.exposed.returnSpeed = WEAVER_MOTION.RETURN_SPEED;
    kit.exposed.returnY = WEAVER_MOTION.CEILING_Y;
    kit.exposed.onWall = false;
    kit.exposed.thenShockwaveTail = false;
    return "EXPOSED";
  }

  public cancel(kit: WeaverKit, outcome: "INTERRUPTED" | "PARRIED" | "CANCELLED"): void {
    for (let c = 0; c < COLS; c++) kit.resolveTelegraph(this.colTid[c], "CANCELLED");
    kit.endAttack(outcome);
    kit.releaseLanes();
  }

  // ---------------------------------------------------------------------------

  private chooseColumns(kit: WeaverKit): void {
    const R = WEAVER_ATTACKS.WEB_RAIN;
    const n = R.LANES.length;
    let ok = false;
    for (let attempt = 0; attempt < 48 && !ok; attempt++) {
      for (let i = 0; i < n; i++) this.scratch[i] = i;
      RNG.shuffle(this.scratch);
      this.lanes.length = 0;
      for (let i = 0; i < COLS; i++) this.lanes.push(this.scratch[i]);
      this.lanes.sort((a, b) => a - b);
      ok = this.valid(n);
    }
    if (!ok) {
      this.lanes.length = 0;
      for (let i = 0; i < FALLBACK.length; i++) this.lanes.push(RNG.chance(0.5) ? FALLBACK[i] : n - 1 - FALLBACK[i]);
      this.lanes.sort((a, b) => a - b);
    }
    // At most MAX_THORN_COLS thornweb columns (Story halves them).
    const thorns = kit.diff().HALVE_THORNS ? 1 : R.MAX_THORN_COLS;
    for (let i = 0; i < COLS; i++) this.scratch[i] = i;
    for (let i = COLS - 1; i > 0; i--) {
      const j = Math.floor(RNG.next() * (i + 1));
      const tmp = this.scratch[i];
      this.scratch[i] = this.scratch[j];
      this.scratch[j] = tmp;
    }
    for (let c = 0; c < COLS; c++) {
      this.colX[c] = R.LANES[this.lanes[c]];
      this.colVariant[c] = "GAUZE";
    }
    for (let k = 0; k < thorns; k++) this.colVariant[this.scratch[k]] = "THORNWEB";
  }

  /** 03 §5.6 rules on sorted lane indices. */
  private valid(n: number): boolean {
    const L = this.lanes;
    const has = (i: number): boolean => L.indexOf(i) >= 0;
    if (has(0) && has(n - 1)) return false;
    let run = 1;
    for (let i = 1; i < L.length; i++) {
      run = L[i] === L[i - 1] + 1 ? run + 1 : 1;
      if (run > WEAVER_ATTACKS.WEB_RAIN.MAX_ADJACENT) return false;
    }
    // A ≥ 5.4 u gap touching a wall's grip band = both outermost lanes free on one side.
    return (!has(0) && !has(1)) || (!has(n - 1) && !has(n - 2));
  }
}
