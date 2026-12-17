// Source-engine (CS:GO / CS2) player movement, ported from CGameMovement / CCSGameMovement.
// Deterministic, tick based (64 tick). Shared by client prediction and (later) server validation.
//
// Differences from stock CS on purpose (per design): no stamina, no PreventBunnyJumping,
// no auto-bhop. Bhop only works by pressing jump on the exact landing tick (scroll wheel).

import { MOVE, HULL, IN, TICK_DT } from "./constants.js";

const DIST_EPSILON = 0.03125;
const MAX_CLIP_PLANES = 5;
const DEG2RAD = Math.PI / 180;

export function createPlayerState(origin = [0, 0, 0], yaw = 0) {
  return {
    origin: [...origin],
    velocity: [0, 0, 0],
    onGround: false,
    groundNormal: [0, 0, 1],
    ducked: false, // FL_DUCKING / m_bDucked
    ducking: false, // m_bDucking (transition)
    duckAmount: 0,
    duckSpeed: MOVE.duckSpeedIdeal,
    lastPosFullCrouchSpeed: [origin[0], origin[1]],
    oldButtons: 0,
    surfaceFriction: 1,
    fallVelocity: 0,
    viewOffset: HULL.viewStand,
    isWalking: false,
    noclip: false,
    yaw,
    pitch: 0,
    // events produced by the last tick (consumed by caller)
    events: { jumped: false, landed: false, landSpeed: 0, fallDamage: 0, stepped: 0 },
  };
}

export function cloneState(s) {
  return {
    ...s,
    origin: [...s.origin],
    velocity: [...s.velocity],
    groundNormal: [...s.groundNormal],
    lastPosFullCrouchSpeed: [...s.lastPosFullCrouchSpeed],
    events: { ...s.events },
  };
}

const approach = (target, value, speed) => {
  const d = target - value;
  if (d > speed) return value + speed;
  if (d < -speed) return value - speed;
  return target;
};

/**
 * Advance one tick.
 * @param {object} s player state (mutated)
 * @param {object} cmd { forwardmove, sidemove, buttons, yaw, pitch }  (yaw/pitch in degrees, Source convention)
 * @param {CollisionWorld} world
 * @param {object} opts { maxspeed (weapon), dt }
 */
export function playerMove(s, cmd, world, opts = {}) {
  const dt = opts.dt ?? TICK_DT;
  const m = new MoveCtx(s, cmd, world, dt, opts.maxspeed ?? 250);
  m.run();
  return s;
}

class MoveCtx {
  constructor(s, cmd, world, dt, weaponMaxSpeed) {
    this.s = s;
    this.world = world;
    this.dt = dt;
    this.buttons = cmd.buttons | 0;
    this.forwardmove = cmd.forwardmove || 0;
    this.sidemove = cmd.sidemove || 0;
    this.yaw = cmd.yaw ?? s.yaw;
    this.pitch = cmd.pitch ?? s.pitch;
    this.weaponMaxSpeed = weaponMaxSpeed;
    this.maxspeed = Math.min(MOVE.maxspeed, weaponMaxSpeed);
    this.speedCropped = false;
    this.tr = { normal: [0, 0, 0], endpos: [0, 0, 0] };
    this.tmpA = [0, 0, 0];
    this.tmpB = [0, 0, 0];
  }

  get mins() { return HULL.mins; }
  get maxs() { return this.s.ducked ? HULL.maxsDuck : HULL.maxsStand; }

  trace(start, end, tr = this.tr, ducked = this.s.ducked) {
    return this.world.traceBox(start, end, HULL.mins, ducked ? HULL.maxsDuck : HULL.maxsStand, tr);
  }

  run() {
    const s = this.s;
    s.events.jumped = false; s.events.landed = false; s.events.landSpeed = 0; s.events.fallDamage = 0; s.events.stepped = 0;
    s.yaw = this.yaw;
    s.pitch = this.pitch;

    if (s.noclip) return this.noclipMove();

    this.checkParameters();

    if (!s.onGround) s.fallVelocity = -s.velocity[2];

    this.duck();
    this.fullWalkMove();
  }

