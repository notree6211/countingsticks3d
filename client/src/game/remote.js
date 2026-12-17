// Remote players: snapshot buffer + interpolation, animated PlayerModel with hitboxes.
import { PlayerModel } from "../render/models.js";
import { NET } from "/shared/constants.js";

const lerp = (a, b, t) => a + (b - a) * t;
const lerpAngle = (a, b, t) => {
  let d = ((b - a + 540) % 360) - 180;
  return a + d * t;
};

export class RemotePlayer {
  constructor(id, team, scene) {
    this.id = id;
    this.team = team;
    this.scene = scene;
    this.model = new PlayerModel(team, id);
    this.model.root.visible = false;
    scene.add(this.model.root);
    this.buffer = []; // [{t, p:[3], v:[3], yaw, pitch, duck, flags, w}]
    this.alive = false;
    this.current = null;
  }

  setTeam(team) {
    if (team === this.team) return;
    this.team = team;
    this.scene.remove(this.model.root);
    this.model = new PlayerModel(team, this.id);
    this.scene.add(this.model.root);
  }

  push(t, row) {
    // row: [id, x,y,z, vx,vy,vz, yaw, pitch, duck, flags, weapon, seq]
    const s = { t, p: [row[1], row[2], row[3]], v: [row[4], row[5], row[6]], yaw: row[7], pitch: row[8], duck: row[9], flags: row[10], w: row[11] };
    const last = this.buffer[this.buffer.length - 1];
    if (last && t <= last.t) return;
    this.buffer.push(s);
    if (this.buffer.length > 64) this.buffer.shift();
  }

  teleport(pos, yaw) {
    this.buffer.length = 0;
    this.current = { p: [...pos], v: [0, 0, 0], yaw, pitch: 0, duck: 0, flags: 1, w: this.model.weaponId };
  }

  /** renderTime in server ms */
  update(renderTime, dt) {
    const b = this.buffer;
    let s = null;
    if (b.length) {
      let i = b.length - 1;
      while (i > 0 && b[i - 1].t > renderTime) i--;
      const a = b[Math.max(0, i - 1)], c = b[i];
      if (renderTime >= c.t) {
        // extrapolate a little (max 100ms) using velocity
        const ex = Math.min(0.1, (renderTime - c.t) / 1000);
        s = { ...c, p: [c.p[0] + c.v[0] * ex, c.p[1] + c.v[1] * ex, c.p[2] + (c.flags & 1 ? 0 : c.v[2] * ex)] };
      } else if (renderTime <= a.t || a === c) s = a;
      else {
        const t = (renderTime - a.t) / (c.t - a.t);
        s = {
          p: [lerp(a.p[0], c.p[0], t), lerp(a.p[1], c.p[1], t), lerp(a.p[2], c.p[2], t)],
          v: [lerp(a.v[0], c.v[0], t), lerp(a.v[1], c.v[1], t), lerp(a.v[2], c.v[2], t)],
          yaw: lerpAngle(a.yaw, c.yaw, t),
          pitch: lerp(a.pitch, c.pitch, t),
          duck: lerp(a.duck, c.duck, t),
          flags: c.flags,
          w: c.w,
        };
      }
      // drop old samples
      while (b.length > 2 && b[1].t < renderTime - 1000) b.shift();
    } else s = this.current;
    if (!s) return;
    this.current = s;
    const m = this.model;
    m.root.visible = this.alive;
    m.root.position.set(s.p[0], s.p[1], s.p[2]);
    if (s.w) m.setWeapon(s.w);
    m.pose({ yaw: s.yaw, pitch: s.pitch, duck: s.duck, speed: Math.hypot(s.v[0], s.v[1]), onGround: !!(s.flags & 1), dt });
  }

  dispose() {
    this.scene.remove(this.model.root);
  }
}

/** Estimates server clock from snapshot timestamps (min one-way jitter filter). */
export class ServerClock {
  constructor() {
    this.offset = null;
    this.samples = [];
  }
  observe(serverT) {
    const off = serverT - Date.now();
    this.samples.push(off);
    if (this.samples.length > 60) this.samples.shift();
    // the largest offset = least-delayed packet; smooth toward it
    const best = Math.max(...this.samples);
    this.offset = this.offset === null ? best : this.offset + (best - this.offset) * 0.1;
  }
  renderTime() {
    return Date.now() + (this.offset ?? 0) - (NET.interpDelayMs ?? 100);
  }
}
