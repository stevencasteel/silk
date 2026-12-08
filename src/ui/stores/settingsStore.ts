/**
 * Player settings (04 §10.2): persisted to `silk_settings_v1`, applied live.
 * Every change publishes SETTINGS_CHANGED once; the game reads
 * `runtime.settings` (SettingsSync) and never touches localStorage.
 */
import { create } from "zustand";
import { DEFAULT_SETTINGS, type Settings, type SettingsInput } from "../../core/config/settings";
import { GameEvent } from "../../core/events/GameEvents";
import { applySettingsTheme, effectiveReducedMotion } from "../theme/theme";
import { uiPublish } from "../bridge/uiBridge";

const KEY = "silk_settings_v1";
const VERSION = 1;

function defaults(): SettingsInput {
  const { reducedMotionEffective, ...rest } = DEFAULT_SETTINGS as Settings;
  void reducedMotionEffective;
  return { ...rest, volume: { ...DEFAULT_SETTINGS.volume } };
}

function load(): SettingsInput {
  const base = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as { v?: number; s?: Partial<SettingsInput> };
    if (!parsed || typeof parsed !== "object" || !parsed.s) return base;
    const s = parsed.s;
    // Keep only known keys with the right primitive type (migration-safe).
    const out = { ...base } as Record<string, unknown>;
    for (const k of Object.keys(base) as (keyof SettingsInput)[]) {
      const v = s[k];
      if (k === "volume") continue;
      if (v !== undefined && (typeof v === typeof base[k] || k === "renderScale")) out[k] = v;
    }
    if (s.volume && typeof s.volume === "object") {
      out.volume = { ...base.volume, ...s.volume };
    }
    return out as unknown as SettingsInput;
  } catch {
    return base;
  }
}

function save(s: SettingsInput): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: VERSION, s }));
  } catch {
    /* private mode or sandbox: settings still apply for this session */
  }
}

export interface SettingsState {
  s: SettingsInput;
  reducedMotion: boolean;
  set: <K extends keyof SettingsInput>(key: K, value: SettingsInput[K]) => void;
  setVolume: (bus: keyof SettingsInput["volume"], value: number) => void;
  resetKeys: (keys: (keyof SettingsInput)[]) => void;
  resetAll: () => void;
  /** Re-publishes the current snapshot (engine (re)attach, OS motion change). */
  publish: () => void;
}

function commit(s: SettingsInput): { s: SettingsInput; reducedMotion: boolean } {
  const reducedMotion = effectiveReducedMotion(s.reducedMotion);
  save(s);
  applySettingsTheme(s, reducedMotion);
  uiPublish(GameEvent.SETTINGS_CHANGED, { settings: s });
  return { s, reducedMotion };
}

const initial = load();

export const useSettings = create<SettingsState>((set, get) => ({
  s: initial,
  reducedMotion: effectiveReducedMotion(initial.reducedMotion),
  set: (key, value) => {
    if (get().s[key] === value) return;
    set(commit({ ...get().s, [key]: value }));
  },
  setVolume: (bus, value) => {
    const v = Math.max(0, Math.min(1, Math.round(value * 100) / 100));
    if (get().s.volume[bus] === v) return;
    set(commit({ ...get().s, volume: { ...get().s.volume, [bus]: v } }));
  },
  resetKeys: (keys) => {
    const d = defaults();
    const next = { ...get().s } as Record<string, unknown>;
    for (const k of keys) next[k] = d[k];
    set(commit(next as unknown as SettingsInput));
  },
  resetAll: () => set(commit(defaults())),
  publish: () => set(commit(get().s))
}));

export function initSettingsTheme(): void {
  const st = useSettings.getState();
  applySettingsTheme(st.s, st.reducedMotion);
  window.matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener?.("change", () => {
    useSettings.getState().publish();
  });
}
