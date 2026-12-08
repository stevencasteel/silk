/**
 * Profile (04 §10.2, §11.1): `silk_profile_v1` holds the ProfileSnapshot the
 * game reads (First Thread, coach/callout retirement, checkpoint) plus records
 * and Field Notes counters. Migrates the legacy `silk_stats` {wins, losses}.
 * Publishes PROFILE_CHANGED on every change (replaces ProfilePersistenceSystem).
 */
import { create } from "zustand";
import { DEFAULT_PROFILE, type ProfileSnapshot } from "../../core/config/settings";
import { GameEvent } from "../../core/events/GameEvents";
import type { RunStats } from "../../contracts/GameplayTypes";
import { uiPublish } from "../bridge/uiBridge";

const KEY = "silk_profile_v1";
const LEGACY_KEY = "silk_stats";

export interface Records {
  bestTimeS: number | null;
  bestChain: number;
  mostCrits: number;
  wins: number;
  attempts: number;
  totalCrits: number;
}

export type NewBest = { time: boolean; chain: boolean; crits: boolean };

export interface ProfileData {
  snap: ProfileSnapshot;
  records: Records;
  /** Field Notes: first-performed flags per verb id. */
  notes: Record<string, number>;
}

const EMPTY_RECORDS: Records = { bestTimeS: null, bestChain: 0, mostCrits: 0, wins: 0, attempts: 0, totalCrits: 0 };

function fresh(): ProfileData {
  return {
    snap: { ...DEFAULT_PROFILE, seenCoach: {}, retiredCallouts: {} },
    records: { ...EMPTY_RECORDS },
    notes: {}
  };
}

function load(): ProfileData {
  const base = fresh();
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ProfileData>;
      return {
        snap: { ...base.snap, ...(p.snap ?? {}) },
        records: { ...base.records, ...(p.records ?? {}) },
        notes: { ...(p.notes ?? {}) }
      };
    }
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      const l = JSON.parse(legacy) as { wins?: number; losses?: number };
      const wins = typeof l.wins === "number" ? l.wins : 0;
      const losses = typeof l.losses === "number" ? l.losses : 0;
      base.records.wins = wins;
      base.records.attempts = wins + losses;
      localStorage.removeItem(LEGACY_KEY);
      save(base);
    }
  } catch {
    /* corrupt or unavailable storage: start fresh */
  }
  return base;
}

function save(p: ProfileData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* session-only */
  }
}

export interface ProfileState extends ProfileData {
  update: (fn: (p: ProfileData) => ProfileData) => void;
  bumpCoach: (id: string) => void;
  bumpCallout: (id: string) => void;
  note: (verb: string) => void;
  setCheckpoint: (cp: 0 | 1 | 2 | 3) => void;
  setFirstThreadDone: () => void;
  recordRun: (r: RunStats) => NewBest;
  clearRecords: () => void;
  publish: () => void;
}

function commit(p: ProfileData): ProfileData {
  save(p);
  uiPublish(GameEvent.PROFILE_CHANGED, { profile: p.snap });
  return p;
}

const pick = (s: ProfileState): ProfileData => ({ snap: s.snap, records: s.records, notes: s.notes });

export const useProfile = create<ProfileState>((set, get) => ({
  ...load(),
  update: (fn) => set(commit(fn(pick(get())))),
  bumpCoach: (id) =>
    get().update((p) => ({ ...p, snap: { ...p.snap, seenCoach: { ...p.snap.seenCoach, [id]: (p.snap.seenCoach[id] ?? 0) + 1 } } })),
  bumpCallout: (id) =>
    get().update((p) => ({
      ...p,
      snap: { ...p.snap, retiredCallouts: { ...p.snap.retiredCallouts, [id]: (p.snap.retiredCallouts[id] ?? 0) + 1 } }
    })),
  note: (verb) => {
    if (get().notes[verb]) return;
    get().update((p) => ({ ...p, notes: { ...p.notes, [verb]: 1 } }));
  },
  setCheckpoint: (cp) => {
    if (get().snap.checkpoint === cp) return;
    get().update((p) => ({ ...p, snap: { ...p.snap, checkpoint: cp } }));
  },
  setFirstThreadDone: () => {
    if (get().snap.firstThreadDone) return;
    get().update((p) => ({ ...p, snap: { ...p.snap, firstThreadDone: true } }));
  },
  recordRun: (r) => {
    const rec = get().records;
    const best: NewBest = {
      time: r.victory && (rec.bestTimeS === null || r.timeS < rec.bestTimeS),
      chain: r.bestChain > rec.bestChain,
      crits: r.crits > rec.mostCrits
    };
    get().update((p) => ({
      ...p,
      records: {
        bestTimeS: best.time ? r.timeS : rec.bestTimeS,
        bestChain: Math.max(rec.bestChain, r.bestChain),
        mostCrits: Math.max(rec.mostCrits, r.crits),
        wins: rec.wins + (r.victory ? 1 : 0),
        attempts: rec.attempts + 1,
        totalCrits: rec.totalCrits + r.crits
      }
    }));
    return best;
  },
  clearRecords: () => get().update((p) => ({ ...p, records: { ...EMPTY_RECORDS } })),
  publish: () => set(commit(pick(get())))
}));