  // ------------------------------------------------------------ parameters / speed
  checkParameters() {
    const s = this.s;
    // crouch spam penalty
    let b = this.buttons;
    if (b & IN.DUCK) b |= IN.RAWDUCK;
    if ((b & IN.RAWDUCK) !== (s.oldButtons & IN.RAWDUCK)) s.duckSpeed = Math.max(0, s.duckSpeed - MOVE.crouchSpamPenalty);
    if (s.duckSpeed < 1.5 && !s.ducked) b &= ~IN.DUCK; // DuckingEnabled()
    this.buttons = b;

    let walk = (b & IN.SPEED) !== 0;
    if ((b & IN.DUCK) || s.ducking || s.ducked) walk = false;
    if (walk) {
      const cur = Math.hypot(s.velocity[0], s.velocity[1], s.velocity[2]);
      if (cur < this.maxspeed * MOVE.walkModifier + 25) {
        this.maxspeed *= MOVE.walkModifier;
        s.isWalking = true;
      }
    } else s.isWalking = false;

    const sq = this.forwardmove * this.forwardmove + this.sidemove * this.sidemove;
    if (sq !== 0 && sq > this.maxspeed * this.maxspeed) {
      const r = this.maxspeed / Math.sqrt(sq);
      this.forwardmove *= r;
      this.sidemove *= r;
    }
  }

  handleDuckingSpeedCrop(frac) {
    const s = this.s;
    if (this.speedCropped) return;
    if ((this.buttons & IN.DUCK) || s.ducking || s.ducked) {
      const mod = MOVE.duckModifier * frac + 1 - frac;
      this.forwardmove *= mod;
      this.sidemove *= mod;
      this.maxspeed *= mod;
      this.speedCropped = true;
    }
  }

  // ------------------------------------------------------------ duck
  canUnduck() {
    const s = this.s;
    const o = s.origin;
    const n = this.tmpA;
    n[0] = o[0]; n[1] = o[1]; n[2] = o[2];
    if (!s.onGround) n[2] += -0.5 * (HULL.maxsStand[2] - HULL.maxsDuck[2]);
    const tr = this.trace(o, n, {}, false);
    return !(tr.startsolid || tr.fraction !== 1);
  }

  setDuckedEyeOffset(amount) {
    // CS:GO eases the eye between stand and duck heights
    const f = amount * amount * (3 - 2 * amount);
    this.s.viewOffset = HULL.viewStand + (HULL.viewDuck - HULL.viewStand) * f;
  }

  finishDuck() {
    const s = this.s;
    if (!s.onGround) s.origin[2] += 0.5 * (HULL.maxsStand[2] - HULL.maxsDuck[2]); // tuck legs: +9u
    s.ducked = true;
    s.ducking = false;
    s.duckAmount = 1;
    s.viewOffset = HULL.viewDuck;
    this.categorizePosition();
  }

  finishUnDuck() {
    const s = this.s;
    if (!s.onGround) s.origin[2] -= 0.5 * (HULL.maxsStand[2] - HULL.maxsDuck[2]);
    s.ducked = false;
    s.ducking = false;
    s.duckAmount = 0;
    s.viewOffset = HULL.viewStand;
    this.categorizePosition();
  }

