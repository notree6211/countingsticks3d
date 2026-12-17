// Game orchestrator: renderer, fixed 64-tick local simulation (Source movement), weapons, remote
// players, dropped items, network sync and console commands.
import * as THREE from "three";
import { loadArena, createLighting } from "../render/arena.js";
import { ViewModel } from "../render/viewmodel.js";
import { Input, moveFromButtons } from "./input.js";
import { WeaponState, viewPunchOffset } from "./weapons.js";
import { RemotePlayer, ServerClock } from "./remote.js";
import { DroppedItems } from "./items.js";
import { Hud } from "../ui/hud.js";
import { createPlayerState, playerMove, dropToFloor } from "/shared/movement.js";
import { TICK_DT, IN, MOVE, PLAYER, GAME, NET, RENDER, applyGameConfig, getMaxHealth } from "/shared/constants.js";
import { WEAPONS, SLOT_OF, applyWeaponConfig } from "/shared/weapons.js";
import { MAPS, DEFAULT_MAP } from "/shared/maps.js";
import { decodeCrosshair, encodeCrosshair, CVAR_MAP } from "../ui/crosshair.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const DEG = Math.PI / 180;
const vFov = (h4x3) => (2 * Math.atan(Math.tan((h4x3 * DEG) / 2) * 0.75)) / DEG;

const CVAR_DEFAULTS = {
  sensitivity: 1.25,
  m_yaw: 0.022,
  m_pitch: 0.022,
  fov_cs: 90,
  viewmodel_fov: 60,
  viewmodel_offset_x: 0,
  viewmodel_offset_y: 0,
  viewmodel_offset_z: 0,
  r_shadows: 1,
  volume: 0.4,
};

export class Game {
  constructor({ container, socket, playerId, getName, onLocalTeam, log }) {
    this.socket = socket;
    this.playerId = playerId;
    this.getName = getName;
    this.log = log || (() => {});
    this.onLocalTeam = onLocalTeam || (() => {});
    this.map = MAPS[DEFAULT_MAP];
    this.cvars = { ...CVAR_DEFAULTS, ...loadJson("cs3d_cvars") };

    // renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !!this.cvars.r_shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    this.canvas = this.renderer.domElement;
    this.canvas.id = "game-canvas";
    container.appendChild(this.canvas);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(RENDER.colors?.sky || "#87a8c4");
    this.camera = new THREE.PerspectiveCamera(vFov(this.cvars.fov_cs), 1, 2, 12000);
    this.camera.up.set(0, 0, 1);
    this.lighting = createLighting(this.scene);
    this.viewmodel = new ViewModel();
    this.viewmodel.setFov(this.cvars.viewmodel_fov);
    this.applyViewmodelOffsets();
    this.hud = new Hud();
    this.input = new Input(this.canvas, { onCommand: (c) => this.onBindCommand(c) });
    this.raycaster = new THREE.Raycaster();
    this.clock = new ServerClock();

    // state
    this.ready = false;
    this.team = "SPEC";
    this.alive = false;
    this.hp = 0;
    this.deadUntil = 0;
    this.local = createPlayerState(this.map.spectator.pos, this.map.spectator.yaw);
    this.local.noclip = true;
    this.prevOrigin = [...this.local.origin];
    this.prevViewOffset = this.local.viewOffset;
    this.viewYaw = this.map.spectator.yaw;
    this.viewPitch = this.map.spectator.pitch || 0;
    this.weapons = new WeaponState();
    this.remotes = new Map();
    this.roster = new Map();
    this.accum = 0;
    this.simTime = 0;
    this.tickCount = 0;
    this.shotSeq = 0;
    this.velocityModifier = 1;
    this.effects = [];
    this.lastFrame = performance.now();
    this.fps = 0;
    this.noclipAllowed = false;
    this.audio = null;

    window.addEventListener("resize", () => this.resize());
    this.resize();
  }

  async load() {
    const arena = await loadArena(this.map.compiled);
    this.world = arena.world;
    this.scene.add(arena.group);
    this.items = new DroppedItems(this.scene, this.world);
    this.ready = true;
    this.loop();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewmodel.setAspect(w / h);
  }

