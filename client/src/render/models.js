// Box models. Weapons are data-driven from weaponconfig.json ("model.parts"), so the same model is used
// for the viewmodel, the dropped item and the weapon in a player's hands. Swap parts for real meshes later.
import * as THREE from "three";
import { WEAPONS } from "/shared/weapons.js";
import { RENDER } from "/shared/constants.js";

const DEG = Math.PI / 180;
const matCache = new Map();
function grayMat(shade = 0.5, opts = {}) {
  const key = `${shade.toFixed(3)}|${opts.noShadow ? 1 : 0}`;
  if (!matCache.has(key)) {
    const base = new THREE.Color(RENDER.colors?.weapon || "#808080");
    const c = base.clone().multiplyScalar(0.55 + shade * 0.9);
    matCache.set(key, new THREE.MeshLambertMaterial({ color: c }));
  }
  return matCache.get(key);
}

const boxGeo = new THREE.BoxGeometry(1, 1, 1);

/** Build a weapon model group (weapon space: +X forward, +Z up, origin at grip). */
export function createWeaponModel(id, { castShadow = true } = {}) {
  const def = WEAPONS[id];
  const g = new THREE.Group();
  g.name = `weapon_${id}`;
  const parts = def?.model?.parts || [{ size: [20, 2, 3], pos: [8, 0, 0], shade: 0.5 }];
  for (const p of parts) {
    const m = new THREE.Mesh(boxGeo, grayMat(p.shade ?? 0.5));
    m.scale.set(p.size[0], p.size[1], p.size[2]);
    m.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (p.rot) m.rotation.set(p.rot[0] * DEG, p.rot[1] * DEG, p.rot[2] * DEG, "ZYX");
    m.castShadow = castShadow;
    m.receiveShadow = castShadow;
    m.name = p.name || "part";
    g.add(m);
  }
  const mz = def?.model?.muzzle || [20, 0, 0];
  const muzzle = new THREE.Object3D();
  muzzle.position.set(mz[0], mz[1], mz[2]);
  muzzle.name = "muzzle";
  g.add(muzzle);
  g.userData.muzzle = muzzle;
  return g;
}

// ------------------------------------------------------------------------------------------ player
// Proportions for a 72u Source hull (32x32). Model faces +X, Z up, origin at feet.
const HITGROUP_COLOR_SHADE = { head: 1.08, chest: 1, stomach: 0.92, arm: 0.95, leg: 0.8 };

function part(parent, name, size, pos, color, hitgroup, owner) {
  const shade = HITGROUP_COLOR_SHADE[hitgroup] ?? 1;
  const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(shade) });
  const m = new THREE.Mesh(boxGeo, mat);
  m.scale.set(size[0], size[1], size[2]);
  m.position.set(pos[0], pos[1], pos[2]);
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = name;
  m.userData.hitgroup = hitgroup;
  m.userData.owner = owner;
  parent.add(m);
  owner.hitboxes.push(m);
  return m;
}

function joint(parent, name, pos) {
  const j = new THREE.Group();
  j.name = name;
  j.position.set(pos[0], pos[1], pos[2]);
  parent.add(j);
  return j;
}

