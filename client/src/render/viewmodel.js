// First-person viewmodel rendered in its own scene/camera on top of the world (CS-style viewmodel_fov).
import * as THREE from "three";
import { createWeaponModel } from "./models.js";
import { WEAPONS } from "/shared/weapons.js";
import { RENDER } from "/shared/constants.js";

const vFov = (hDeg4x3) => (2 * Math.atan(Math.tan((hDeg4x3 * Math.PI) / 360) * 0.75) * 180) / Math.PI;

export class ViewModel {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(vFov(RENDER.viewmodelFovDeg4x3 || 60), 1, 0.5, 400);
    this.camera.up.set(0, 1, 0);
    this.camera.position.set(0, 0, 0);
    this.camera.rotation.set(0, 0, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x665544, 1.1));
    const key = new THREE.DirectionalLight(0xfff1dc, 1.2);
    key.position.set(0.5, 1, 0.6);
    this.scene.add(key);
    // basis: weapon +X -> camera -Z (forward), weapon +Z -> camera +Y (up), weapon +Y -> camera -X (left)
    this.basis = new THREE.Group();
    this.basis.matrixAutoUpdate = false;
    this.basis.matrix.makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0));
    this.scene.add(this.basis);
    this.holder = new THREE.Group(); // animated offset (in weapon space)
    this.basis.add(this.holder);
    this.weaponId = null;
    this.model = null;
    this.flash = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshBasicMaterial({ color: 0xffd27a }));
    this.flash.visible = false;
    this.kick = 0;
    this.knifeSwing = 0;
    this.knifeSwingDir = 1;
    this.bobT = 0;
    this.lastYaw = null;
    this.lastPitch = null;
    this.sway = [0, 0];
    this.custom = { x: 0, y: 0, z: 0, fov: RENDER.viewmodelFovDeg4x3 || 60 };
    this.visible = true;
  }

  setFov(h4x3) {
    this.custom.fov = h4x3;
    this.camera.fov = vFov(h4x3);
    this.camera.updateProjectionMatrix();
  }

  setAspect(a) {
    this.camera.aspect = a;
    this.camera.updateProjectionMatrix();
  }

  setWeapon(id) {
    if (id === this.weaponId) return;
    this.weaponId = id;
    if (this.model) this.holder.remove(this.model);
    this.model = id ? createWeaponModel(id, { castShadow: false }) : null;
    if (this.model) {
      this.holder.add(this.model);
      this.model.userData.muzzle.add(this.flash);
    }
    this.deployT = 0;
  }

  fire(kind, secondary) {
    if (kind === "knife") {
      this.knifeSwing = 1;
      this.knifeSwingDir = secondary ? 0 : -this.knifeSwingDir || 1;
      return;
    }
    this.kick = 1;
    this.flash.visible = true;
    this.flashT = 0.04;
  }

  /** st: { dt, speed2d, onGround, yaw, pitch, deployFrac 0..1, reloadFrac 0..1|null } */
  update(st) {
    if (!this.model) return;
    const dt = st.dt;
    const def = WEAPONS[this.weaponId]?.model?.viewmodel || {};
    const off = def.offset || [13, -6, -7];
    // bob (CS:GO cl_bob style: small vertical/side bob scaled by speed)
    const sp = Math.min(1, st.speed2d / 250) * (st.onGround ? 1 : 0);
    this.bobT += dt * (6 + 6 * sp) * (sp > 0.05 ? 1 : 0);
    const bobZ = Math.sin(this.bobT * 2) * 0.45 * sp;
    const bobY = Math.sin(this.bobT) * 0.6 * sp;
    // sway from view rotation
    if (this.lastYaw !== null) {
      let dy = st.yaw - this.lastYaw;
      if (dy > 180) dy -= 360;
      if (dy < -180) dy += 360;
      const dp = st.pitch - this.lastPitch;
      this.sway[0] += (Math.max(-4, Math.min(4, dy * 0.15)) - this.sway[0]) * Math.min(1, dt * 12);
      this.sway[1] += (Math.max(-4, Math.min(4, dp * 0.15)) - this.sway[1]) * Math.min(1, dt * 12);
    }
    this.lastYaw = st.yaw;
    this.lastPitch = st.pitch;
    // kick recovers
    this.kick = Math.max(0, this.kick - dt * 14);
    if (this.flash.visible) {
      this.flashT -= dt;
      if (this.flashT <= 0) this.flash.visible = false;
    }
    // deploy: raise from below
    const dep = st.deployFrac ?? 1;
    const depDrop = (1 - easeOut(dep)) * 10;
    // reload: dip and tilt
    const rel = st.reloadFrac;
    const relDip = rel != null ? Math.sin(Math.min(1, rel) * Math.PI) * 6 : 0;
    const relRoll = rel != null ? Math.sin(Math.min(1, rel) * Math.PI) * 0.6 : 0;
    // knife swing
    this.knifeSwing = Math.max(0, this.knifeSwing - dt * 3.2);
    const ks = Math.sin(this.knifeSwing * Math.PI);

    this.holder.position.set(
      off[0] + this.custom.x - this.kick * 1.6 + ks * 6,
      off[1] - this.custom.y + bobY + this.sway[0] + (this.knifeSwingDir ? ks * 4 * this.knifeSwingDir : 0),
      off[2] + this.custom.z + bobZ - depDrop - relDip + this.sway[1] * 0.6 - (this.knifeSwingDir ? 0 : ks * 3)
    );
    const sc = def.scale ?? 1;
    this.holder.scale.setScalar(sc);
    const yawIn = ((def.yaw ?? 0) * Math.PI) / 180; // CS viewmodels point slightly toward the crosshair
    this.holder.rotation.set(relRoll + ks * 0.4, -this.kick * 0.08 - ks * 0.6 * (this.knifeSwingDir ? 0.3 : 1), yawIn + ks * 0.5 * this.knifeSwingDir, "ZYX");
  }

  render(renderer) {
    if (!this.visible || !this.model) return;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }
}

const easeOut = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
