// Client weapon state machine: inventory, ammo, deploy/reload timers, CS:GO-style inaccuracy and recoil.
import { WEAPONS, SLOT_OF, cycleTime } from "/shared/weapons.js";
import { IN, RECOIL } from "/shared/constants.js";

const DEG = Math.PI / 180;

export class WeaponState {
  constructor() {
    this.slots = {}; // slot -> weapon id
    this.ammo = {}; // id -> { clip, reserve }
    this.active = null;
    this.last = null;
    this.nextAttack = 0; // time (s) when we may fire again
    this.nextAttack2 = 0;
    this.reloadEnd = 0;
    this.deployEnd = 0;
    this.shotsFired = 0; // recoil index
    this.lastShotTime = -10;
    this.fireInaccuracy = 0; // accumulated inaccuracy from firing (milliradians)
    this.aimPunch = [0, 0]; // [pitch(deg, + = up), yaw(deg)] CS:GO aim punch
    this.triggerHeld = false;
    this.trigger2Held = false;
    this.knifeCombo = 0;
    this.landInaccuracy = 0;
  }

  setInventory(weapons, active, now, { resetAmmo = false } = {}) {
    const prev = new Set(Object.values(this.slots));
    this.slots = { ...weapons };
    for (const id of Object.values(this.slots)) {
      if (!this.ammo[id] || resetAmmo || !prev.has(id)) {
        const w = WEAPONS[id];
        this.ammo[id] = { clip: w?.magazine ?? 0, reserve: w?.reserve ?? 0 };
      }
    }
    const want = active && Object.values(this.slots).includes(active) ? active : this.best();
    if (want !== this.active) this.deploy(want, now);
  }

  best() {
    return this.slots[1] || this.slots[2] || this.slots[3] || null;
  }

  has(id) {
    return Object.values(this.slots).includes(id);
  }

  get def() {
    return WEAPONS[this.active];
  }

  get maxSpeed() {
    return this.def?.maxSpeed ?? 250;
  }

  deploy(id, now) {
    if (!id || !this.has(id)) return false;
    if (id !== this.active) this.last = this.active;
    this.active = id;
    this.reloadEnd = 0;
    const d = WEAPONS[id]?.deployTime ?? 1;
    this.deployEnd = now + d;
    this.nextAttack = Math.max(this.nextAttack, now + Math.min(d, 1));
    this.nextAttack2 = this.nextAttack;
    this.shotsFired = 0;
    return true;
  }

  selectSlot(slot, now) {
    const id = this.slots[slot];
    if (id && id !== this.active) return this.deploy(id, now);
    return false;
  }

  lastInv(now) {
    if (this.last && this.has(this.last)) return this.deploy(this.last, now);
    return false;
  }

  remove(id, now) {
    const slot = SLOT_OF[id];
    if (this.slots[slot] === id) delete this.slots[slot];
    if (this.active === id) {
      this.active = null;
      this.deploy(this.best(), now);
    }
  }

  get reloading() {
    return this.reloadEnd > 0;
  }

  startReload(now) {
    const w = this.def;
    if (!w || w.type === "knife" || this.reloading) return false;
    const a = this.ammo[this.active];
    if (!a || a.clip >= w.magazine || a.reserve <= 0) return false;
    this.reloadEnd = now + w.reloadTime;
    this.shotsFired = 0;
    return true;
  }

  /** Inaccuracy in milliradians given movement state (CS:GO model). */
  inaccuracy(state, speed2d) {
    const w = this.def;
    if (!w || w.type === "knife") return 0;
    let inacc = state.ducked ? w.inaccuracyCrouch : w.inaccuracyStand;
    if (!state.onGround) inacc += w.inaccuracyJump;
    else {
      const maxs = w.maxSpeed;
      const lo = maxs * 0.34, hi = maxs * 0.95; // accurate below 34% speed
      if (speed2d > lo) inacc += w.inaccuracyMove * Math.min(1, (speed2d - lo) / (hi - lo));
    }
    return inacc + this.fireInaccuracy + this.landInaccuracy;
  }

