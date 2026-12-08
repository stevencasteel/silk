/**
 * Gamepad input (04 §9.2). Polls `navigator.getGamepads()` once per fixed
 * tick and feeds the SAME hold set as keyboard and touch:
 *
 *   Grip / draw left   LB, D-pad ←, or left stick X < −0.5
 *   Grip / draw right  RB, D-pad →, or left stick X > +0.5
 *   Climb / slide      left stick Y (analogue) or D-pad ↑ / ↓
 *   Fire (Button mode) RT or A
 *   Pause              Start: exposed as button state only (WP8 publishes PAUSE_REQUESTED)
 *
 * Stick: 0.35 radial deadzone, 0.15 hysteresis on the grip threshold, so a
 * resting thumb near the edge never chatters a grip. Release stamps are
 * `performance.now()` at the poll that saw the release (the event.timeStamp
 * timebase), so the debounce and perfect-timing maths treat pads exactly like
 * keys. `pollGamepads()` is exported for menus that must poll while the game
 * is paused. Owner: WP1.
 */
import type { ISystem } from "../../../contracts/ISystem";
import { SystemPhase } from "../../../contracts/SystemPhase";
import { ATTACK_INPUT } from "../../../core/config/attack";
import { HoldSet, KeyGroup } from "../attack/HoldSet";

export type GamepadFamily = "xbox" | "playstation" | "generic";

/** Read-only snapshot of the first connected standard gamepad. */
export interface GamepadSnapshot {
  connected: boolean;
  id: string;
  family: GamepadFamily;
  /** Button values 0..1 (standard mapping, 17 entries). */
  buttons: Float32Array;
  /** Left stick X/Y and right stick X/Y, −1..1 (Y down = +). */
  axes: Float32Array;
  /** Rising edge of Start on the latest poll. */
  startPressed: boolean;
  startHeld: boolean;
}

export const gamepadState: GamepadSnapshot = {
  connected: false,
  id: "",
  family: "generic",
  buttons: new Float32Array(17),
  axes: new Float32Array(4),
  startPressed: false,
  startHeld: false
};

export function familyOf(id: string): GamepadFamily {
  const s = id.toLowerCase();
  if (s.includes("054c") || s.includes("dualsense") || s.includes("dualshock")) return "playstation";
  if (s.includes("045e") || s.includes("xbox")) return "xbox";
  return "generic";
}

/** Polls into `gamepadState`. Safe to call from UI code (no game state touched). */
export function pollGamepads(out: GamepadSnapshot = gamepadState): GamepadSnapshot {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const pads = nav && typeof nav.getGamepads === "function" ? nav.getGamepads() : null;
  let pad: Gamepad | null = null;
  if (pads) {
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p && p.connected) {
        pad = p;
        break;
      }
    }
  }
  if (!pad) {
    if (out.connected) {
      out.connected = false;
      out.buttons.fill(0);
      out.axes.fill(0);
    }
    out.startPressed = false;
    out.startHeld = false;
    return out;
  }
  if (!out.connected || out.id !== pad.id) {
    out.id = pad.id;
    out.family = familyOf(pad.id);
  }
  out.connected = true;
  const nb = Math.min(out.buttons.length, pad.buttons.length);
  for (let i = 0; i < nb; i++) out.buttons[i] = pad.buttons[i].value || (pad.buttons[i].pressed ? 1 : 0);
  for (let i = nb; i < out.buttons.length; i++) out.buttons[i] = 0;
  const na = Math.min(out.axes.length, pad.axes.length);
  for (let i = 0; i < na; i++) out.axes[i] = pad.axes[i];
  for (let i = na; i < out.axes.length; i++) out.axes[i] = 0;
  const start = out.buttons[ATTACK_INPUT.PAD.START] > 0.5;
  out.startPressed = start && !out.startHeld;
  out.startHeld = start;
  return out;
}

export class GamepadInputAdapter implements ISystem {
  readonly phase = SystemPhase.Input;
  private stickLeft = false;
  private stickRight = false;

  constructor(private readonly holdSet: HoldSet) {}

  public update(): void {
    const s = pollGamepads();
    const stamp = performance.now();
    const hs = this.holdSet;
    if (!s.connected) {
      this.stickLeft = false;
      this.stickRight = false;
      hs.setPad(KeyGroup.LEFT, false, stamp);
      hs.setPad(KeyGroup.RIGHT, false, stamp);
      hs.setPad(KeyGroup.UP, false, stamp);
      hs.setPad(KeyGroup.DOWN, false, stamp);
      hs.setPad(KeyGroup.FIRE, false, stamp);
      hs.setPadY(0);
      return;
    }
    const B = ATTACK_INPUT.PAD;
    const b = s.buttons;

    // Radial deadzone on the left stick, then rescale to 0..1 outside it.
    let sx = s.axes[0];
    let sy = -s.axes[1]; // up = +
    const mag = Math.sqrt(sx * sx + sy * sy);
    const dz = ATTACK_INPUT.PAD_DEADZONE;
    if (mag < dz) {
      sx = 0;
      sy = 0;
    } else {
      const k = (mag - dz) / (1 - dz) / mag;
      sx *= k;
      sy *= k;
    }
    const on = ATTACK_INPUT.PAD_STICK_GRIP;
    const off = on - ATTACK_INPUT.PAD_HYSTERESIS;
    this.stickLeft = this.stickLeft ? sx < -off : sx < -on;
    this.stickRight = this.stickRight ? sx > off : sx > on;

    hs.setPad(KeyGroup.LEFT, b[B.LB] > 0.5 || b[B.DLEFT] > 0.5 || this.stickLeft, stamp);
    hs.setPad(KeyGroup.RIGHT, b[B.RB] > 0.5 || b[B.DRIGHT] > 0.5 || this.stickRight, stamp);
    hs.setPad(KeyGroup.UP, b[B.DUP] > 0.5, stamp);
    hs.setPad(KeyGroup.DOWN, b[B.DDOWN] > 0.5, stamp);
    hs.setPad(KeyGroup.FIRE, b[B.RT] > ATTACK_INPUT.PAD_TRIGGER || b[B.A] > 0.5, stamp);
    // Analogue climb / slide only when the stick is mostly vertical, so a
    // diagonal grip push does not also slide the cocoon.
    hs.setPadY(Math.abs(sy) > Math.abs(sx) * 0.5 ? sy : 0);
  }
}