  duck() {
    const s = this.s;
    const dt = this.dt;
    const held = (this.buttons & IN.DUCK) !== 0;
    s.duckSpeed = approach(MOVE.duckSpeedIdeal, s.duckSpeed, dt * 3);
    if (s.duckSpeed >= MOVE.duckSpeedIdeal) {
      s.lastPosFullCrouchSpeed[0] = s.origin[0]; s.lastPosFullCrouchSpeed[1] = s.origin[1];
    } else if (s.duckAmount <= 0 || s.duckAmount >= 1) {
      const dx = s.lastPosFullCrouchSpeed[0] - s.origin[0], dy = s.lastPosFullCrouchSpeed[1] - s.origin[1];
      if (dx * dx + dy * dy > 64 * 64) s.duckSpeed = approach(MOVE.duckSpeedIdeal, s.duckSpeed, dt * 6);
    }
    if (!held && s.duckAmount > 0) s.ducking = true;
    else if (held && s.duckAmount < 1) s.ducking = true;

    if (held && s.ducking) {
      s.duckAmount = approach(1, s.duckAmount, dt * s.duckSpeed * 0.8);
      if (s.duckAmount >= 1 || !s.onGround) this.finishDuck();
      else this.setDuckedEyeOffset(s.duckAmount);
    }
    if (!held && s.ducking) {
      if (this.canUnduck()) {
        const sp = Math.max(1.5, s.duckSpeed);
        s.duckAmount = approach(0, s.duckAmount, dt * sp);
        if (s.duckAmount <= 0 || !s.onGround) this.finishUnDuck();
        else {
          this.setDuckedEyeOffset(s.duckAmount);
          // CS:GO keeps the ducked hull until the duck amount is <= 0.75
          if (s.duckAmount <= 0.75 && s.ducked) {
            s.ducked = false;
            // standing hull must fit (canUnduck already checked)
          }
        }
      } else {
        s.duckAmount = 1;
        s.ducked = true;
        s.ducking = false;
        this.setDuckedEyeOffset(1);
      }
    }
    this.handleDuckingSpeedCrop(s.duckAmount);
  }

  // ------------------------------------------------------------ main walk move
  fullWalkMove() {
    const s = this.s;
    this.startGravity();

    if (this.buttons & IN.JUMP) this.checkJumpButton();
    else s.oldButtons &= ~IN.JUMP;

    if (s.onGround) {
      s.velocity[2] = 0;
      s.fallVelocity = 0;
      this.friction();
    }
    this.checkVelocity();
    if (s.onGround) this.walkMove();
    else this.airMove();

    this.categorizePosition();
    this.checkVelocity();
    this.finishGravity();
    if (s.onGround) s.velocity[2] = 0;
    this.checkFalling();

    // keep button history (jump flag handled above)
    s.oldButtons = (this.buttons & ~IN.JUMP) | (s.oldButtons & IN.JUMP);
    if (this.buttons & IN.DUCK) s.oldButtons |= IN.DUCK | IN.RAWDUCK;
    else s.oldButtons &= ~(IN.DUCK | IN.RAWDUCK);
  }

  startGravity() {
    this.s.velocity[2] -= MOVE.gravity * 0.5 * this.dt;
    this.checkVelocity();
  }

  finishGravity() {
    this.s.velocity[2] -= MOVE.gravity * this.dt * 0.5;
    this.checkVelocity();
  }

  checkVelocity() {
    const v = this.s.velocity;
    for (let i = 0; i < 3; i++) {
      if (!Number.isFinite(v[i])) v[i] = 0;
      if (v[i] > MOVE.maxvelocity) v[i] = MOVE.maxvelocity;
      else if (v[i] < -MOVE.maxvelocity) v[i] = -MOVE.maxvelocity;
    }
  }

  checkJumpButton() {
    const s = this.s;
    if (!s.onGround) {
      s.oldButtons |= IN.JUMP;
      return false;
    }
    if ((s.oldButtons & IN.JUMP) && !MOVE.autobunnyhopping) return false; // don't pogo stick
    // (no PreventBunnyJumping: bhop speed is not capped)
    s.onGround = false;
    if (s.ducking || s.ducked) s.velocity[2] = MOVE.jumpImpulse;
    else s.velocity[2] += MOVE.jumpImpulse;
    this.finishGravity();
    s.events.jumped = true;
    s.oldButtons |= IN.JUMP;
    return true;
  }

