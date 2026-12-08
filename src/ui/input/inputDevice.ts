/**
 * Last-used input device and gamepad family (04 §9.1). Prompts follow the
 * device; changes are debounced 250 ms so a stray touch never flips text
 * mid-sentence. Mouse movement never changes prompts.
 */
import { create } from "zustand";
import { UI_TUNING } from "../../core/config/ui";

export type Device = "keyboard" | "gamepad" | "touch";
export type PadFamily = "xbox" | "playstation" | "generic";

interface DeviceState {
  device: Device;
  family: PadFamily;
  arrows: boolean;
}

export const useInputDevice = create<DeviceState>(() => ({
  device: typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? "touch" : "keyboard",
  family: "generic",
  arrows: false
}));

let pending: Device | null = null;
let timer = 0;

function propose(d: Device, extra?: Partial<DeviceState>): void {
  if (extra) useInputDevice.setState(extra);
  if (useInputDevice.getState().device === d) {
    pending = null;
    return;
  }
  if (pending === d) return;
  pending = d;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (pending) useInputDevice.setState({ device: pending });
    pending = null;
  }, UI_TUNING.INPUT.DEVICE_DEBOUNCE_MS);
}

export function familyOf(id: string): PadFamily {
  const s = id.toLowerCase();
  if (s.includes("054c") || s.includes("dualsense") || s.includes("dualshock") || s.includes("playstation")) return "playstation";
  if (s.includes("045e") || s.includes("xbox") || s.includes("xinput")) return "xbox";
  return "generic";
}

let installed = false;
export function installInputDeviceTracking(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener(
    "keydown",
    (e) => {
      const arrows = e.key.startsWith("Arrow") ? true : /^[a-z]$/i.test(e.key) ? false : useInputDevice.getState().arrows;
      propose("keyboard", arrows !== useInputDevice.getState().arrows ? { arrows } : undefined);
    },
    { capture: true, passive: true }
  );
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "touch") propose("touch");
    },
    { capture: true, passive: true }
  );
  window.addEventListener("gamepadconnected", (e) => {
    useInputDevice.setState({ family: familyOf((e as GamepadEvent).gamepad.id) });
  });
}

/** Called by the gamepad poller on any button or stick > 0.5. */
export function noteGamepad(id: string): void {
  propose("gamepad", { family: familyOf(id) });
}