  saveCvars() {
    try { localStorage.setItem("cs3d_cvars", JSON.stringify(this.cvars)); } catch {}
  }

  applyViewmodelOffsets() {
    Object.assign(this.viewmodel.custom, { x: +this.cvars.viewmodel_offset_x, y: +this.cvars.viewmodel_offset_y, z: +this.cvars.viewmodel_offset_z });
  }

  // ------------------------------------------------------------------ main loop
  loop = () => {
    requestAnimationFrame(this.loop);
    if (!this.ready) return;
    const now = performance.now();
    let frameDt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    if (frameDt > 0.25) frameDt = 0.25;
    this.fps += (1 / Math.max(frameDt, 1e-4) - this.fps) * 0.05;

    // mouse look at frame rate (like Source: angles update per frame, sent with the next cmd)
    const [dx, dy] = this.input.consumeMouse();
    const sens = +this.cvars.sensitivity;
    this.viewYaw -= dx * sens * +this.cvars.m_yaw;
    this.viewPitch = Math.max(-89, Math.min(89, this.viewPitch + dy * sens * +this.cvars.m_pitch));
    this.viewYaw = ((this.viewYaw % 360) + 360) % 360;

    this.accum += frameDt;
    let ticks = 0;
    while (this.accum >= TICK_DT && ticks < 8) {
      this.tick();
      this.accum -= TICK_DT;
      ticks++;
    }
    if (ticks === 8) this.accum = 0;
    this.render(frameDt, this.accum / TICK_DT);
  };

  tick() {
    const s = this.local;
    this.prevOrigin = [...s.origin];
    this.prevViewOffset = s.viewOffset;
    this.simTime += TICK_DT;
    this.tickCount++;
    const playing = this.alive && this.team !== "SPEC";
    const flying = this.team === "SPEC" || (this.local.noclip && playing);
    let buttons = this.input.enabled ? this.input.sampleButtons() : 0;
    if (!playing && !flying) buttons = 0;
    const mv = moveFromButtons(buttons, MOVE.forwardSpeed);

    // tagging recovery
    this.velocityModifier = Math.min(1, this.velocityModifier + TICK_DT * (PLAYER.tagging?.recoveryPerSecond ?? 0.8));
    const weaponSpeed = this.weapons.maxSpeed;
    const maxspeed = weaponSpeed * (s.onGround ? this.velocityModifier : 1);

    if (playing || flying) {
      playerMove(s, { ...mv, buttons, yaw: this.viewYaw, pitch: this.viewPitch }, this.world, { maxspeed });
    }

    if (playing) {
      if (this.stats) this.stats.data.playtimeSec += TICK_DT;
      if (s.events.landed) this.weapons.onLand(s.events.landSpeed);
      if (s.events.fallDamage > 0 && !s.noclip) this.socket.send({ type: "falldmg", dmg: s.events.fallDamage });
      const speed2d = Math.hypot(s.velocity[0], s.velocity[1]);
      const evs = this.weapons.tick(this.simTime, TICK_DT, buttons, s, speed2d);
      for (const ev of evs) this.fire(ev);
      if ((buttons & IN.USE) && !(this.lastButtons & IN.USE)) this.tryPickup(true);
      else if (this.tickCount % 8 === 0) this.tryPickup(false);
      // send state
      const every = Math.max(1, Math.round(64 / (NET.clientSendRate || 32)));
      if (this.tickCount % every === 0) {
        this.socket.send({
          type: "state",
          p: s.origin.map((v) => Math.round(v * 100) / 100),
          v: s.velocity.map((v) => Math.round(v * 10) / 10),
          y: Math.round(this.viewYaw * 10) / 10,
          pi: Math.round(this.viewPitch * 10) / 10,
          d: Math.round(s.duckAmount * 100) / 100,
          f: (s.onGround ? 1 : 0) | (s.isWalking ? 2 : 0),
          w: this.weapons.active,
          seq: this.tickCount,
        });
      }
    }
    this.lastButtons = buttons;
    this.viewmodel.setWeapon(playing ? this.weapons.active : null);
  }