  friction() {
    const s = this.s;
    const v = s.velocity;
    const speed = Math.hypot(v[0], v[1], v[2]);
    if (speed < 0.1) return;
    let drop = 0;
    if (s.onGround) {
      const friction = MOVE.friction * s.surfaceFriction;
      const control = speed < MOVE.stopspeed ? MOVE.stopspeed : speed;
      drop += control * friction * this.dt;
    }
    let newspeed = speed - drop;
    if (newspeed < 0) newspeed = 0;
    if (newspeed !== speed) {
      newspeed /= speed;
      v[0] *= newspeed; v[1] *= newspeed; v[2] *= newspeed;
    }
  }

  wishVectors() {
    // Source: AngleVectors(viewangles) with forward/right flattened. yaw 0 = +X, yaw 90 = +Y.
    const y = this.yaw * DEG2RAD;
    const fx = Math.cos(y), fy = Math.sin(y);
    const rx = Math.sin(y), ry = -Math.cos(y); // right = forward rotated -90
    const wx = fx * this.forwardmove + rx * this.sidemove;
    const wy = fy * this.forwardmove + ry * this.sidemove;
    const len = Math.hypot(wx, wy);
    return { dir: len > 0 ? [wx / len, wy / len, 0] : [0, 0, 0], speed: len, vel: [wx, wy, 0] };
  }

  accelerate(wishdir, wishspeed, accel) {
    // CCSGameMovement::Accelerate with sv_accelerate_use_weapon_speed
    const s = this.s;
    const v = s.velocity;
    let stored = accel;
    let currentspeed = v[0] * wishdir[0] + v[1] * wishdir[1] + v[2] * wishdir[2];
    const addspeed = wishspeed - currentspeed;
    if (addspeed <= 0) return;
    if (currentspeed < 0) currentspeed = 0;

    const isDucking = (this.buttons & IN.DUCK) || s.ducking || s.ducked;
    const isWalking = (this.buttons & IN.SPEED) !== 0 && !isDucking;
    const flMaxSpeed = 250;
    let accelScale = Math.max(flMaxSpeed, wishspeed);
    let goal = accelScale;
    if (MOVE.accelerateUseWeaponSpeed) {
      const r = Math.min(1, this.weaponMaxSpeed / flMaxSpeed);
      goal *= r;
      if (!isDucking && !isWalking) accelScale *= r;
    }
    if (isDucking) { accelScale *= MOVE.duckModifier; goal *= MOVE.duckModifier; }
    if (isWalking) { accelScale *= MOVE.walkModifier; goal *= MOVE.walkModifier; }
    if (isWalking && currentspeed > goal - 5) {
      stored *= Math.min(1, Math.max(0, 1 - Math.max(0, currentspeed - (goal - 5)) / Math.max(0, 5)));
    }
    let accelspeed = stored * this.dt * accelScale * s.surfaceFriction;
    if (accelspeed > addspeed) accelspeed = addspeed;
    v[0] += accelspeed * wishdir[0];
    v[1] += accelspeed * wishdir[1];
    v[2] += accelspeed * wishdir[2];
  }

  airAccelerate(wishdir, wishspeed, accel) {
    const s = this.s;
    const v = s.velocity;
    let wishspd = wishspeed;
    if (wishspd > MOVE.airMaxWishspeed) wishspd = MOVE.airMaxWishspeed;
    const currentspeed = v[0] * wishdir[0] + v[1] * wishdir[1] + v[2] * wishdir[2];
    const addspeed = wishspd - currentspeed;
    if (addspeed <= 0) return;
    let accelspeed = accel * wishspeed * this.dt * s.surfaceFriction;
    if (accelspeed > addspeed) accelspeed = addspeed;
    v[0] += accelspeed * wishdir[0];
    v[1] += accelspeed * wishdir[1];
    v[2] += accelspeed * wishdir[2];
  }

