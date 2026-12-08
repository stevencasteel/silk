/**
 * The hold set (01 §5.1–5.3): every held input that keeps a draw alive,
 * across keyboard, touch and gamepad, with DOMHighResTimeStamp press/release
 * stamps (`event.timeStamp`, or `performance.now()` at the gamepad poll: the
 * same timebase).
 *
 *   Release mode: the toward-wall key(s) + gamepad toward inputs + the owning
 *                 side pointer(s) + brace pointers (MIDDLE, started while gripping).
 *   Button mode:  Space / J + gamepad FIRE + middle pointers.
 *   W / S never belong to it.
 *
 * Event-driven writes; allocation-free queries (the per-tick path). Blur and
 * pause latch the set (01 §5.2): while BLURRED it reads as held, on resume a
 * GRACE window lets the player re-hold before the draw drops. Never fires.
 * Owner: WP1.
 */
import { ATTACK } from "../../../core/config/attack";
import type { PointerRole } from "../input/PointerRoles";
import { sideOf } from "../input/PointerRoles";

export type FireMode = "RELEASE" | "BUTTON";
export type BlurState = "NONE" | "BLURRED" | "GRACE";

/** Key groups. */
export enum KeyGroup {
  LEFT = 0,
  RIGHT = 1,
  UP = 2,
  DOWN = 3,
  FIRE = 4
}
const GROUPS = 5;

const KEY_GROUP: Readonly<Record<string, KeyGroup>> = {
  a: KeyGroup.LEFT,
  arrowleft: KeyGroup.LEFT,
  d: KeyGroup.RIGHT,
  arrowright: KeyGroup.RIGHT,
  w: KeyGroup.UP,
  arrowup: KeyGroup.UP,
  s: KeyGroup.DOWN,
  arrowdown: KeyGroup.DOWN,
  " ": KeyGroup.FIRE,
  spacebar: KeyGroup.FIRE,
  j: KeyGroup.FIRE
};

export function keyGroupOf(key: string): KeyGroup | undefined {
  return KEY_GROUP[key];
}

interface Channel {
  held: boolean;
  press: number;
  release: number;
}

function channel(): Channel {
  return { held: false, press: Number.NEGATIVE_INFINITY, release: Number.NEGATIVE_INFINITY };
}

interface PointerRecord {
  id: number;
  active: boolean;
  role: PointerRole;
  /** MIDDLE pointer that started while gripping: joins the Release-mode hold set. */
  brace: boolean;
  startY: number;
  curY: number;
  press: number;
}

const MAX_POINTERS = 10;

export class HoldSet {
  private readonly keyCount = new Int8Array(GROUPS);
  private readonly keys: Channel[] = [];
  private readonly heldKeys = new Set<string>();
  private readonly pad: Channel[] = [];
  private padY = 0;
  private readonly pointers: PointerRecord[] = [];
  /** Latest pointer press / release stamps per aggregate (pointer records are recycled). */
  private sidePress = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  private sideRelease = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  private braceRelease = Number.NEGATIVE_INFINITY;
  private middlePress = Number.NEGATIVE_INFINITY;
  private middleRelease = Number.NEGATIVE_INFINITY;

  /** Set by AttackStateSystem every tick: brace eligibility and blur latching. */
  public gripActive = false;
  /** Wall of the current grip (owning side pointer for climb/slide drag). */
  public gripWall: -1 | 0 | 1 = 0;
  public blurState: BlurState = "NONE";
  public graceUntil = 0;
  /** Last input device that pressed something (the UI reads it for prompts). */
  public lastDevice: "keyboard" | "touch" | "gamepad" | "mouse" = "keyboard";
  /** Touch drag full scale in CSS px (01 §5.1). */
  private readonly dragFull = ATTACK.TOUCH_DRAG_FULL_PX;
  private readonly dragDead = ATTACK.TOUCH_DRAG_DEADZONE_PX;

  constructor() {
    for (let i = 0; i < GROUPS; i++) {
      this.keys.push(channel());
      this.pad.push(channel());
    }
    for (let i = 0; i < MAX_POINTERS; i++) {
      this.pointers.push({ id: -1, active: false, role: "MIDDLE", brace: false, startY: 0, curY: 0, press: 0 });
    }
  }

  // ---------------------------------------------------------------------------
  // Writes (event handlers / gamepad poll)
  // ---------------------------------------------------------------------------

  /** Returns true when the key belongs to the game (caller may preventDefault). */
  public keyDown(key: string, stamp: number): boolean {
    const g = KEY_GROUP[key];
    if (g === undefined) return false;
    this.lastDevice = "keyboard";
    if (this.heldKeys.has(key)) return true; // auto-repeat
    this.heldKeys.add(key);
    const ch = this.keys[g];
    this.keyCount[g]++;
    if (!ch.held) {
      ch.held = true;
      ch.press = stamp;
    }
    return true;
  }

