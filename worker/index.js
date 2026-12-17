import { DurableObject } from "cloudflare:workers";
import { MAPS, DEFAULT_MAP } from "../shared/maps.js";
import { WEAPONS, SLOT_OF, getLoadout, computeDamage, cycleTime, WEAPON_CONFIG_SOURCE } from "../shared/weapons.js";
import { getMaxHealth, GAME, NET, GAME_CONFIG_SOURCE } from "../shared/constants.js";

const MAX_CHAT_HISTORY = 16;
const MAX_CONSOLE_HISTORY = 300;
const DEFAULT_NAME = "Player";
const MAX_NAME_LEN = 24;
const MAX_CHAT_LEN = 200;

const normalizeTeam = (team) => (team === "CT" || team === "TR" || team === "SPEC" ? team : "SPEC");
const pad2 = (n) => String(n).padStart(2, "0");
const getRealClockHms = (d = new Date()) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
const cleanName = (n) => (typeof n === "string" ? n.replace(/[\u0000-\u001f]/g, "").slice(0, MAX_NAME_LEN) : DEFAULT_NAME) || DEFAULT_NAME;
const finite = (v, lim = 1e6) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < lim;
const r1 = (v) => Math.round(v * 10) / 10;

function pushCapped(list, entry, maxLen) {
  list.push(entry);
  while (list.length > maxLen) list.shift();
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.map = MAPS[DEFAULT_MAP];
    this.deployStartedAtMs = Date.now();
    this.ctWins = 0;
    this.trWins = 0;
    this.chatHistory = [];
    this.consoleHistory = [];
    /** @type {Map<string, any>} id -> player */
    this.players = new Map();
    this.items = new Map();
    this.nextItemId = 1;
    this.tickTimer = null;
    this.dirty = false;
    // Persisted bits survive DO restarts / hibernation (fixes history + uptime resetting).
    ctx.blockConcurrencyWhile(async () => {
      try {
        const saved = await ctx.storage.get(["deployStartedAtMs", "chatHistory", "consoleHistory", "wins"]);
        if (typeof saved.get("deployStartedAtMs") === "number") this.deployStartedAtMs = saved.get("deployStartedAtMs");
        else await ctx.storage.put("deployStartedAtMs", this.deployStartedAtMs);
        if (Array.isArray(saved.get("chatHistory"))) this.chatHistory = saved.get("chatHistory");
        if (Array.isArray(saved.get("consoleHistory"))) this.consoleHistory = saved.get("consoleHistory");
        const wins = saved.get("wins");
        if (wins) { this.ctWins = wins.ct || 0; this.trWins = wins.tr || 0; }
      } catch {}
    });
    // Rebuild players for sockets that survived hibernation.
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (att?.id) this.ensurePlayer(ws, att);
    }
  }

  // ------------------------------------------------------------------ helpers
  readAttachment(ws) {
    try { return ws.deserializeAttachment() || null; } catch { return null; }
  }

  writeAttachment(ws, p) {
    try { ws.serializeAttachment({ id: p.id, name: p.name, team: p.team }); } catch {}
  }

  ensurePlayer(ws, raw) {
    const id = String(raw.id);
    let p = this.players.get(id);
    if (!p) {
      p = {
        id,
        name: cleanName(raw.name),
        team: normalizeTeam(raw.team),
        ping: 0,
        kills: 0,
        deaths: 0,
        damage: 0,
        roundsOnline: 0,
        alive: false,
        hp: 0,
        weapons: {},
        active: "knife",
        state: null,
        respawnAt: 0,
        shotTimes: [],
        lastShotSeq: -1,
        sockets: new Set(),
      };
      this.players.set(id, p);
    }
    p.sockets.add(ws);
    ws._pid = id;
    return p;
  }

  publicRecord(p) {
    return {
      id: p.id, name: p.name, team: p.team, ping: p.ping, kills: p.kills, deaths: p.deaths,
      damage: p.damage, roundsOnline: p.roundsOnline, alive: p.team === "SPEC" ? true : p.alive, hp: p.hp,
      weapons: p.weapons, active: p.active,
    };
  }

  rosterPayload() {
    return {
      type: "roster",
      deployStartedAtMs: this.deployStartedAtMs,
      ctWins: this.ctWins,
      trWins: this.trWins,
      players: [...this.players.values()].map((p) => this.publicRecord(p)),
    };
  }

  send(ws, payload) {
    try { ws.send(typeof payload === "string" ? payload : JSON.stringify(payload)); } catch {}
  }

  broadcast(payload, exceptId = null) {
    const raw = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (exceptId && ws._pid === exceptId) continue;
      this.send(ws, raw);
    }
  }

  recordHistory(entry) {
    pushCapped(this.chatHistory, entry, MAX_CHAT_HISTORY);
    pushCapped(this.consoleHistory, entry, MAX_CONSOLE_HISTORY);
    this.ctx.storage.put({ chatHistory: this.chatHistory, consoleHistory: this.consoleHistory }).catch(() => {});
  }

  logEvent(text) {
    const ts = getRealClockHms();
    this.recordHistory({ kind: "plain", text, ts });
    this.broadcast({ type: "event", text, ts });
  }

  // ------------------------------------------------------------------ game loop
  startLoop() {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.tick(), 1000 / NET.snapshotRate);
  }

  stopLoopIfEmpty() {
    if (this.ctx.getWebSockets().length === 0 && this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  tick() {
    const now = Date.now();
    for (const p of this.players.values()) {
      if (!p.alive && (p.team === "CT" || p.team === "TR") && p.respawnAt && now >= p.respawnAt) this.spawn(p);
    }
    const list = [];
    for (const p of this.players.values()) {
      if (!p.alive || !p.state) continue;
      const s = p.state;
      list.push([p.id, r1(s.p[0]), r1(s.p[1]), r1(s.p[2]), r1(s.v[0]), r1(s.v[1]), r1(s.v[2]), r1(s.y), r1(s.pi), Math.round(s.d * 100) / 100, s.f | 0, s.w || p.active, s.seq | 0]);
    }
    if (list.length || this.dirty) this.broadcast({ type: "snap", t: now, p: list });
    if (this.dirty) {
      this.dirty = false;
      this.broadcast(this.rosterPayload());
    }
    this.stopLoopIfEmpty();
  }

  pickSpawn(team) {
    const spawns = this.map.spawns[team] || [];
    if (!spawns.length) return { pos: [0, 0, 0], yaw: 0 };
    // prefer spawn points with no player within 48u
    const occupied = (sp) => [...this.players.values()].some((o) => o.alive && o.state && Math.hypot(o.state.p[0] - sp.pos[0], o.state.p[1] - sp.pos[1]) < 48);
    const free = spawns.filter((sp) => !occupied(sp));
    const pool = free.length ? free : spawns;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  spawn(p) {
    const sp = this.pickSpawn(p.team);
    p.alive = true;
    p.hp = getMaxHealth();
    p.respawnAt = 0;
    p.weapons = {};
    const loadout = getLoadout();
    for (const w of loadout) p.weapons[SLOT_OF[w]] = w;
    p.active = loadout[0] || "knife";
    p.state = { p: [...sp.pos], v: [0, 0, 0], y: sp.yaw, pi: 0, d: 0, f: 1, w: p.active, seq: 0 };
    p.roundsOnline += 1;
    this.broadcast({ type: "spawn", id: p.id, pos: sp.pos, yaw: sp.yaw, hp: p.hp, weapons: p.weapons, active: p.active, team: p.team });
    this.dirty = true;
  }

  kill(victim, attacker, weaponId, headshot) {
    if (!victim.alive) return;
    victim.alive = false;
    victim.hp = 0;
    victim.deaths += 1;
    victim.respawnAt = Date.now() + (GAME.respawnDelayMs ?? 3000);
    if (attacker && attacker !== victim) attacker.kills += 1;
    // drop best gun at the death position
    const gun = victim.weapons[1] || victim.weapons[2];
    if (gun && victim.state) {
      this.addItem(gun, [victim.state.p[0], victim.state.p[1], victim.state.p[2] + 40], [victim.state.v[0] * 0.5, victim.state.v[1] * 0.5, 100], victim.state.y);
    }
    victim.weapons = {};
    this.broadcast({ type: "kill", killer: attacker ? attacker.id : null, victim: victim.id, w: weaponId || "world", hs: !!headshot });
    const wname = WEAPONS[weaponId]?.name || weaponId || "world";
    if (attacker && attacker !== victim) this.logEvent(`${attacker.name} killed ${victim.name} with ${wname}${headshot ? " (headshot)" : ""}`);
    else this.logEvent(`${victim.name} died`);
    this.dirty = true;
  }

  applyDamage(victim, attacker, amount, weaponId, hitgroup) {
    if (!victim.alive || amount <= 0) return;
    const dealt = Math.min(victim.hp, Math.round(amount));
    victim.hp -= dealt;
    if (attacker && attacker !== victim) attacker.damage += dealt;
    this.broadcast({ type: "dmg", target: victim.id, attacker: attacker ? attacker.id : null, amount: dealt, hp: victim.hp, hg: hitgroup || null });
    if (victim.hp <= 0) this.kill(victim, attacker, weaponId, hitgroup === "head");
    this.dirty = true;
  }

  addItem(weapon, pos, vel, yaw = 0) {
    const id = this.nextItemId++;
    const item = { id, w: weapon, p: pos.map(r1), v: vel.map(r1), yaw: r1(yaw), t: Date.now() };
    this.items.set(id, item);
    while (this.items.size > (GAME.maxDroppedItems || 32)) {
      const oldest = this.items.keys().next().value;
      this.items.delete(oldest);
      this.broadcast({ type: "item_remove", id: oldest });
    }
    this.broadcast({ type: "item_add", item });
  }

  // ------------------------------------------------------------------ fetch / sockets
  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    this.send(server, this.rosterPayload());
    if (this.chatHistory.length || this.consoleHistory.length) {
      this.send(server, { type: "history", deployStartedAtMs: this.deployStartedAtMs, entries: this.chatHistory, consoleEntries: this.consoleHistory });
    }
    this.startLoop();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    let msg;
    try {
      msg = JSON.parse(typeof message === "string" ? message : new TextDecoder().decode(message));
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    this.startLoop();

    if (msg.type === "ping") {
      this.send(ws, { type: "pong", seq: msg.seq || "", t: Date.now(), deployStartedAtMs: this.deployStartedAtMs });
      return;
    }

    if (msg.type === "player_join") {
      if (!msg.id || !/^\d{8}$/.test(String(msg.id))) return;
      const already = this.players.has(String(msg.id));
      const p = this.ensurePlayer(ws, { id: msg.id, name: msg.name, team: "SPEC" });
      p.name = cleanName(msg.name);
      this.writeAttachment(ws, p);
      this.send(ws, {
        type: "welcome",
        t: Date.now(),
        map: this.map.name,
        you: this.publicRecord(p),
        config: { game: GAME_CONFIG_SOURCE, weapons: WEAPON_CONFIG_SOURCE },
        items: [...this.items.values()],
      });
      if (!already) {
        const ts = getRealClockHms();
        this.recordHistory({ kind: "presence", user: p.name, id: p.id, team: p.team, action: "joined", ts });
        this.broadcast({ type: "presence", id: p.id, name: p.name, team: p.team, action: "joined", ts, deployStartedAtMs: this.deployStartedAtMs });
      }
      this.dirty = true;
      return;
    }

    const p = ws._pid ? this.players.get(ws._pid) : null;
    if (!p) return;

    switch (msg.type) {
      case "player_update": {
        let changed = false;
        if (typeof msg.name === "string" && cleanName(msg.name) !== p.name) { p.name = cleanName(msg.name); changed = true; }
        if (typeof msg.ping === "number" && finite(msg.ping, 100000) && Math.abs(Math.round(msg.ping) - p.ping) >= 5) { p.ping = Math.round(msg.ping); changed = true; }
        if (msg.team !== undefined) {
          const team = normalizeTeam(msg.team);
          if (team !== p.team) {
            if (p.alive) { p.alive = false; this.broadcast({ type: "kill", killer: null, victim: p.id, w: "teamchange", hs: false, silent: true }); }
            if (msg.resetScore) { p.kills = 0; p.deaths = 0; p.damage = 0; p.roundsOnline = 0; }
            p.team = team;
            p.weapons = {};
            p.respawnAt = team === "SPEC" ? 0 : Date.now() + 250;
            this.logEvent(`${p.name} joined ${team === "CT" ? "Counter-Terrorists" : team === "TR" ? "Terrorists" : "Spectators"}`);
            changed = true;
          }
        }
        if (changed) {
          this.writeAttachment(ws, p);
          this.dirty = true; // roster is only re-broadcast when something visible changed
        }
        return;
      }
      case "state": {
        if (!p.alive) return;
        const { p: pos, v, y, pi, d, f, w, seq } = msg;
        if (!Array.isArray(pos) || pos.length !== 3 || !pos.every((n) => finite(n, 20000))) return;
        if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => finite(n, 5000))) return;
        const weapon = typeof w === "string" && Object.values(p.weapons).includes(w) ? w : p.active;
        p.active = weapon;
        p.state = { p: pos, v, y: finite(y, 1e5) ? y : 0, pi: finite(pi, 90) ? pi : 0, d: finite(d, 2) ? Math.max(0, Math.min(1, d)) : 0, f: f | 0, w: weapon, seq: seq | 0 };
        return;
      }
      case "shot": {
        if (!p.alive || !WEAPONS[msg.w] || !Object.values(p.weapons).includes(msg.w)) return;
        const now = Date.now();
        const ct = cycleTime(msg.w) * 1000;
        p.shotTimes = p.shotTimes.filter((t) => now - t < 1000);
        if (p.shotTimes.length > 1000 / ct + 3) return; // fire-rate sanity
        p.shotTimes.push(now);
        p.lastShot = { seq: msg.seq | 0, w: msg.w, t: now, hits: 0 };
        this.broadcast({ type: "shot", id: p.id, w: msg.w, o: msg.o, d: msg.d, sec: !!msg.sec }, p.id);
        return;
      }
      case "hit": {
        const target = this.players.get(String(msg.target));
        if (!p.alive || !target || !target.alive || target === p) return;
        if (target.team === p.team && !GAME.friendlyFire) return;
        const ls = p.lastShot;
        if (!ls || ls.seq !== (msg.seq | 0) || ls.w !== msg.w || Date.now() - ls.t > 1500 || ls.hits >= 1) return;
        ls.hits += 1;
        const hg = ["head", "chest", "stomach", "arm", "leg"].includes(msg.hg) ? msg.hg : "chest";
        const dist = finite(msg.dist, 10000) ? msg.dist : 0;
        if (WEAPONS[msg.w]?.type === "knife" && dist > 80) return;
        const dmg = computeDamage(msg.w, hg, dist, { secondary: !!msg.sec, backstab: !!msg.back, first: !!msg.first });
        this.applyDamage(target, p, dmg, msg.w, hg);
        return;
      }
      case "falldmg": {
        if (!p.alive || !finite(msg.dmg, 1000)) return;
        this.applyDamage(p, null, Math.min(100, Math.max(0, msg.dmg)), "world", null);
        return;
      }
      case "kill_me": {
        if (p.alive) this.kill(p, null, "world", false);
        return;
      }
      case "drop": {
        const w = msg.w;
        const slot = SLOT_OF[w];
        if (!p.alive || !w || WEAPONS[w]?.type === "knife" || p.weapons[slot] !== w) return;
        delete p.weapons[slot];
        const pos = Array.isArray(msg.p) && msg.p.every((n) => finite(n, 20000)) ? msg.p : p.state.p;
        const vel = Array.isArray(msg.v) && msg.v.every((n) => finite(n, 2000)) ? msg.v : [0, 0, 0];
        this.addItem(w, pos, vel, p.state?.y || 0);
        if (p.active === w) p.active = p.weapons[1] || p.weapons[2] || p.weapons[3] || "knife";
        this.broadcast({ type: "inventory", id: p.id, weapons: p.weapons, active: p.active });
        return;
      }
      case "pickup": {
        const item = this.items.get(msg.item | 0);
        if (!p.alive || !item || !p.state) return;
        const slot = SLOT_OF[item.w];
        if (p.weapons[slot]) return;
        const dpos = Array.isArray(msg.at) ? msg.at : item.p;
        if (Math.hypot(p.state.p[0] - dpos[0], p.state.p[1] - dpos[1]) > 160) return;
        this.items.delete(item.id);
        p.weapons[slot] = item.w;
        this.broadcast({ type: "item_remove", id: item.id });
        this.broadcast({ type: "inventory", id: p.id, weapons: p.weapons, active: p.active, picked: item.w });
        return;
      }
      case "chat":
      case "team_chat": {
        const text = typeof msg.text === "string" ? msg.text.slice(0, MAX_CHAT_LEN) : "";
        if (!text.trim()) return;
        const isTeamChat = msg.type === "team_chat";
        if (isTeamChat && p.team !== "CT" && p.team !== "TR") return;
        const ts = getRealClockHms();
        const entry = { kind: "chat", user: p.name, id: p.id, text, team: p.team, isTeamChat, ts };
        this.recordHistory(entry);
        this.broadcast({ type: msg.type, id: p.id, name: p.name, team: p.team, text, ts, deployStartedAtMs: this.deployStartedAtMs });
        return;
      }
      default:
        return;
    }
  }

  async webSocketClose(ws) {
    this.handleDisconnect(ws);
  }

  async webSocketError(ws) {
    this.handleDisconnect(ws);
  }

  handleDisconnect(ws) {
    const id = ws._pid || this.readAttachment(ws)?.id;
    const p = id ? this.players.get(String(id)) : null;
    if (p) {
      p.sockets.delete(ws);
      const stillConnected = this.ctx.getWebSockets().some((o) => o !== ws && (o._pid === p.id || this.readAttachment(o)?.id === p.id));
      if (!stillConnected) {
        this.players.delete(p.id);
        const ts = getRealClockHms();
        this.recordHistory({ kind: "presence", user: p.name, id: p.id, team: p.team, action: "left", ts });
        this.broadcast({ type: "presence", id: p.id, name: p.name, team: p.team, action: "left", ts, deployStartedAtMs: this.deployStartedAtMs });
        this.broadcast({ type: "player_leave", id: p.id });
      }
    }
    this.dirty = true;
    this.stopLoopIfEmpty();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      const roomName = (url.searchParams.get("room") || "main").slice(0, 32);
      const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(roomName));
      return stub.fetch(request);
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not Found", { status: 404 });
  },
};