  walkMove() {
    const s = this.s;
    const v = s.velocity;
    const w = this.wishVectors();
    let wishspeed = w.speed;
    if (wishspeed !== 0 && wishspeed > this.maxspeed) wishspeed = this.maxspeed;
    v[2] = 0;
    this.accelerate(w.dir, wishspeed, MOVE.accelerate);
    v[2] = 0;
    const sq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    if (sq > this.maxspeed * this.maxspeed) {
      const r = this.maxspeed / Math.sqrt(sq);
      v[0] *= r; v[1] *= r; v[2] *= r;
    }
    const spd = Math.hypot(v[0], v[1], v[2]);
    if (spd < 1) {
      v[0] = v[1] = v[2] = 0;
      return;
    }
    const o = s.origin;
    const dest = [o[0] + v[0] * this.dt, o[1] + v[1] * this.dt, o[2]];
    const pm = this.trace(o, dest, {});
    if (pm.fraction === 1) {
      o[0] = pm.endpos[0]; o[1] = pm.endpos[1]; o[2] = pm.endpos[2];
      this.stayOnGround();
      return;
    }
    this.stepMove(dest);
    this.stayOnGround();
  }

  airMove() {
    const w = this.wishVectors();
    let wishspeed = w.speed;
    if (wishspeed !== 0 && wishspeed > this.maxspeed) wishspeed = this.maxspeed;
    this.airAccelerate(w.dir, wishspeed, MOVE.airaccelerate);
    this.tryPlayerMove();
  }

  stayOnGround() {
    const s = this.s;
    const o = s.origin;
    const start = [o[0], o[1], o[2] + 2];
    const end = [o[0], o[1], o[2] - MOVE.stepsize];
    let tr = this.trace(o, start, {});
    const st = [...tr.endpos];
    tr = this.trace(st, end, {});
    if (tr.fraction > 0 && tr.fraction < 1 && !tr.startsolid && tr.normal[2] >= MOVE.standableNormal) {
      const delta = Math.abs(o[2] - tr.endpos[2]);
      if (delta > 0.5 * (1 / 32)) {
        o[0] = tr.endpos[0]; o[1] = tr.endpos[1]; o[2] = tr.endpos[2];
      }
    }
  }

  stepMove(dest) {
    const s = this.s;
    const pos = [...s.origin];
    const vel = [...s.velocity];

    // try sliding along the ground first
    this.tryPlayerMove();
    const downPos = [...s.origin];
    const downVel = [...s.velocity];

    // reset, step up, move, step down
    s.origin[0] = pos[0]; s.origin[1] = pos[1]; s.origin[2] = pos[2];
    s.velocity[0] = vel[0]; s.velocity[1] = vel[1]; s.velocity[2] = vel[2];
    let end = [pos[0], pos[1], pos[2] + MOVE.stepsize + DIST_EPSILON];
    let tr = this.trace(s.origin, end, {});
    if (!tr.startsolid && !tr.allsolid) { s.origin[0] = tr.endpos[0]; s.origin[1] = tr.endpos[1]; s.origin[2] = tr.endpos[2]; }
    this.tryPlayerMove();
    end = [s.origin[0], s.origin[1], s.origin[2] - MOVE.stepsize - DIST_EPSILON];
    tr = this.trace(s.origin, end, {});
    if (tr.normal[2] < MOVE.standableNormal && tr.fraction < 1 || (tr.fraction === 1 && tr.normal[2] === 0 && false)) {
      s.origin[0] = downPos[0]; s.origin[1] = downPos[1]; s.origin[2] = downPos[2];
      s.velocity[0] = downVel[0]; s.velocity[1] = downVel[1]; s.velocity[2] = downVel[2];
      return;
    }
    if (tr.fraction === 1) {
      // stepped off into the air: Source checks normal[2] < 0.7 on a trace that hit nothing (normal 0) -> use down move
      s.origin[0] = downPos[0]; s.origin[1] = downPos[1]; s.origin[2] = downPos[2];
      s.velocity[0] = downVel[0]; s.velocity[1] = downVel[1]; s.velocity[2] = downVel[2];
      return;
    }
    if (!tr.startsolid && !tr.allsolid) { s.origin[0] = tr.endpos[0]; s.origin[1] = tr.endpos[1]; s.origin[2] = tr.endpos[2]; }
    const upPos = s.origin;
    const downDist = (downPos[0] - pos[0]) ** 2 + (downPos[1] - pos[1]) ** 2;
    const upDist = (upPos[0] - pos[0]) ** 2 + (upPos[1] - pos[1]) ** 2;
    if (downDist > upDist) {
      s.origin[0] = downPos[0]; s.origin[1] = downPos[1]; s.origin[2] = downPos[2];
      s.velocity[0] = downVel[0]; s.velocity[1] = downVel[1]; s.velocity[2] = downVel[2];
    } else {
      s.velocity[2] = downVel[2];
    }
    const stepDist = s.origin[2] - pos[2];
    if (stepDist > 0) s.events.stepped += stepDist;
  }