  // ------------------------------------------------------------------ shooting
  eyePos() {
    const s = this.local;
    return [s.origin[0], s.origin[1], s.origin[2] + s.viewOffset];
  }

  aimVectors(pitchDeg, yawDeg) {
    const p = pitchDeg * DEG, y = yawDeg * DEG;
    const cp = Math.cos(p), sp = Math.sin(p), cy = Math.cos(y), sy = Math.sin(y);
    return {
      fwd: [cp * cy, cp * sy, -sp],
      right: [sy, -cy, 0],
      up: [sp * cy, sp * sy, cp],
    };
  }

  traceShot(origin, dir, range, opts = {}) {
    const end = [origin[0] + dir[0] * range, origin[1] + dir[1] * range, origin[2] + dir[2] * range];
    const tr = this.world.traceRay(origin, end, {});
    let worldDist = tr.fraction * range;
    let hit = null;
    if (!opts.worldOnly) {
      const targets = [];
      for (const r of this.remotes.values()) if (r.alive && r.model.root.visible) targets.push(...r.model.hitboxes);
      if (targets.length) {
        this.raycaster.set(new THREE.Vector3(...origin), new THREE.Vector3(...dir));
        this.raycaster.far = worldDist;
        this.raycaster.near = 0;
        const hits = this.raycaster.intersectObjects(targets, false);
        if (hits.length) {
          const h = hits[0];
          hit = { player: h.object.userData.owner.playerId, hitgroup: h.object.userData.hitgroup, dist: h.distance, point: h.point.toArray() };
          worldDist = h.distance;
        }
      }
    }
    return { hit, dist: worldDist, endpos: [origin[0] + dir[0] * worldDist, origin[1] + dir[1] * worldDist, origin[2] + dir[2] * worldDist], normal: tr.normal, hitWorld: !hit && tr.fraction < 1 };
  }

  fire(ev) {
    const w = WEAPONS[this.weapons.active];
    if (!w) return;
    const eye = this.eyePos();
    const seq = ++this.shotSeq;
    this.viewmodel.fire(ev.kind, ev.secondary);
    this.stats?.add("shots");
    if (ev.kind === "knife") {
      const atk = ev.secondary ? w.secondary : w.primary;
      const { fwd, right, up } = this.aimVectors(this.viewPitch, this.viewYaw);
      let best = null;
      for (const [ox, oy] of [[0, 0], [0.12, 0], [-0.12, 0], [0, 0.1], [0, -0.1]]) {
        const d = norm([fwd[0] + right[0] * ox + up[0] * oy, fwd[1] + right[1] * ox + up[1] * oy, fwd[2] + right[2] * ox + up[2] * oy]);
        const r = this.traceShot(eye, d, atk.range + 16);
        if (r.hit && (!best || r.dist < best.dist)) best = r;
      }
      this.socket.send({ type: "shot", w: this.weapons.active, o: eye.map(r1), d: fwd.map((v) => Math.round(v * 1000) / 1000), seq, sec: !!ev.secondary });
      this.playSound(ev.secondary ? "stab" : "slash", eye, true);
      if (best?.hit) {
        const target = this.remotes.get(best.hit.player);
        let back = false;
        if (target?.current) {
          const ty = target.current.yaw * DEG;
          const tf = [Math.cos(ty), Math.sin(ty)];
          const to = norm([target.current.p[0] - eye[0], target.current.p[1] - eye[1], 0]);
          back = tf[0] * to[0] + tf[1] * to[1] > 0.475;
        }
        this.socket.send({ type: "hit", target: best.hit.player, hg: best.hit.hitgroup, w: this.weapons.active, dist: r1(best.dist), seq, sec: !!ev.secondary, back, first: !!ev.first });
        this.stats?.add("hits");
        this.spawnImpact(best.endpos, null, 0xaa2222);
      }
      return;
    }
    // bullet: view angles + aim punch * weapon_recoil_scale, then random inaccuracy/spread
    const pitch = this.viewPitch - ev.punchPitch;
    const yaw = this.viewYaw - ev.punchYaw;
    const { fwd, right, up } = this.aimVectors(pitch, yaw);
    const dir = norm([
      fwd[0] + right[0] * ev.spreadX + up[0] * ev.spreadY,
      fwd[1] + right[1] * ev.spreadX + up[1] * ev.spreadY,
      fwd[2] + right[2] * ev.spreadX + up[2] * ev.spreadY,
    ]);
    const res = this.traceShot(eye, dir, w.range || 8192);
    this.socket.send({ type: "shot", w: this.weapons.active, o: eye.map(r1), d: dir.map((v) => Math.round(v * 10000) / 10000), seq });
    this.playSound("shot_" + this.weapons.active, eye, true);
    const muzzle = this.muzzleWorld(eye);
    this.spawnTracer(muzzle, res.endpos);
    if (res.hit) {
      this.socket.send({ type: "hit", target: res.hit.player, hg: res.hit.hitgroup, w: this.weapons.active, dist: r1(res.dist), seq });
      this.stats?.add("hits");
      this.spawnImpact(res.endpos, null, 0xaa2222);
    } else if (res.hitWorld) this.spawnImpact(res.endpos, res.normal, 0x2a2a2a);
  }