  public keyUp(key: string, stamp: number): void {
    const g = KEY_GROUP[key];
    if (g === undefined || !this.heldKeys.delete(key)) return;
    const ch = this.keys[g];
    this.keyCount[g] = Math.max(0, this.keyCount[g] - 1);
    if (this.keyCount[g] === 0 && ch.held) {
      ch.held = false;
      ch.release = stamp;
    }
  }

  public setPad(group: KeyGroup, held: boolean, stamp: number): void {
    const ch = this.pad[group];
    if (held === ch.held) return;
    ch.held = held;
    if (held) {
      ch.press = stamp;
      this.lastDevice = "gamepad";
    } else {
      ch.release = stamp;
    }
  }

  /** Analogue vertical (−1..1, + = up) after deadzone; 0 when no pad. */
  public setPadY(y: number): void {
    this.padY = y;
  }

  public pointerDown(id: number, role: PointerRole, clientY: number, stamp: number, touch: boolean): void {
    let rec: PointerRecord | undefined;
    for (let i = 0; i < this.pointers.length; i++) {
      const p = this.pointers[i];
      if (p.active && p.id === id) {
        rec = p;
        break;
      }
      if (!rec && !p.active) rec = p;
    }
    if (!rec) return; // more than 10 fingers
    rec.id = id;
    rec.active = true;
    rec.role = role;
    rec.brace = role === "MIDDLE" && this.gripActive;
    rec.startY = clientY;
    rec.curY = clientY;
    rec.press = stamp;
    this.lastDevice = touch ? "touch" : "mouse";
    const side = sideOf(role);
    if (side !== 0) this.sidePress[side < 0 ? 0 : 1] = stamp;
    else this.middlePress = stamp;
  }

  public pointerMove(id: number, clientY: number): void {
    const rec = this.find(id);
    if (rec) rec.curY = clientY;
  }

  /** A lift. Returns the role it had (or null when unknown). */
  public pointerUp(id: number, stamp: number): PointerRole | null {
    const rec = this.find(id);
    if (!rec) return null;
    rec.active = false;
    const side = sideOf(rec.role);
    if (side !== 0) this.sideRelease[side < 0 ? 0 : 1] = stamp;
    else {
      this.middleRelease = stamp;
      if (rec.brace) this.braceRelease = stamp;
    }
    return rec.role;
  }

  public hasPointer(id: number): boolean {
    return this.find(id) !== undefined;
  }

  /** Re-anchor side-pointer drags at the grip so climb/slide measures from there. */
  public onGrip(): void {
    for (let i = 0; i < this.pointers.length; i++) {
      const p = this.pointers[i];
      if (p.active) p.startY = p.curY;
    }
  }

  /**
   * Window blur, tab hide or pause: every input is released at `stamp`
   * (browsers drop key-ups while unfocused). While gripping, the set latches
   * BLURRED: it reads as held and the draw's timers freeze until `resume`.
   */
  public blur(stamp: number): void {
    this.releaseAll(stamp);
    if (this.gripActive && this.blurState === "NONE") this.blurState = "BLURRED";
  }

  /** Focus regained / unpaused: start the re-hold grace (01 D15). */
  public resume(stamp: number): void {
    if (this.blurState === "BLURRED") {
      this.blurState = "GRACE";
      this.graceUntil = stamp + ATTACK.BLUR_REHOLD_GRACE * 1000;
    }
  }

  /** pointercancel inside a grip: treated as BLUR, with the grace starting at once. */
  public cancelPointer(id: number, stamp: number): void {
    this.pointerUp(id, stamp);
    if (this.gripActive) {
      this.blurState = "GRACE";
      this.graceUntil = stamp + ATTACK.BLUR_REHOLD_GRACE * 1000;
    }
  }

  public clearBlur(): void {
    this.blurState = "NONE";
  }

  public releaseAll(stamp: number): void {
    this.heldKeys.clear();
    for (let g = 0; g < GROUPS; g++) {
      this.keyCount[g] = 0;
      const k = this.keys[g];
      if (k.held) {
        k.held = false;
        k.release = stamp;
      }
      const p = this.pad[g];
      if (p.held) {
        p.held = false;
        p.release = stamp;
      }
    }
    this.padY = 0;
    for (let i = 0; i < this.pointers.length; i++) {
      if (this.pointers[i].active) this.pointerUp(this.pointers[i].id, stamp);
    }
  }

  // ---------------------------------------------------------------------------
  // Queries (allocation-free; called every tick)
  // ---------------------------------------------------------------------------

  public towardHeld(side: -1 | 1): boolean {
    const g = side < 0 ? KeyGroup.LEFT : KeyGroup.RIGHT;
    if (this.keys[g].held || this.pad[g].held) return true;
    const role: PointerRole = side < 0 ? "SIDE_L" : "SIDE_R";
    for (let i = 0; i < this.pointers.length; i++) {
      const p = this.pointers[i];
      if (p.active && p.role === role) return true;
    }
    return false;
  }

  /** Latest press stamp of any toward input for `side`. */
  public towardPress(side: -1 | 1): number {
    const g = side < 0 ? KeyGroup.LEFT : KeyGroup.RIGHT;
    return Math.max(this.keys[g].press, this.pad[g].press, this.sidePress[side < 0 ? 0 : 1]);
  }

