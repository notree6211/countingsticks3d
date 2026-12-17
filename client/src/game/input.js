// Input: key/mouse state, raw mouse deltas (pointer lock), scroll-wheel pulses.
// Binds use KeyboardEvent.code or MOUSE1..5 / MWHEELUP / MWHEELDOWN.
import { IN } from "/shared/constants.js";

export const DEFAULT_BINDS = {
  KeyW: "+forward",
  KeyS: "+back",
  KeyA: "+moveleft",
  KeyD: "+moveright",
  Space: "+jump",
  MWHEELDOWN: "+jump",
  MWHEELUP: "+jump",
  ControlLeft: "+duck",
  KeyC: "+duck",
  ShiftLeft: "+speed",
  MOUSE1: "+attack",
  MOUSE2: "+attack2",
  KeyR: "+reload",
  KeyE: "+use",
  Digit1: "slot1",
  Digit2: "slot2",
  Digit3: "slot3",
  KeyQ: "lastinv",
  KeyG: "drop",
};

const BUTTON_OF = {
  "+forward": IN.FORWARD,
  "+back": IN.BACK,
  "+moveleft": IN.MOVELEFT,
  "+moveright": IN.MOVERIGHT,
  "+jump": IN.JUMP,
  "+duck": IN.DUCK,
  "+speed": IN.SPEED,
  "+attack": IN.ATTACK,
  "+attack2": IN.ATTACK2,
  "+reload": IN.RELOAD,
  "+use": IN.USE,
};

export class Input {
  constructor(canvas, { onCommand } = {}) {
    this.canvas = canvas;
    this.onCommand = onCommand || (() => {});
    this.binds = { ...DEFAULT_BINDS, ...loadBinds() };
    this.held = new Set(); // bind keys currently held
    this.pulses = 0; // pending wheel jump pulses (each = jump held for exactly one tick)
    this.pulseButtons = 0;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.enabled = false; // game has focus (pointer locked)
    this.lastMoveKey = { fb: 0, lr: 0 }; // most recent of opposing keys (null-cancel off: CS:GO cancels)

    document.addEventListener("pointerlockchange", () => {
      this.enabled = document.pointerLockElement === canvas;
      if (!this.enabled) this.releaseAll();
    });
    window.addEventListener("keydown", (e) => this.onKey(e, true));
    window.addEventListener("keyup", (e) => this.onKey(e, false));
    window.addEventListener("mousedown", (e) => this.onMouse(e, true));
    window.addEventListener("mouseup", (e) => this.onMouse(e, false));
    window.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    window.addEventListener("mousemove", (e) => {
      if (!this.enabled) return;
      this.mouseDX += e.movementX || 0;
      this.mouseDY += e.movementY || 0;
    });
    window.addEventListener("blur", () => this.releaseAll());
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  async lock() {
    try {
      await this.canvas.requestPointerLock({ unadjustedMovement: true }); // raw input, like m_rawinput 1
    } catch {
      try { await this.canvas.requestPointerLock(); } catch {}
    }
  }

  releaseAll() {
    this.held.clear();
  }

  setBind(key, cmd) {
    this.binds[key] = cmd;
    saveBinds(this.binds);
  }

  onKey(e, down) {
    if (!this.enabled) return;
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    const cmd = this.binds[e.code];
    if (!cmd) return;
    e.preventDefault();
    this.trigger(e.code, cmd, down, e.repeat);
  }

  onMouse(e, down) {
    if (!this.enabled) return;
    const key = `MOUSE${e.button + 1}`;
    const cmd = this.binds[key];
    if (cmd) {
      e.preventDefault();
      this.trigger(key, cmd, down, false);
    }
  }

  onWheel(e) {
    if (!this.enabled) return;
    e.preventDefault();
    const key = e.deltaY > 0 ? "MWHEELDOWN" : "MWHEELUP";
    const cmd = this.binds[key];
    if (!cmd) return;
    if (BUTTON_OF[cmd]) {
      // A wheel notch is a +cmd/-cmd pair: held for one tick
      this.pulseButtons |= BUTTON_OF[cmd];
      this.pulses++;
    } else this.onCommand(cmd);
  }

  trigger(key, cmd, down, repeat) {
    if (BUTTON_OF[cmd]) {
      if (down) {
        this.held.add(key);
        if (cmd === "+forward") this.lastMoveKey.fb = 1;
        if (cmd === "+back") this.lastMoveKey.fb = -1;
        if (cmd === "+moveleft") this.lastMoveKey.lr = -1;
        if (cmd === "+moveright") this.lastMoveKey.lr = 1;
      } else this.held.delete(key);
      return;
    }
    if (down && !repeat) this.onCommand(cmd);
  }

  /** Build the button bitfield for this tick (consumes one wheel pulse). */
  sampleButtons() {
    let b = 0;
    for (const key of this.held) b |= BUTTON_OF[this.binds[key]] || 0;
    if (this.pulses > 0) {
      b |= this.pulseButtons;
      this.pulses = 0; // all notches since last tick collapse into one tick press (like Source)
      this.pulseButtons = 0;
    }
    return b;
  }

  consumeMouse() {
    const d = [this.mouseDX, this.mouseDY];
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }
}

function loadBinds() {
  try { return JSON.parse(localStorage.getItem("cs3d_binds") || "{}"); } catch { return {}; }
}
function saveBinds(b) {
  try { localStorage.setItem("cs3d_binds", JSON.stringify(b)); } catch {}
}

/** Source-style move amounts from buttons: opposing keys cancel (CS:GO behaviour). */
export function moveFromButtons(b, speed = 450) {
  let f = 0, s = 0;
  if (b & IN.FORWARD) f += speed;
  if (b & IN.BACK) f -= speed;
  if (b & IN.MOVERIGHT) s += speed;
  if (b & IN.MOVELEFT) s -= speed;
  return { forwardmove: f, sidemove: s };
}
