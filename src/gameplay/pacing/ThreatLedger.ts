/**
 * Threat ledger (03 §7.3): every live thing that can hurt or pressure the
 * player, with its threat-point cost. Boss attacks are charged from
 * WEAVER_ATTACK_STARTED to WEAVER_ATTACK_RESOLVED; hazards from their spawn
 * warning to disarm / exit. Fixed pool, zero allocation per tick.
 */
import { PACING_RUNTIME } from "../../core/engine/ArenaConfig";
import type { WeaverAttackKind } from "../../contracts/IServices";

export type LedgerKind = "BOSS" | "CLIMBER" | "GRUB_SPIKED" | "GRUB_PERCH" | "LANTERN";

export interface LedgerEntry {
  active: boolean;
  /** Boss attack id (BOSS) or warning id / entity id (hazards). */
  key: number;
  kind: LedgerKind;
  attack: WeaverAttackKind | null;
  cost: number;
  /** Can this entry hurt the player (counts toward the damaging cap / DANGER hue). */
  damaging: boolean;
  /** Entity id once spawned (-1 while it is still a warning). */
  entity: number;
  /** Sim time the entry was charged. */
  since: number;
  /** Wall side for climbers (-1/1), 0 otherwise. */
  wall: -1 | 0 | 1;
}

const SIZE = PACING_RUNTIME.POOL.LEDGER;

export class ThreatLedger {
  public readonly entries: LedgerEntry[] = [];
  private _total = 0;

  constructor() {
    for (let i = 0; i < SIZE; i++) {
      this.entries.push({
        active: false,
        key: -1,
        kind: "BOSS",
        attack: null,
        cost: 0,
        damaging: false,
        entity: -1,
        since: 0,
        wall: 0
      });
    }
  }

  public get total(): number {
    return this._total;
  }

  public add(
    kind: LedgerKind,
    key: number,
    cost: number,
    damaging: boolean,
    since: number,
    attack: WeaverAttackKind | null = null,
    wall: -1 | 0 | 1 = 0
  ): LedgerEntry | null {
    for (let i = 0; i < SIZE; i++) {
      const e = this.entries[i];
      if (e.active) continue;
      e.active = true;
      e.key = key;
      e.kind = kind;
      e.attack = attack;
      e.cost = cost;
      e.damaging = damaging;
      e.entity = -1;
      e.since = since;
      e.wall = wall;
      this._total += cost;
      return e;
    }
    return null;
  }

  public find(kind: LedgerKind | "HAZARD", key: number): LedgerEntry | null {
    for (let i = 0; i < SIZE; i++) {
      const e = this.entries[i];
      if (!e.active || e.key !== key) continue;
      if (kind === "HAZARD" ? e.kind !== "BOSS" : e.kind === kind) return e;
    }
    return null;
  }

  public findEntity(entity: number): LedgerEntry | null {
    for (let i = 0; i < SIZE; i++) {
      const e = this.entries[i];
      if (e.active && e.entity === entity) return e;
    }
    return null;
  }

  public remove(e: LedgerEntry | null): void {
    if (!e || !e.active) return;
    e.active = false;
    this._total = Math.max(0, this._total - e.cost);
  }

  public removeBoss(key: number): void {
    this.remove(this.find("BOSS", key));
  }

  /** Re-sum from scratch (guards float drift; called once per tick). */
  public resum(): number {
    let t = 0;
    for (let i = 0; i < SIZE; i++) if (this.entries[i].active) t += this.entries[i].cost;
    this._total = t;
    return t;
  }

  public count(kind: LedgerKind): number {
    let n = 0;
    for (let i = 0; i < SIZE; i++) if (this.entries[i].active && this.entries[i].kind === kind) n++;
    return n;
  }

  public bossLive(): LedgerEntry | null {
    for (let i = 0; i < SIZE; i++) {
      const e = this.entries[i];
      if (e.active && e.kind === "BOSS") return e;
    }
    return null;
  }

  public clear(kindFilter?: (e: LedgerEntry) => boolean): void {
    for (let i = 0; i < SIZE; i++) {
      const e = this.entries[i];
      if (e.active && (!kindFilter || kindFilter(e))) e.active = false;
    }
    this.resum();
  }
}