  private towardRelease(side: -1 | 1): number {
    const g = side < 0 ? KeyGroup.LEFT : KeyGroup.RIGHT;
    return Math.max(this.keys[g].release, this.pad[g].release, this.sideRelease[side < 0 ? 0 : 1]);
  }

  public fireHeld(): boolean {
    if (this.keys[KeyGroup.FIRE].held || this.pad[KeyGroup.FIRE].held) return true;
    for (let i = 0; i < this.pointers.length; i++) {
      const p = this.pointers[i];
      if (p.active && p.role === "MIDDLE") return true;
    }
    return false;
  }

  public firePress(): number {
    return Math.max(this.keys[KeyGroup.FIRE].press, this.pad[KeyGroup.FIRE].press, this.middlePress);
  }

  private fireRelease(): number {
    return Math.max(this.keys[KeyGroup.FIRE].release, this.pad[KeyGroup.FIRE].release, this.middleRelease);
  }

  public braceHeld(): boolean {
    for (let i = 0; i < this.pointers.length; i++) {
      const p = this.pointers[i];
      if (p.active && p.brace) return true;
    }
    return false;
  }

  /** Is the hold set non-empty for a grip on `wallDir`? Latched true while BLURRED. */
  public held(wallDir: -1 | 1, mode: FireMode): boolean {
    if (this.blurState === "BLURRED") return true;
    if (mode === "BUTTON") return this.fireHeld();
    return this.towardHeld(wallDir) || this.braceHeld();
  }

  /** Physically held (ignores the blur latch). */
  public physicallyHeld(wallDir: -1 | 1, mode: FireMode): boolean {
    if (mode === "BUTTON") return this.fireHeld();
    return this.towardHeld(wallDir) || this.braceHeld();
  }

  /** Stamp at which the hold set became empty (valid when `held()` is false). */
  public emptySince(wallDir: -1 | 1, mode: FireMode): number {
    if (mode === "BUTTON") return this.fireRelease();
    return Math.max(this.towardRelease(wallDir), this.braceRelease);
  }

  /** Steering intent −1..1 (right − left). */
  public steerX(): number {
    let x = 0;
    if (this.towardHeld(-1)) x -= 1;
    if (this.towardHeld(1)) x += 1;
    return x;
  }

  /**
   * Vertical intent −1..1 (+ = up): W/S, gamepad stick / D-pad, and on touch
   * either the owning side pointer's drag (gripping) or a held middle third
   * (reel in, airborne).
   */
  public verticalY(): number {
    let y = 0;
    if (this.keys[KeyGroup.UP].held) y += 1;
    if (this.keys[KeyGroup.DOWN].held) y -= 1;
    if (this.pad[KeyGroup.UP].held) y += 1;
    if (this.pad[KeyGroup.DOWN].held) y -= 1;
    y += this.padY;

    if (this.gripActive && this.gripWall !== 0) {
      const role: PointerRole = this.gripWall < 0 ? "SIDE_L" : "SIDE_R";
      let newest: PointerRecord | null = null;
      for (let i = 0; i < this.pointers.length; i++) {
        const p = this.pointers[i];
        if (p.active && p.role === role && (!newest || p.press > newest.press)) newest = p;
      }
      if (newest) {
        const drag = newest.startY - newest.curY; // screen up = positive
        const mag = Math.abs(drag);
        if (mag > this.dragDead) {
          const v = Math.min(1, (mag - this.dragDead) / Math.max(1, this.dragFull - this.dragDead));
          y += drag > 0 ? v : -v;
        }
      }
    } else {
      for (let i = 0; i < this.pointers.length; i++) {
        const p = this.pointers[i];
        if (p.active && p.role === "MIDDLE") {
          y += 1;
          break;
        }
      }
    }
    return y > 1 ? 1 : y < -1 ? -1 : y;
  }

  /** Any input held at all (for SEVER arming). */
  public anyHeld(): boolean {
    for (let g = 0; g < GROUPS; g++) if (this.keys[g].held || this.pad[g].held) return true;
    for (let i = 0; i < this.pointers.length; i++) if (this.pointers[i].active) return true;
    return false;
  }

  /** Debug description (allocates; ?attackdebug only). */
  public describe(): string {
    const parts: string[] = [];
    const names = ["L", "R", "U", "D", "FIRE"];
    for (let g = 0; g < GROUPS; g++) {
      if (this.keys[g].held) parts.push("key:" + names[g]);
      if (this.pad[g].held) parts.push("pad:" + names[g]);
    }
    for (const p of this.pointers) if (p.active) parts.push(`ptr${p.id}:${p.role}${p.brace ? "+brace" : ""}`);
    if (this.blurState !== "NONE") parts.push(this.blurState);
    return parts.length ? parts.join(" ") : "(empty)";
  }

  private find(id: number): PointerRecord | undefined {
    for (let i = 0; i < this.pointers.length; i++) {
      const p = this.pointers[i];
      if (p.active && p.id === id) return p;
    }
    return undefined;
  }
}
