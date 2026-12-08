/**
 * Transient feeds (04 §8.6, §8.7; 01 §9.2): callout queue (one at a time,
 * failure > outcome > tip, equal priority queues with cap 2, retirement via
 * profile), damage-number pool of 4, coach queue (1 visible, cap 2, oldest
 * dropped, min 2.5 s on screen). State changes only on enqueue/expire.
 */
import { create } from "zustand";
import type { CalloutId, CoachId } from "../../contracts/GameplayTypes";
import { CALLOUTS, type CalloutPriority } from "../strings/en";
import { UI_TUNING } from "../../core/config/ui";
import { useProfile } from "./profileStore";
import { useSettings } from "./settingsStore";
import { announce } from "../kit/liveRegion";

export interface Callout {
  key: number;
  id: CalloutId;
  value: number;
  pri: CalloutPriority;
  x: number;
  y: number;
}

export interface DamageNumber {
  key: number;
  value: number;
  crit: boolean;
  x: number;
  y: number;
}

export interface CoachCard {
  key: number;
  id: CoachId;
  shownAt: number;
  done: boolean;
}

interface FeedState {
  callout: Callout | null;
  queue: Callout[];
  dmg: DamageNumber[];
  coach: CoachCard | null;
  coachQueue: CoachId[];
}

export const useFeeds = create<FeedState>(() => ({ callout: null, queue: [], dmg: [], coach: null, coachQueue: [] }));

let seq = 1;
let calloutTimer = 0;
let coachTimer = 0;

const calloutMs = (): number =>
  useSettings.getState().s.calloutDuration === "LONG" ? UI_TUNING.CALLOUT_LONG_MS : 1100;

export function calloutText(id: CalloutId, value: number): string {
  return CALLOUTS[id].text.replace("{N}", String(Math.round(value)));
}

function showCallout(c: Callout): void {
  useFeeds.setState({ callout: c });
  announce(calloutText(c.id, c.value).replace(/\{[A-Z_]+\}/g, ""));
  window.clearTimeout(calloutTimer);
  calloutTimer = window.setTimeout(() => {
    const q = useFeeds.getState().queue;
    if (q.length) {
      useFeeds.setState({ queue: q.slice(1) });
      showCallout(q[0]);
    } else useFeeds.setState({ callout: null });
  }, calloutMs());
}

export function pushCallout(id: CalloutId, value: number, x: number, y: number): void {
  const spec = CALLOUTS[id];
  if (!spec) return;
  if (spec.retire > 0) {
    const shown = useProfile.getState().snap.retiredCallouts[id] ?? 0;
    if (shown >= spec.retire) return;
    useProfile.getState().bumpCallout(id);
  }
  const c: Callout = { key: seq++, id, value, pri: spec.pri, x, y };
  const cur = useFeeds.getState().callout;
  if (!cur || c.pri > cur.pri) {
    showCallout(c);
    return;
  }
  if (c.pri < cur.pri) return;
  const q = useFeeds.getState().queue.concat(c);
  useFeeds.setState({ queue: q.length > 2 ? q.slice(q.length - 2) : q });
}

export function pushDamage(value: number, crit: boolean, x: number, y: number): void {
  if (!useSettings.getState().s.damageNumbers) return;
  const d = useFeeds.getState().dmg;
  const next = d.length >= UI_TUNING.HUD.DMG_POOL ? d.slice(1) : d.slice();
  const key = seq++;
  next.push({ key, value, crit, x, y });
  useFeeds.setState({ dmg: next });
  window.setTimeout(() => {
    useFeeds.setState({ dmg: useFeeds.getState().dmg.filter((n) => n.key !== key) });
  }, 760);
}

function showCoach(id: CoachId): void {
  useProfile.getState().bumpCoach(id);
  useFeeds.setState({ coach: { key: seq++, id, shownAt: Date.now(), done: false } });
}

export function requestCoach(id: CoachId): void {
  if (!useSettings.getState().s.tutorialTips) return;
  const st = useFeeds.getState();
  if (st.coach?.id === id || st.coachQueue.includes(id)) return;
  if (!st.coach) {
    showCoach(id);
    return;
  }
  const q = st.coachQueue.concat(id);
  useFeeds.setState({ coachQueue: q.length > UI_TUNING.COACH.QUEUE_CAP ? q.slice(1) : q });
}

function nextCoach(): void {
  const q = useFeeds.getState().coachQueue;
  if (q.length) {
    useFeeds.setState({ coachQueue: q.slice(1), coach: null });
    showCoach(q[0]);
  } else useFeeds.setState({ coach: null });
}

export function completeCoach(id: CoachId, how: "DONE" | "TIMEOUT" | "SKIPPED"): void {
  const st = useFeeds.getState();
  if (st.coach?.id !== id) {
    useFeeds.setState({ coachQueue: st.coachQueue.filter((q) => q !== id) });
    return;
  }
  window.clearTimeout(coachTimer);
  if (how === "DONE") {
    useFeeds.setState({ coach: { ...st.coach, done: true } });
    coachTimer = window.setTimeout(nextCoach, UI_TUNING.COACH.DONE_MS + 200);
    return;
  }
  const left = Math.max(0, UI_TUNING.COACH.MIN_SHOW_MS - (Date.now() - st.coach.shownAt));
  coachTimer = window.setTimeout(nextCoach, left);
}

export function clearFeeds(): void {
  window.clearTimeout(calloutTimer);
  window.clearTimeout(coachTimer);
  useFeeds.setState({ callout: null, queue: [], dmg: [], coach: null, coachQueue: [] });
}
