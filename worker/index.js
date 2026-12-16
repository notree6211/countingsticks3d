import { DurableObject } from "cloudflare:workers";

const MAX_CHAT_HISTORY = 16;
const MAX_CONSOLE_HISTORY = 300;
const DEFAULT_NAME = "Player";

const normalizeTeam = (team) => (team === "CT" || team === "TR" || team === "SPEC" ? team : "SPEC");
const pad2 = (n) => String(n).padStart(2, "0");
const getRealClockHms = (d = new Date()) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

function pushCapped(list, entry, maxLen) {
  list.push(entry);
  while (list.length > maxLen) list.shift();
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.deployStartedAtMs = Date.now();
    this.ctWins = 0;
    this.trWins = 0;
    this.players = new Map();
    this.chatHistory = [];
    this.consoleHistory = [];
  }

  recordHistory(entry) {
    pushCapped(this.chatHistory, entry, MAX_CHAT_HISTORY);
    pushCapped(this.consoleHistory, entry, MAX_CONSOLE_HISTORY);
  }

  readSocketAttachment(ws) {
    try {
      return ws.deserializeAttachment() || null;
    } catch {
      return null;
    }
  }

  getRosterPayload() {
    return {
      type: "roster",
      deployStartedAtMs: this.deployStartedAtMs,
      ctWins: this.ctWins,
      trWins: this.trWins,
      players: Array.from(this.players.values()),
    };
  }

  sendToSocket(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {}
  }

  broadcast(payload, excludeWs = null) {
    const raw = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (excludeWs && ws === excludeWs) continue;
      try {
        ws.send(raw);
      } catch {}
    }
  }

  rebuildPlayersFromSockets() {
    const activeIds = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readSocketAttachment(ws);
      if (!att?.id) continue;
      const id = String(att.id);
      activeIds.add(id);
      this.players.set(id, this.normalizePlayerRecord(att, this.players.get(id)));
    }
    for (const id of this.players.keys()) {
      if (!activeIds.has(id)) this.players.delete(id);
    }
  }

  normalizePlayerRecord(raw, fallback = null) {
    const id = String(raw.id || fallback?.id || "");
    return {
      id,
      name: typeof raw.name === "string" ? raw.name : (fallback?.name ?? DEFAULT_NAME),
      team: normalizeTeam(raw.team ?? fallback?.team ?? "SPEC"),
      ping: typeof raw.ping === "number" ? raw.ping : (fallback?.ping ?? 0),
      kills: raw.kills !== undefined ? Number(raw.kills) || 0 : (fallback?.kills ?? 0),
      deaths: raw.deaths !== undefined ? Number(raw.deaths) || 0 : (fallback?.deaths ?? 0),
      damage: raw.damage !== undefined ? Number(raw.damage) || 0 : (fallback?.damage ?? 0),
      roundsOnline: raw.roundsOnline !== undefined ? Number(raw.roundsOnline) || 0 : (fallback?.roundsOnline ?? 0),
      alive: raw.alive !== undefined ? raw.alive !== false : (fallback?.alive ?? true),
    };
  }

  attachPlayer(ws, msg) {
    if (!msg?.id) return null;
    const id = String(msg.id);
    const prev = this.readSocketAttachment(ws);
    const rec = this.normalizePlayerRecord(msg, prev || this.players.get(id));
    try {
      ws.serializeAttachment(rec);
    } catch {}
    this.players.set(id, rec);
    return rec;
  }

  hasOtherSocketForPlayer(playerId, excludeWs) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeWs) continue;
      const att = this.readSocketAttachment(ws);
      if (att && String(att.id) === String(playerId)) return true;
    }
    return false;
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    this.rebuildPlayersFromSockets();
    this.sendToSocket(server, this.getRosterPayload());
    if (this.chatHistory.length > 0 || this.consoleHistory.length > 0) {
      this.sendToSocket(server, {
        type: "history",
        deployStartedAtMs: this.deployStartedAtMs,
        entries: this.chatHistory,
        consoleEntries: this.consoleHistory,
      });
    }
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
    this.rebuildPlayersFromSockets();

    if (msg.type === "ping") {
      this.sendToSocket(ws, { type: "pong", seq: msg.seq || "", deployStartedAtMs: this.deployStartedAtMs });
      return;
    }

    if (msg.type === "player_join") {
      const id = msg.id ? String(msg.id) : "";
      const alreadyTracked = id ? (this.players.has(id) || this.hasOtherSocketForPlayer(id, ws)) : false;
      const player = this.attachPlayer(ws, { ...msg, team: "SPEC" });

      if (player && !alreadyTracked) {
        const ts = getRealClockHms();
        const entry = { kind: "presence", user: player.name, id: player.id, team: "SPEC", action: "joined", ts };
        this.recordHistory(entry);
        this.broadcast({
          type: "presence",
          id: player.id,
          name: player.name,
          team: "SPEC",
          action: "joined",
          ts,
          deployStartedAtMs: this.deployStartedAtMs,
        });
      }
      this.broadcast(this.getRosterPayload());
      return;
    }

    if (msg.type === "player_update") {
      this.attachPlayer(ws, msg);
      this.broadcast(this.getRosterPayload());
      return;
    }

    if (msg.type === "chat" || msg.type === "team_chat") {
      const text = typeof msg.text === "string" ? msg.text : "";
      if (!text.trim()) return;
      const team = normalizeTeam(msg.team);
      const isTeamChat = msg.type === "team_chat";
      if (isTeamChat && team !== "CT" && team !== "TR") return;

      const ts = getRealClockHms();
      const user = typeof msg.name === "string" ? msg.name : DEFAULT_NAME;
      const entry = { kind: "chat", user, id: msg.id ? String(msg.id) : "00000000", text, team, isTeamChat, ts };
      this.recordHistory(entry);
      this.broadcast({
        type: msg.type,
        id: msg.id || "",
        name: user,
        team,
        text,
        ts,
        deployStartedAtMs: this.deployStartedAtMs,
      });
      return;
    }

    if ((msg.type === "event" || msg.type === "kill") && typeof msg.text === "string" && msg.text.trim()) {
      const ts = getRealClockHms();
      const entry = { kind: "plain", text: msg.text, ts };
      this.recordHistory(entry);
      this.broadcast({ type: msg.type, text: msg.text, ts, deployStartedAtMs: this.deployStartedAtMs });
    }
  }

  async webSocketClose(ws) {
    this.handleDisconnect(ws);
  }

  async webSocketError(ws) {
    this.handleDisconnect(ws);
  }

  handleDisconnect(ws) {
    const att = this.readSocketAttachment(ws);
    const playerId = att?.id ? String(att.id) : null;
    if (playerId && !this.hasOtherSocketForPlayer(playerId, ws)) {
      const leaving = this.players.get(playerId) || att;
      this.players.delete(playerId);
      const ts = getRealClockHms();
      const team = normalizeTeam(leaving.team);
      const entry = { kind: "presence", user: leaving.name || DEFAULT_NAME, id: playerId, team, action: "left", ts };
      this.recordHistory(entry);
      this.broadcast({
        type: "presence",
        id: playerId,
        name: leaving.name || DEFAULT_NAME,
        team,
        action: "left",
        ts,
        deployStartedAtMs: this.deployStartedAtMs,
      });
    }
    this.rebuildPlayersFromSockets();
    this.broadcast(this.getRosterPayload());
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      const roomName = url.searchParams.get("room") || "main";
      const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName(roomName));
      return stub.fetch(request);
    }
    return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not Found", { status: 404 });
  },
};
