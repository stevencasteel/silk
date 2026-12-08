/**
 * Screen router state (04 §2): one screen plus an overlay stack. Back pops the
 * stack; in `playing` with an empty stack, Back opens pause.
 */
import { create } from "zustand";
import type { BootStage, BootFailureCode, RunStats } from "../../contracts/GameplayTypes";

export type ScreenId = "loading" | "title" | "playing" | "results" | "fatal";
export type OverlayId = "pause" | "settings" | "controls" | "fieldNotes" | "credits" | "difficulty" | "confirm";

export interface ConfirmSpec {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
}

export interface UiState {
  screen: ScreenId;
  overlays: OverlayId[];
  titleStage: "press" | "menu";
  bootStage: BootStage;
  bootTarget: number;
  failure: { code: BootFailureCode; detail: string } | null;
  confirm: ConfirmSpec | null;
  result: { victory: boolean; at: number } | null;
  summary: RunStats | null;
  /** Bumps on every run start (remounts the HUD fresh). */
  runId: number;
  setScreen: (s: ScreenId) => void;
  push: (o: OverlayId) => void;
  pop: () => void;
  clearOverlays: () => void;
  setTitleStage: (s: "press" | "menu") => void;
  setBoot: (stage: BootStage, target: number) => void;
  fail: (code: BootFailureCode, detail: string) => void;
  openConfirm: (c: ConfirmSpec) => void;
  closeConfirm: () => void;
  showResult: (victory: boolean) => void;
  setSummary: (s: RunStats) => void;
  beginRun: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  screen: "loading",
  overlays: [],
  titleStage: "press",
  bootStage: "CODE",
  bootTarget: 0,
  failure: null,
  confirm: null,
  result: null,
  summary: null,
  runId: 0,
  setScreen: (screen) => set({ screen }),
  push: (o) => set((s) => (s.overlays[s.overlays.length - 1] === o ? {} : { overlays: [...s.overlays, o] })),
  pop: () =>
    set((s) => {
      const top = s.overlays[s.overlays.length - 1];
      return { overlays: s.overlays.slice(0, -1), confirm: top === "confirm" ? null : s.confirm };
    }),
  clearOverlays: () => set({ overlays: [], confirm: null }),
  setTitleStage: (titleStage) => set({ titleStage }),
  setBoot: (bootStage, target) => set((s) => ({ bootStage, bootTarget: Math.max(s.bootTarget, target) })),
  fail: (code, detail) => set({ failure: { code, detail }, screen: "fatal", overlays: [] }),
  openConfirm: (confirm) => set((s) => ({ confirm, overlays: [...s.overlays, "confirm"] })),
  closeConfirm: () =>
    set((s) => ({ confirm: null, overlays: s.overlays.filter((o) => o !== "confirm") })),
  showResult: (victory) => set({ result: { victory, at: Date.now() }, screen: "results", overlays: [], confirm: null }),
  setSummary: (summary) => set({ summary }),
  beginRun: () => set((s) => ({ screen: "playing", overlays: [], confirm: null, result: null, summary: null, runId: s.runId + 1 }))
}));

export const topOverlay = (s: UiState): OverlayId | null => s.overlays[s.overlays.length - 1] ?? null;