export class PlayerModel {
  constructor(team, playerId) {
    this.playerId = playerId;
    this.hitboxes = [];
    this.root = new THREE.Group();
    this.root.name = `player_${playerId}`;
    this.team = team;
    const body = team === "CT" ? RENDER.colors?.ct || "#5b7fa8" : RENDER.colors?.tr || "#b8955f";
    const skin = "#c9a27e";
    const dark = new THREE.Color(body).multiplyScalar(0.7).getStyle();

    this.pelvis = joint(this.root, "pelvis", [0, 0, 36]);
    part(this.pelvis, "pelvis_box", [9, 15, 6], [0, 0, 1], dark, "stomach", this);
    this.spine = joint(this.pelvis, "spine", [0, 0, 4]);
    part(this.spine, "stomach", [9, 15, 9], [0, 0, 4.5], body, "stomach", this);
    this.chest = joint(this.spine, "chest", [0, 0, 9]);
    part(this.chest, "chest", [11, 18, 13], [0, 0, 6.5], body, "chest", this);
    this.neck = joint(this.chest, "neck", [0, 0, 13]);
    part(this.neck, "head", [9, 8.5, 10], [0.6, 0, 5.5], skin, "head", this);
    this.headTop = 0;

    // arms: shoulder joints, forward-pointing for weapon hold
    this.shoulderR = joint(this.chest, "shoulderR", [0, -10.5, 11]);
    part(this.shoulderR, "upperarm_r", [4, 4, 11], [0, 0, -5.5], body, "arm", this);
    this.elbowR = joint(this.shoulderR, "elbowR", [0, 0, -11]);
    part(this.elbowR, "forearm_r", [3.5, 3.5, 10], [0, 0, -5], skin, "arm", this);
    this.shoulderL = joint(this.chest, "shoulderL", [0, 10.5, 11]);
    part(this.shoulderL, "upperarm_l", [4, 4, 11], [0, 0, -5.5], body, "arm", this);
    this.elbowL = joint(this.shoulderL, "elbowL", [0, 0, -11]);
    part(this.elbowL, "forearm_l", [3.5, 3.5, 10], [0, 0, -5], skin, "arm", this);

    // legs
    this.hipR = joint(this.pelvis, "hipR", [0, -4.5, -1]);
    part(this.hipR, "thigh_r", [6.5, 6.5, 17], [0, 0, -8.5], dark, "leg", this);
    this.kneeR = joint(this.hipR, "kneeR", [0, 0, -17]);
    part(this.kneeR, "shin_r", [5.5, 5.5, 16], [0, 0, -8], dark, "leg", this);
    part(this.kneeR, "foot_r", [9, 5, 2.5], [2, 0, -17], "#3a3a3a", "leg", this);
    this.hipL = joint(this.pelvis, "hipL", [0, 4.5, -1]);
    part(this.hipL, "thigh_l", [6.5, 6.5, 17], [0, 0, -8.5], dark, "leg", this);
    this.kneeL = joint(this.hipL, "kneeL", [0, 0, -17]);
    part(this.kneeL, "shin_l", [5.5, 5.5, 16], [0, 0, -8], dark, "leg", this);
    part(this.kneeL, "foot_l", [9, 5, 2.5], [2, 0, -17], "#3a3a3a", "leg", this);

    // weapon socket (in chest space)
    this.weaponSocket = joint(this.chest, "weaponSocket", [0, 0, 0]);
    this.weaponId = null;
    this.weaponModel = null;
    this.phase = 0;
    this.setWeapon("knife");
  }

  setWeapon(id) {
    if (this.weaponId === id) return;
    this.weaponId = id;
    if (this.weaponModel) this.weaponSocket.remove(this.weaponModel);
    this.weaponModel = id ? createWeaponModel(id) : null;
    if (this.weaponModel) {
      const hold = WEAPONS[id]?.model?.world?.hold || [13, -4, 13];
      // hold offset is relative to the feet in the reference pose; convert to chest space
      this.weaponModel.position.set(hold[0], hold[1], hold[2] - 13);
      this.weaponSocket.add(this.weaponModel);
    }
  }

  /**
   * Pose from network state.
   * @param {object} st { yaw (deg), pitch (deg, + = down), duck 0..1, speed u/s, onGround, dt }
   */
  pose(st) {
    const yaw = (st.yaw || 0) * Math.PI / 180;
    const pitch = Math.max(-89, Math.min(89, st.pitch || 0)) * Math.PI / 180;
    const d = Math.max(0, Math.min(1, st.duck || 0));
    this.root.rotation.set(0, 0, yaw);

    const speed = st.speed || 0;
    const moving = Math.min(1, speed / 250);
    this.phase += (speed * (st.dt || 0)) / 52 * Math.PI;
    const swing = Math.sin(this.phase) * 0.55 * moving * (st.onGround ? 1 : 0.2);

    // crouch: pelvis drops 18u, thighs forward, knees bent
    this.pelvis.position.z = 36 - 18 * d;
    const crouchThigh = -1.25 * d, crouchKnee = 2.1 * d;
    const air = st.onGround ? 0 : 1;
    const airThigh = -0.45 * air, airKnee = 0.8 * air;
    this.hipR.rotation.y = crouchThigh + airThigh + swing;
    this.hipL.rotation.y = crouchThigh + airThigh - swing;
    this.kneeR.rotation.y = crouchKnee + airKnee + Math.max(0, -Math.sin(this.phase)) * 0.7 * moving;
    this.kneeL.rotation.y = crouchKnee + airKnee + Math.max(0, Math.sin(this.phase)) * 0.7 * moving;
    // keep feet on the ground when crouched by leaning the torso a bit
    this.spine.rotation.y = 0.35 * d;

    // aim: torso + head follow pitch (Source + pitch = down => rotate about +Y positive tilts forward-down)
    this.chest.rotation.y = pitch * 0.45 - 0.35 * d;
    this.neck.rotation.y = pitch * 0.5;
    // arms forward holding the weapon
    const armBase = -Math.PI / 2 + 0.25;
    this.shoulderR.rotation.set(0.15, armBase, 0);
    this.elbowR.rotation.set(0, -0.35, 0);
    this.shoulderL.rotation.set(-0.45, armBase + 0.1, 0);
    this.elbowL.rotation.set(0, -0.55, 0);
  }
}