  muzzleWorld(eye) {
    const { fwd, right, up } = this.aimVectors(this.viewPitch, this.viewYaw);
    return [eye[0] + fwd[0] * 20 + right[0] * 6 - up[0] * 6, eye[1] + fwd[1] * 20 + right[1] * 6 - up[1] * 6, eye[2] + fwd[2] * 20 + right[2] * 6 - up[2] * 6];
  }

  spawnTracer(a, b) {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.8 }));
    this.scene.add(line);
    this.effects.push({ obj: line, ttl: 0.06, fade: true });
  }

  spawnImpact(p, normal, color) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.2), new THREE.MeshBasicMaterial({ color }));
    m.position.set(...p);
    if (normal) m.position.add(new THREE.Vector3(...normal).multiplyScalar(0.6));
    this.scene.add(m);
    this.effects.push({ obj: m, ttl: color === 0x2a2a2a ? 10 : 0.4 });
    if (this.effects.length > 300) {
      const e = this.effects.shift();
      this.scene.remove(e.obj);
    }
  }

  // ------------------------------------------------------------------ items
  tryPickup(explicit) {
    if (!this.items) return;
    const it = this.items.nearest(this.local.origin, explicit ? 96 : (GAME.pickupRadius || 64));
    if (!it) {
      if (explicit) this.log("Nothing to pick up");
      return;
    }
    const slot = SLOT_OF[it.w];
    if (this.weapons.slots[slot]) {
      if (explicit) {
        // swap: drop ours, pick theirs
        this.dropWeapon(this.weapons.slots[slot]);
        setTimeout(() => this.socket.send({ type: "pickup", item: it.id, at: it.p }), 50);
      }
      return;
    }
    if (it._req && performance.now() - it._req < 500) return;
    it._req = performance.now();
    this.socket.send({ type: "pickup", item: it.id, at: it.p });
  }

  dropWeapon(id = this.weapons.active) {
    const w = WEAPONS[id];
    if (!w || w.type === "knife" || !this.alive) return;
    const eye = this.eyePos();
    const { fwd } = this.aimVectors(Math.min(this.viewPitch, 30), this.viewYaw);
    const v = [this.local.velocity[0] + fwd[0] * 250, this.local.velocity[1] + fwd[1] * 250, fwd[2] * 250 + 100];
    this.socket.send({ type: "drop", w: id, p: [eye[0] + fwd[0] * 16, eye[1] + fwd[1] * 16, eye[2] - 12].map(r1), v: v.map(r1) });
    this.weapons.remove(id, this.simTime);
  }

  // ------------------------------------------------------------------ bind commands
  onBindCommand(cmd) {
    const now = this.simTime;
    if (!this.alive) return;
    if (cmd === "slot1") this.weapons.selectSlot(1, now);
    else if (cmd === "slot2") this.weapons.selectSlot(2, now);
    else if (cmd === "slot3") this.weapons.selectSlot(3, now);
    else if (cmd === "lastinv") this.weapons.lastInv(now);
    else if (cmd === "drop") this.dropWeapon();
    else this.runCommand(cmd);
  }

  // ------------------------------------------------------------------ rendering
  render(dt, alpha) {
    const s = this.local;
    // interpolate between the last two ticks
    const ox = this.prevOrigin[0] + (s.origin[0] - this.prevOrigin[0]) * alpha;
    const oy = this.prevOrigin[1] + (s.origin[1] - this.prevOrigin[1]) * alpha;
    const oz = this.prevOrigin[2] + (s.origin[2] - this.prevOrigin[2]) * alpha;
    const vo = this.prevViewOffset + (s.viewOffset - this.prevViewOffset) * alpha;
    const eye = new THREE.Vector3(ox, oy, oz + vo);
    const [pp, py] = this.alive ? viewPunchOffset(this.weapons) : [0, 0];
    const pitch = this.viewPitch - pp;
    const yaw = this.viewYaw - py;
    const { fwd } = this.aimVectors(pitch, yaw);
    this.camera.position.copy(eye);
    this.camera.lookAt(eye.x + fwd[0], eye.y + fwd[1], eye.z + fwd[2]);
    this.lighting.follow(eye);

    // remotes
    const rt = this.clock.renderTime();
    for (const r of this.remotes.values()) r.update(rt, dt);
    this.items?.update(dt);
    // effects
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.ttl -= dt;
      if (e.fade && e.obj.material) e.obj.material.opacity = Math.max(0, e.ttl / 0.06);
      if (e.ttl <= 0) {
        this.scene.remove(e.obj);
        e.obj.geometry?.dispose();
        this.effects.splice(i, 1);
      }
    }
    // viewmodel
    const playing = this.alive && this.team !== "SPEC";
    this.viewmodel.visible = playing && !this.local.noclip;
    const ws = this.weapons;
    const def = WEAPONS[ws.active];
    this.viewmodel.update({
      dt,
      speed2d: Math.hypot(s.velocity[0], s.velocity[1]),
      onGround: s.onGround,
      yaw: this.viewYaw,
      pitch: this.viewPitch,
      deployFrac: def ? 1 - Math.max(0, ws.deployEnd - this.simTime) / (def.deployTime || 1) : 1,
      reloadFrac: ws.reloading && def ? 1 - (ws.reloadEnd - this.simTime) / def.reloadTime : null,
    });

    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.viewmodel.render(this.renderer);

    const ammo = ws.ammo[ws.active] || {};
    if (playing) {
      const inacc = ws.inaccuracy(s, Math.hypot(s.velocity[0], s.velocity[1])); // milliradians
      const pxPerRad = window.innerHeight / 2 / Math.tan((this.camera.fov * DEG) / 2);
      this.hud.xhState.spreadPx = (inacc / 1000) * pxPerRad;
      this.hud.xhState.shotFeedback = Math.max(0, 1 - (this.simTime - ws.lastShotTime) / 0.15);
      const [ppx, pyx] = viewPunchOffset(ws);
      const full = [ws.aimPunch[0] * 2, ws.aimPunch[1] * 2];
      this.hud.xhState.recoilOffset = [-(full[1] - pyx) * DEG * pxPerRad, -(full[0] - ppx) * DEG * pxPerRad];
    }
    const near = playing ? this.items?.nearest(s.origin, 96) : null;
    this.hud.update({
      hp: this.hp,
      alive: this.alive || this.team === "SPEC",
      spectating: this.team === "SPEC",
      weapons: playing ? ws.slots : {},
      active: playing ? ws.active : null,
      clip: ammo.clip ?? 0,
      reserve: ammo.reserve ?? 0,
      reloading: ws.reloading,
      speed: Math.hypot(s.velocity[0], s.velocity[1]),
      pos: s.origin,
      ang: [this.viewPitch, this.viewYaw, 0],
      vel: s.velocity,
      fps: this.fps,
      ping: this.ping || 0,
      deadUntil: this.deadUntil,
      hint: near ? `E: pick up ${WEAPONS[near.w]?.name || near.w}` : "",
    });
  }

  // ------------------------------------------------------------------ network
  rosterName(id) {
    return this.roster.get(id)?.name || `#${id}`;
  }

  rosterTeam(id) {
    return this.roster.get(id)?.team || "SPEC";
  }

  getRemote(id) {
    let r = this.remotes.get(id);
    if (!r) {
      r = new RemotePlayer(id, this.rosterTeam(id), this.scene);
      this.remotes.set(id, r);
    }
    return r;
  }

  handleMessage(msg) {
    switch (msg.type) {
      case "welcome":
        if (msg.config) {
          applyGameConfig(msg.config.game);
          applyWeaponConfig(msg.config.weapons);
        }
        if (msg.t) this.clock.observe(msg.t);
        this.items?.clear();
        for (const it of msg.items || []) this.items?.add(it);
        break;
      case "roster": {
        this.roster = new Map((msg.players || []).map((p) => [String(p.id), p]));
        this.noclipAllowed = this.roster.size <= 1;
        for (const [id, r] of this.remotes) {
          const p = this.roster.get(id);
          if (!p) { r.dispose(); this.remotes.delete(id); continue; }
          r.setTeam(p.team);
          if (p.team === "SPEC") r.alive = false;
        }
        for (const p of this.roster.values()) {
          if (String(p.id) === this.playerId) {
            this.setLocalTeam(p.team);
            continue;
          }
          if (p.team !== "SPEC") {
            const r = this.getRemote(String(p.id));
            if (r.alive !== p.alive && p.alive && !r.buffer.length) r.alive = true;
            if (!p.alive) r.alive = false;
            if (p.active) r.model.setWeapon(p.active);
          }
        }
        break;
      }
      case "snap": {
        this.clock.observe(msg.t);
        for (const row of msg.p || []) {
          const id = String(row[0]);
          if (id === this.playerId) continue;
          const r = this.getRemote(id);
          r.alive = true;
          r.push(msg.t, row);
        }
        break;
      }
      case "spawn": {
        const id = String(msg.id);
        if (id === this.playerId) this.spawnLocal(msg);
        else {
          const r = this.getRemote(id);
          r.setTeam(msg.team);
          r.alive = true;
          r.teleport(msg.pos, msg.yaw);
          r.model.setWeapon(msg.active);
        }
        break;
      }
      case "dmg": {
        if (msg.attacker && String(msg.attacker) === this.playerId && String(msg.target) !== this.playerId) this.stats?.add("damage", msg.amount || 0);
        if (String(msg.target) === this.playerId) {
          this.hp = msg.hp;
          if (msg.attacker) {
            this.hud.damageFlash();
            const tag = PLAYER.tagging?.minSpeedScale ?? 0.5;
            this.velocityModifier = Math.min(this.velocityModifier, tag);
            this.weapons.aimPunch[0] += 0.6 + Math.random() * 0.4; // flinch
          }
        }
        break;
      }
      case "kill": {
        const victim = String(msg.victim);
        const killer = msg.killer ? String(msg.killer) : null;
        if (!msg.silent) {
          this.hud.killfeed({
            killerName: killer ? this.rosterName(killer) : null,
            killerTeam: killer ? this.rosterTeam(killer) : null,
            victimName: this.rosterName(victim),
            victimTeam: this.rosterTeam(victim),
            weapon: msg.w,
            hs: msg.hs,
            involvesMe: victim === this.playerId || killer === this.playerId,
          });
        }
        if (!msg.silent && killer === this.playerId && victim !== this.playerId) this.stats?.onKill(!!msg.hs);
        if (!msg.silent && victim === this.playerId) this.stats?.onDeath();
        if (victim === this.playerId) {
          this.alive = false;
          this.hp = 0;
          this.deadUntil = msg.silent ? 0 : Date.now() + (GAME.respawnDelayMs ?? 3000);
          this.weapons.setInventory({}, null, this.simTime);
          this.local.velocity = [0, 0, 0];
        } else {
          const r = this.remotes.get(victim);
          if (r) r.alive = false;
        }
        break;
      }
      case "inventory": {
        const id = String(msg.id);
        if (id === this.playerId) {
          this.weapons.setInventory(msg.weapons, msg.picked && !this.weapons.has(msg.picked) ? msg.picked : this.weapons.active, this.simTime);
          if (msg.picked) this.playSound("pickup", this.eyePos(), true);
        } else this.remotes.get(id)?.model.setWeapon(msg.active);
        break;
      }
      case "shot": {
        const id = String(msg.id);
        if (id === this.playerId) break;
        if (Array.isArray(msg.o) && Array.isArray(msg.d)) {
          const isKnife = WEAPONS[msg.w]?.type === "knife";
          if (!isKnife) {
            const res = this.traceShot(msg.o, msg.d, WEAPONS[msg.w]?.range || 8192, { worldOnly: true });
            this.spawnTracer([msg.o[0] + msg.d[0] * 24, msg.o[1] + msg.d[1] * 24, msg.o[2] + msg.d[2] * 24 - 6], res.endpos);
            if (res.hitWorld) this.spawnImpact(res.endpos, res.normal, 0x2a2a2a);
          }
          this.playSound(isKnife ? "slash" : "shot_" + msg.w, msg.o, false);
        }
        break;
      }
      case "item_add":
        this.items?.add(msg.item);
        break;
      case "item_remove":
        this.items?.remove(msg.id);
        break;
      case "player_leave": {
        const r = this.remotes.get(String(msg.id));
        if (r) { r.dispose(); this.remotes.delete(String(msg.id)); }
        break;
      }
      default:
        break;
    }
  }

  setLocalTeam(team) {
    if (team === this.team) return;
    this.team = team;
    if (team === "SPEC") {
      this.alive = false;
      this.local.noclip = true;
      this.weapons.setInventory({}, null, this.simTime);
    }
    this.onLocalTeam(team);
  }

  spawnLocal(msg) {
    this.team = msg.team || this.team;
    const pos = dropToFloor(this.world, msg.pos);
    this.local = createPlayerState(pos, msg.yaw);
    this.prevOrigin = [...pos];
    this.prevViewOffset = this.local.viewOffset;
    this.viewYaw = msg.yaw;
    this.viewPitch = 0;
    this.alive = true;
    this.hp = msg.hp ?? getMaxHealth();
    this.deadUntil = 0;
    this.velocityModifier = 1;
    this.weapons = new WeaponState();
    this.weapons.setInventory(msg.weapons || {}, msg.active, this.simTime, { resetAmmo: true });
    this.hud.show(true);
    this.stats?.add("spawns");
  }

  // ------------------------------------------------------------------ audio (tiny synthesized sounds)
  playSound(kind, pos, local) {
    const vol = +this.cvars.volume;
    if (!vol) return;
    try {
      this.audio ||= new AudioContext();
      const ctx = this.audio;
      if (ctx.state === "suspended") ctx.resume();
      const eye = this.eyePos();
      const dist = local ? 0 : Math.hypot(pos[0] - eye[0], pos[1] - eye[1], pos[2] - eye[2]);
      const att = Math.max(0, 1 - dist / 3000) ** 2;
      if (att <= 0.01) return;
      const len = kind.startsWith("shot") ? 0.12 : 0.08;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, kind === "shot_ak47" ? 3 : 5);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filt = ctx.createBiquadFilter();
      filt.type = "lowpass";
      filt.frequency.value = kind === "shot_ak47" ? 2400 : kind === "shot_glock" ? 3800 : 6000;
      const g = ctx.createGain();
      g.gain.value = vol * att * (kind.startsWith("shot") ? 0.9 : 0.35);
      src.connect(filt).connect(g).connect(ctx.destination);
      src.start();
    } catch {}
  }

  // ------------------------------------------------------------------ console
  runCommand(line) {
    const parts = String(line).trim().split(/\s+/);
    const cmd = (parts.shift() || "").toLowerCase();
    const arg = parts.join(" ");
    const out = (t) => this.log(t);
    const num = (k, min = -Infinity, max = Infinity) => {
      if (!arg) return out(`${k} = ${this.cvars[k]}`);
      const v = Math.max(min, Math.min(max, parseFloat(arg)));
      if (!Number.isFinite(v)) return out(`bad value`);
      this.cvars[k] = v;
      this.saveCvars();
      out(`${k} = ${v}`);
      return v;
    };
    switch (cmd) {
      case "":
        return;
      case "help":
        out("commands: sensitivity, m_yaw, m_pitch, fov_cs, viewmodel_fov, viewmodel_offset_x/y/z, any CS2 crosshair cvar (cl_crosshair_length, cl_crosshair_gap, cl_crosshairstyle ...), crosshair_import <code>, crosshair_export, r_shadows, volume, bind <key> <cmd>, unbind <key>, binds, getpos, noclip (solo only), kill, drop, mapinfo");
        return;
      case "sensitivity": num("sensitivity", 0.01, 20); return;
      case "m_yaw": num("m_yaw", 0.001, 1); return;
      case "m_pitch": num("m_pitch", -1, 1); return;
      case "volume": num("volume", 0, 1); return;
      case "fov_cs": case "fov": {
        const v = num("fov_cs", 60, 130);
        if (v) { this.camera.fov = vFov(v); this.camera.updateProjectionMatrix(); }
        return;
      }
      case "viewmodel_fov": {
        const v = num("viewmodel_fov", 40, 90);
        if (v) this.viewmodel.setFov(v);
        return;
      }
      case "viewmodel_offset_x": case "viewmodel_offset_y": case "viewmodel_offset_z":
        num(cmd, -5, 5);
        this.applyViewmodelOffsets();
        return;
      case "r_shadows": {
        const v = num("r_shadows", 0, 1);
        if (v !== undefined) {
          this.renderer.shadowMap.enabled = !!v;
          this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
        }
        return;
      }
      case "crosshair_import": {
        try {
          this.hud.setCrosshairModel(decodeCrosshair(arg));
          this.onCrosshairChanged?.();
          return out("crosshair imported");
        } catch (e) { return out(e.message); }
      }
      case "crosshair_export":
        return out(encodeCrosshair(this.hud.crosshair));
      case "cl_showinfo":
        this.hud.setInfoVisible(arg !== "0");
        return out(`cl_showinfo ${arg !== "0" ? 1 : 0}`);
      case "bind": {
        const [key, ...rest] = parts;
        if (!key || !rest.length) return out("usage: bind <KeyboardEvent.code|MOUSE1..5|MWHEELUP|MWHEELDOWN> <command>");
        this.input.setBind(key, rest.join(" "));
        return out(`bound ${key} -> ${rest.join(" ")}`);
      }
      case "unbind": this.input.setBind(arg, undefined); delete this.input.binds[arg]; return out(`unbound ${arg}`);
      case "binds": return out(Object.entries(this.input.binds).map(([k, v]) => `${k}=${v}`).join("  "));
      case "getpos": {
        const s = this.local;
        return out(`setpos ${s.origin.map((v) => v.toFixed(2)).join(" ")};setang ${this.viewPitch.toFixed(2)} ${this.viewYaw.toFixed(2)} 0`);
      }
      case "noclip":
        if (!this.alive) return out("must be alive");
        if (!this.noclipAllowed) return out("noclip is only allowed when you are alone on the server");
        this.local.noclip = !this.local.noclip;
        return out(`noclip ${this.local.noclip ? "ON" : "OFF"}`);
      case "kill":
        this.socket.send({ type: "kill_me" });
        return;
      case "drop":
        this.dropWeapon();
        return;
      case "mapinfo":
        return out(`${this.map.name}: units = Hammer (1u = 1 HU), coordinates match CS2 de_dust2`);
      default:
        if (CVAR_MAP[cmd]) {
          const key = CVAR_MAP[cmd];
          if (!arg) return out(`${cmd} = ${this.hud.crosshair[key]}`);
          const cur = this.hud.crosshair[key];
          const v = typeof cur === "boolean" ? arg === "1" || arg === "true" : parseFloat(arg.replace(/"/g, ""));
          if (typeof v === "number" && !Number.isFinite(v)) return out("bad value");
          this.hud.setCrosshairModel({ ...this.hud.crosshair, [key]: v });
          this.onCrosshairChanged?.();
          return out(`${cmd} = ${v}`);
        }
        out(`Unknown command "${cmd}" (try help)`);
    }
  }
}

const r1 = (v) => Math.round(v * 10) / 10;
function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function loadJson(k) {
  try { return JSON.parse(localStorage.getItem(k) || "{}"); } catch { return {}; }
}