  clipVelocity(inv, n, out, overbounce) {
    const backoff = (inv[0] * n[0] + inv[1] * n[1] + inv[2] * n[2]) * overbounce;
    out[0] = inv[0] - n[0] * backoff;
    out[1] = inv[1] - n[1] * backoff;
    out[2] = inv[2] - n[2] * backoff;
    let adjust = out[0] * n[0] + out[1] * n[1] + out[2] * n[2];
    if (adjust < 0) {
      adjust = Math.min(adjust, -DIST_EPSILON);
      out[0] -= n[0] * adjust; out[1] -= n[1] * adjust; out[2] -= n[2] * adjust;
    }
  }

  tryPlayerMove() {
    const s = this.s;
    const v = s.velocity;
    const o = s.origin;
    const planes = [];
    const original = [...v];
    const primal = [...v];
    const newVel = [0, 0, 0];
    let timeLeft = this.dt;
    let allFraction = 0;
    let blocked = 0;
    for (let bump = 0; bump < 4; bump++) {
      if (v[0] === 0 && v[1] === 0 && v[2] === 0) break;
      const end = [o[0] + v[0] * timeLeft, o[1] + v[1] * timeLeft, o[2] + v[2] * timeLeft];
      const pm = this.trace(o, end, {});
      allFraction += pm.fraction;
      if (pm.allsolid) {
        v[0] = v[1] = v[2] = 0;
        return 4;
      }
      if (pm.fraction > 0) {
        if (pm.fraction === 1) {
          const stuck = this.trace(pm.endpos, pm.endpos, {});
          if (stuck.startsolid || stuck.fraction !== 1) {
            v[0] = v[1] = v[2] = 0;
            break;
          }
        }
        o[0] = pm.endpos[0]; o[1] = pm.endpos[1]; o[2] = pm.endpos[2];
        original[0] = v[0]; original[1] = v[1]; original[2] = v[2];
        planes.length = 0;
      }
      if (pm.fraction === 1) break;
      const n = [...pm.normal];
      if (n[2] > 0.7) blocked |= 1;
      if (Math.abs(n[2]) < 0.0001) { n[2] = 0; blocked |= 2; }
      timeLeft -= timeLeft * pm.fraction;
      if (planes.length >= MAX_CLIP_PLANES) {
        v[0] = v[1] = v[2] = 0;
        break;
      }
      planes.push(n);
      if (planes.length === 1 && !s.onGround) {
        for (const p of planes) {
          this.clipVelocity(original, p, newVel, 1); // sv_bounce 0
          original[0] = newVel[0]; original[1] = newVel[1]; original[2] = newVel[2];
        }
        v[0] = newVel[0]; v[1] = newVel[1]; v[2] = newVel[2];
      } else {
        let i;
        for (i = 0; i < planes.length; i++) {
          this.clipVelocity(original, planes[i], v, 1);
          let j;
          for (j = 0; j < planes.length; j++) {
            if (j !== i && v[0] * planes[j][0] + v[1] * planes[j][1] + v[2] * planes[j][2] < 0) break;
          }
          if (j === planes.length) break;
        }
        if (i === planes.length) {
          if (planes.length !== 2) {
            v[0] = v[1] = v[2] = 0;
            break;
          }
          const a = planes[0], b = planes[1];
          let dir = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
          const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
          dir = [dir[0] / l, dir[1] / l, dir[2] / l];
          const d = dir[0] * v[0] + dir[1] * v[1] + dir[2] * v[2];
          v[0] = dir[0] * d; v[1] = dir[1] * d; v[2] = dir[2] * d;
        }
        const d = v[0] * primal[0] + v[1] * primal[1] + v[2] * primal[2];
        if (d <= 0) {
          v[0] = v[1] = v[2] = 0;
          break;
        }
      }
    }
    if (allFraction === 0) { v[0] = v[1] = v[2] = 0; }
    return blocked;
  }