  /**
   * Advance one tick. Returns an array of fire events { kind: "bullet"|"knife", secondary, spreadRad, angleOffset }.
   */
  tick(now, dt, buttons, moveState, speed2d) {
    const events = [];
    const w = this.def;
    // recoil decay (CS:GO HybridDecay on aim punch) when not firing this frame
    const decay = (v) => {
      const e = v * Math.exp(-(RECOIL.decayExp ?? 8) * dt);
      const mag = Math.abs(e);
      const lin = (RECOIL.decayLin ?? 18) * dt;
      return mag > lin ? e - Math.sign(e) * lin : 0;
    };
    this.aimPunch[0] = decay(this.aimPunch[0]);
    this.aimPunch[1] = decay(this.aimPunch[1]);
    if (w && w.type !== "knife") {
      this.fireInaccuracy *= Math.exp(-dt / Math.max(0.05, w.recoveryTime * 0.5));
      if (this.fireInaccuracy < 0.01) this.fireInaccuracy = 0;
    }
    this.landInaccuracy *= Math.exp(-dt * 6);
    if (now - this.lastShotTime > cycleTime(this.active) * 1.6) {
      this.shotsFired = Math.max(0, this.shotsFired - dt / Math.max(0.03, cycleTime(this.active)) * 1.5);
    }

    if (this.reloading && now >= this.reloadEnd) {
      const a = this.ammo[this.active];
      const need = w.magazine - a.clip;
      const take = Math.min(need, a.reserve);
      a.clip += take;
      a.reserve -= take;
      this.reloadEnd = 0;
    }

    const attack = (buttons & IN.ATTACK) !== 0;
    const attack2 = (buttons & IN.ATTACK2) !== 0;
    if (!w) return events;

    if (w.type === "knife") {
      if (attack && now >= this.nextAttack) {
        const first = now - this.lastShotTime > 0.6;
        events.push({ kind: "knife", secondary: false, first });
        this.lastShotTime = now;
        this.nextAttack = now + w.primary.cycle;
        this.nextAttack2 = now + w.primary.cycle;
      } else if (attack2 && now >= this.nextAttack2) {
        events.push({ kind: "knife", secondary: true });
        this.lastShotTime = now;
        this.nextAttack = now + w.secondary.cycle;
        this.nextAttack2 = now + w.secondary.cycle;
      }
      return events;
    }

    if ((buttons & IN.RELOAD) && !this.reloading) this.startReload(now);

    const canFire = attack && now >= this.nextAttack && !this.reloading && (w.auto || !this.triggerHeld);
    if (canFire) {
      const a = this.ammo[this.active];
      if (a.clip <= 0) {
        this.nextAttack = now + 0.2;
        if (a.reserve > 0) this.startReload(now);
      } else {
        a.clip--;
        const inacc = this.inaccuracy(moveState, speed2d);
        const spread = (w.spread || 0) / 1000;
        // CS:GO: random radius is linear in [0,1] (centre weighted), independent for inaccuracy and spread
        const r1 = Math.random(), t1 = Math.random() * Math.PI * 2;
        const r2 = Math.random(), t2 = Math.random() * Math.PI * 2;
        const ix = Math.cos(t1) * r1 * (inacc / 1000) + Math.cos(t2) * r2 * spread;
        const iy = Math.sin(t1) * r1 * (inacc / 1000) + Math.sin(t2) * r2 * spread;
        const scale = RECOIL.weaponRecoilScale ?? 2;
        events.push({
          kind: "bullet",
          // aim punch is applied to the bullet x weapon_recoil_scale
          punchPitch: this.aimPunch[0] * scale,
          punchYaw: this.aimPunch[1] * scale,
          spreadX: ix,
          spreadY: iy,
        });
        // advance recoil pattern
        const pat = w.recoilPattern || [[0, 1]];
        const idx = Math.min(pat.length - 1, Math.floor(this.shotsFired));
        const mag = w.recoilMagnitude ?? 1;
        const jitter = 1 + (Math.random() - 0.5) * 0.12;
        this.aimPunch[0] += pat[idx][1] * mag * jitter;
        this.aimPunch[1] += pat[idx][0] * mag * jitter;
        this.shotsFired += 1;
        this.fireInaccuracy = Math.min(this.fireInaccuracy + (w.inaccuracyFire || 0), 200);
        this.lastShotTime = now;
        this.nextAttack = now + 60 / w.rpm;
        if (a.clip === 0 && a.reserve > 0) {
          // CS auto-reloads after the last bullet when the trigger is released; keep it simple: reload next tick
        }
      }
    }
    this.triggerHeld = attack;
    this.trigger2Held = attack2;
    return events;
  }

  onLand(fallSpeed) {
    const w = this.def;
    if (w && w.type !== "knife") this.landInaccuracy += (w.inaccuracyLand || 0) * Math.min(fallSpeed, 600);
  }
}

export const viewPunchOffset = (ws) => [ws.aimPunch[0] * (RECOIL.weaponRecoilScale ?? 2) * (RECOIL.viewRecoilTracking ?? 0.45), ws.aimPunch[1] * (RECOIL.weaponRecoilScale ?? 2) * (RECOIL.viewRecoilTracking ?? 0.45)];
export { DEG };
