/**
 * Discrete run state for the HUD (04 §14.2 rule 1): changes at most a few
 * times per second, written by HudBridgeSystem from broker events.
 */
import { create } from "zustand";

export interface SessionState {
  hp: number;
  maxHp: number;
  hurtAt: number;
  healAt: number;
  bossHp: number;
  bossMax: number;
  bossHitAt: number;
  phase: 1 | 2 | 3;
  exposed: boolean;
  braced: boolean;
  chain: number;
  trapped: boolean;
  struggle: { progress: number; required: number; mass: number; nextDir: -1 | 0 | 1 };
  freedAt: number;
  paused: boolean;
  difficulty: "STORY" | "NORMAL" | "HARD";
  phaseCard: { phase: 2 | 3; at: number } | null;
  nameCardAt: number;
  set: (p: Partial<SessionState>) => void;
  reset: () => void;
}

const RESET = {
  hp: 5,
  maxHp: 5,
  hurtAt: 0,
  healAt: 0,
  bossHp: 1,
  bossMax: 1,
  bossHitAt: 0,
  phase: 1 as const,
  exposed: false,
  braced: false,
  chain: 0,
  trapped: false,
  struggle: { progress: 0, required: 5, mass: 1, nextDir: 0 as const },
  freedAt: 0,
  paused: false,
  phaseCard: null,
  nameCardAt: 0
};

export const useSession = create<SessionState>((set) => ({
  ...RESET,
  difficulty: "NORMAL",
  set: (p) => set(p),
  reset: () => set(RESET)
}));