  categorizePosition() {
    const s = this.s;
    s.surfaceFriction = 1;
    const o = s.origin;
    const point = [o[0], o[1], o[2] - 2];
    const zvel = s.velocity[2];
    const movingUpRapidly = zvel > MOVE.nonJumpVelocity;
    let moveToEnd = false;
    if (s.onGround) {
      moveToEnd = true;
      point[2] -= MOVE.stepsize;
    }
    if (movingUpRapidly) {
      this.setGround(null);
      return;
    }
    const pm = this.trace(o, point, {});
    if (pm.fraction === 1 || pm.normal[2] < MOVE.standableNormal) {
      this.setGround(null);
      if (zvel > 0) s.surfaceFriction = 0.25;
      return;
    }
    if (moveToEnd && !pm.startsolid && pm.fraction > 0 && pm.fraction < 1) {
      const delta = Math.abs(o[2] - pm.endpos[2]);
      if (delta > 0.5 * (1 / 32)) { o[0] = pm.endpos[0]; o[1] = pm.endpos[1]; o[2] = pm.endpos[2]; }
    }
    this.setGround(pm);
  }

  setGround(pm) {
    const s = this.s;
    const was = s.onGround;
    if (pm) {
      s.onGround = true;
      s.groundNormal[0] = pm.normal[0]; s.groundNormal[1] = pm.normal[1]; s.groundNormal[2] = pm.normal[2];
      if (!was) {
        s.events.landed = true;
        s.events.landSpeed = s.fallVelocity;
      }
      s.velocity[2] = 0;
    } else {
      s.onGround = false;
    }
  }

  checkFalling() {
    const s = this.s;
    if (!s.onGround || s.fallVelocity <= 0) return;
    if (s.fallVelocity > MOVE.maxSafeFallSpeed) {
      const dmg = (s.fallVelocity - MOVE.maxSafeFallSpeed) * (100 / (MOVE.fatalFallSpeed - MOVE.maxSafeFallSpeed));
      s.events.fallDamage = Math.max(0, Math.round(dmg));
    }
    s.fallVelocity = 0;
  }

  noclipMove() {
    const s = this.s;
    const y = this.yaw * DEG2RAD, p = this.pitch * DEG2RAD;
    const fwd = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), -Math.sin(p)];
    const right = [Math.sin(y), -Math.cos(y), 0];
    const speed = (this.buttons & IN.SPEED) ? 400 : 1000;
    const fm = Math.sign(this.forwardmove), sm = Math.sign(this.sidemove);
    let up = 0;
    if (this.buttons & IN.JUMP) up += 1;
    if (this.buttons & IN.DUCK) up -= 1;
    const wish = [fwd[0] * fm + right[0] * sm, fwd[1] * fm + right[1] * sm, fwd[2] * fm + up];
    const l = Math.hypot(...wish);
    for (let i = 0; i < 3; i++) {
      s.velocity[i] = l > 0 ? (wish[i] / l) * speed : 0;
      s.origin[i] += s.velocity[i] * this.dt;
    }
    s.onGround = false;
    s.ducked = false;
    s.viewOffset = HULL.viewStand;
  }
}

/** Find a valid standing position at/near a spawn by dropping to the floor. */
export function dropToFloor(world, origin) {
  const start = [origin[0], origin[1], origin[2] + 32];
  const end = [origin[0], origin[1], origin[2] - 512];
  const tr = world.traceBox(start, end, HULL.mins, HULL.maxsStand, {});
  return tr.startsolid ? [...origin] : [...tr.endpos];
}
