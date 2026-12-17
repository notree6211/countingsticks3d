// Dropped weapons: same box model as the viewmodel / player weapon. Simple gravity + ground trace.
import * as THREE from "three";
import { createWeaponModel } from "../render/models.js";

const G = 800;

export class DroppedItems {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.items = new Map();
    this.tr = { normal: [0, 0, 0], endpos: [0, 0, 0] };
  }

  add(item) {
    if (this.items.has(item.id)) return;
    const model = createWeaponModel(item.w);
    const g = new THREE.Group();
    g.add(model);
    // lie on its side
    model.rotation.set(Math.PI / 2, 0, 0);
    model.position.set(-6, 0, 1);
    g.position.set(...item.p);
    g.rotation.z = ((item.yaw || 0) * Math.PI) / 180;
    this.scene.add(g);
    // settle quickly if the item is old
    const age = (Date.now() - (item.t || Date.now())) / 1000;
    const rec = { ...item, p: [...item.p], v: [...(item.v || [0, 0, 0])], group: g, resting: false };
    this.items.set(item.id, rec);
    if (age > 2) this.settle(rec);
  }

  remove(id) {
    const it = this.items.get(id);
    if (!it) return;
    this.scene.remove(it.group);
    this.items.delete(id);
  }

  clear() {
    for (const id of [...this.items.keys()]) this.remove(id);
  }

  settle(it) {
    const tr = this.world.traceBox(it.p, [it.p[0], it.p[1], it.p[2] - 2048], [-4, -4, 0], [4, 4, 4], this.tr);
    it.p = [...tr.endpos];
    it.v = [0, 0, 0];
    it.resting = true;
    it.group.position.set(...it.p);
  }

  update(dt) {
    for (const it of this.items.values()) {
      if (it.resting) continue;
      it.v[2] -= G * dt;
      const end = [it.p[0] + it.v[0] * dt, it.p[1] + it.v[1] * dt, it.p[2] + it.v[2] * dt];
      const tr = this.world.traceBox(it.p, end, [-4, -4, 0], [4, 4, 4], this.tr);
      it.p = [...tr.endpos];
      if (tr.fraction < 1) {
        if (tr.normal[2] > 0.7) {
          it.v[0] *= 0.4; it.v[1] *= 0.4; it.v[2] = 0;
          if (Math.hypot(it.v[0], it.v[1]) < 20) it.resting = true;
        } else {
          const d = it.v[0] * tr.normal[0] + it.v[1] * tr.normal[1] + it.v[2] * tr.normal[2];
          for (let k = 0; k < 3; k++) it.v[k] = (it.v[k] - 1.5 * d * tr.normal[k]) * 0.5;
        }
      }
      it.group.position.set(...it.p);
    }
  }

  nearest(pos, radius) {
    let best = null, bd = radius;
    for (const it of this.items.values()) {
      const d = Math.hypot(it.p[0] - pos[0], it.p[1] - pos[1], (it.p[2] - pos[2]) * 0.5);
      if (d < bd) { bd = d; best = it; }
    }
    return best;
  }
}
