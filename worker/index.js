import { DurableObject } from "cloudflare:workers";

const MAX_CHAT_HISTORY_LINES = 16;

function normalizeTeam(team) {
  if (team === "CT" || team === "TR" || team === "SPEC") {
    return team;
  }
  return "SPEC";
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function getRealClockHms() {
  const now = new Date();
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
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

  pushChatHistory(entry) {
    this.chatHistory.push(entry);
    while (this.chatHistory.length > MAX_CHAT_HISTORY_LINES) {
      this.chatHistory.shift();
    }
  }

  pushConsoleHistory(entry) {
    this.consoleHistory.push(entry);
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

  getHistoryPayload() {
    return {
      type: "history",
      deployStartedAtMs: this.deployStartedAtMs,
      entries: this.chatHistory,
      consoleEntries: this.consoleHistory,
    };
  }

  broadcast(payload, excludeWs = null) {
    const raw = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (excludeWs && ws === excludeWs) continue;
      try {
        ws.send(raw);
      } catch {
        // Ignore broken sockets
      }
    }
  }

  sendToSocket(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore closed socket
    }
  }

  syncPlayerFromSockets() {
    const activeIds = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      let att = null;
      try {
        att = ws.deserializeAttachment();
      } catch {
        att = null;
      }
      if (!att || !att.id) continue;
      const id = String(att.id);
      activeIds.add(id);

      const existing = this.players.get(id);
      this.players.set(id, {
        id,
        name: typeof att.name === "string" ? att.name : (existing?.name ?? "Player"),
        team: normalizeTeam(att.team ?? existing?.team ?? "SPEC"),
        ping: typeof att.ping === "number" ? att.ping : (existing?.ping ?? 0),
        kills: att.kills !== undefined ? Number(att.kills) || 0 : (existing?.kills ?? 0),
        deaths: att.deaths !== undefined ? Number(att.deaths) || 0 : (existing?.deaths ?? 0),
        damage: att.damage !== undefined ? Number(att.damage) || 0 : (existing?.damage ?? 0),
        roundsOnline: att.roundsOnline !== undefined ? Number(att.roundsOnline) || 0 : (existing?.roundsOnline ?? 0),
        alive: att.alive !== undefined ? att.alive !== false : (existing?.alive ?? true),
      });
    }

    for (const id of Array.from(this.players.keys())) {
      if (!activeIds.has(id)) {
        this.players.delete(id);
      }
    }
  }

  attachPlayerData(ws, msg) {
    if (!msg.id) return null;
    const id = String(msg.id);
    let prevAtt = null;
    try {
      prevAtt = ws.deserializeAttachment();
    } catch {
      prevAtt = null;
    }
    const existing = this.players.get(id);

    const nextAtt = {
      id,
      name: typeof msg.name === "string" ? msg.name : (prevAtt?.name ?? existing?.name ?? "Player"),
      team: normalizeTeam(msg.team ?? prevAtt?.team ?? existing?.team ?? "SPEC"),
      ping: typeof msg.ping === "number" ? msg.ping : (prevAtt?.ping ?? existing?.ping ?? 0),
      kills: msg.kills !== undefined ? Number(msg.kills) || 0 : (prevAtt?.kills ?? existing?.kills ?? 0),
      deaths: msg.deaths !== undefined ? Number(msg.deaths) || 0 : (prevAtt?.deaths ?? existing?.deaths ?? 0),
      damage: msg.damage !== undefined ? Number(msg.damage) || 0 : (prevAtt?.damage ?? existing?.damage ?? 0),
      roundsOnline: msg.roundsOnline !== undefined ? Number(msg.roundsOnline) || 0 : (prevAtt?.roundsOnline ?? existing?.roundsOnline ?? 0),
      alive: msg.alive !== undefined ? msg.alive !== false : (prevAtt?.alive ?? existing?.alive ?? true),
    };

    try {
      ws.serializeAttachment(nextAtt);
    } catch {
      // Ignore attachment errors
    }

    this.players.set(id, nextAtt);
    return nextAtt;
  }

  hasOtherSocketForPlayer(playerId, excludeWs) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeWs) continue;
      let att = null;
      try {
        att = ws.deserializeAttachment();
      } catch {
        att = null;
      }
      if (att && String(att.id) === String(playerId)) {
        return true;
      }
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
    this.syncPlayerFromSockets();

    this.sendToSocket(server, this.getRosterPayload());
    if (this.chatHistory.length > 0 || this.consoleHistory.length > 0) {
      this.sendToSocket(server, this.getHistoryPayload());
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
    this.syncPlayerFromSockets();

    if (msg.type === "ping") {
      this.sendToSocket(ws, {
        type: "pong",
        seq: msg.seq || "",
        deployStartedAtMs: this.deployStartedAtMs,
      });
      return;
    }

    if (msg.type === "request_sync") {
      this.sendToSocket(ws, this.getRosterPayload());
      return;
    }

    if (msg.type === "player_join") {
      const id = msg.id ? String(msg.id) : "";
      const alreadyTracked = id ? (this.players.has(id) || this.hasOtherSocketForPlayer(id, ws)) : false;
      const joinMsg = { ...msg, team: "SPEC" };
      const player = this.attachPlayerData(ws, joinMsg);

      if (player && !alreadyTracked) {
        const ts = getRealClockHms();
        const entry = {
          kind: "presence",
          user: player.name || "Player",
          id: player.id,
          team: "SPEC",
          action: "joined",
          ts,
        };
        this.pushChatHistory(entry);
        this.pushConsoleHistory(entry);

        this.broadcast({
          type: "presence",
          id: player.id,
          name: player.name || "Player",
          team: "SPEC",
          action: "joined",
          ts,
          deployStartedAtMs: this.deployStartedAtMs,
        });
      }

      this.sendToSocket(ws, this.getRosterPayload());
      if (this.chatHistory.length > 0 || this.consoleHistory.length > 0) {
        this.sendToSocket(ws, this.getHistoryPayload());
      }
      this.broadcast(this.getRosterPayload());
      return;
    }

    if (msg.type === "player_update") {
      this.attachPlayerData(ws, msg);
      this.broadcast(this.getRosterPayload());
      return;
    }

    if (msg.type === "chat") {
      const ts = getRealClockHms();
      const team = normalizeTeam(msg.team);
      const user = typeof msg.name === "string" ? msg.name : "Player";
      const text = typeof msg.text === "string" ? msg.text : "";
      if (!text.trim()) return;

      const entry = {
        kind: "chat",
        user,
        id: msg.id ? String(msg.id) : "00000000",
        text,
        team,
        isTeamChat: false,
        ts,
      };
      this.pushChatHistory(entry);
      this.pushConsoleHistory(entry);

      this.broadcast({
        type: "chat",
        id: msg.id || "",
        name: user,
        team,
        text,
        ts,
        deployStartedAtMs: this.deployStartedAtMs,
      });
      return;
    }

    if (msg.type === "team_chat") {
      const ts = getRealClockHms();
      const team = normalizeTeam(msg.team);
      if (team !== "CT" && team !== "TR") return;

      const user = typeof msg.name === "string" ? msg.name : "Player";
      const text = typeof msg.text === "string" ? msg.text : "";
      if (!text.trim()) return;

      const entry = {
        kind: "chat",
        user,
        id: msg.id ? String(msg.id) : "00000000",
        text,
        team,
        isTeamChat: true,
        ts,
      };
      this.pushChatHistory(entry);
      this.pushConsoleHistory(entry);

      this.broadcast({
        type: "team_chat",
        id: msg.id || "",
        name: user,
        team,
        text,
        ts,
        deployStartedAtMs: this.deployStartedAtMs,
      });
      return;
    }

    if (msg.type === "event" || msg.type === "kill") {
      const ts = getRealClockHms();
      const text = typeof msg.text === "string" ? msg.text : "";
      if (!text.trim()) return;

      const entry = {
        kind: "plain",
        text,
        ts,
      };
      this.pushChatHistory(entry);
      this.pushConsoleHistory(entry);

      this.broadcast({
        type: msg.type,
        text,
        ts,
        deployStartedAtMs: this.deployStartedAtMs,
      });
    }
  }

  async webSocketClose(ws) {
    this.handleDisconnect(ws);
  }

  async webSocketError(ws) {
    this.handleDisconnect(ws);
  }

  handleDisconnect(ws) {
    let att = null;
    try {
      att = ws.deserializeAttachment();
    } catch {
      att = null;
    }

    const playerId = att?.id ? String(att.id) : null;
    if (playerId) {
      const stillConnected = this.hasOtherSocketForPlayer(playerId, ws);
      if (!stillConnected) {
        const leavingPlayer = this.players.get(playerId) || att;
        this.players.delete(playerId);

        if (leavingPlayer) {
          const ts = getRealClockHms();
          const team = normalizeTeam(leavingPlayer.team);
          const entry = {
            kind: "presence",
            user: leavingPlayer.name || "Player",
            id: playerId,
            team,
            action: "left",
            ts,
          };
          this.pushChatHistory(entry);
          this.pushConsoleHistory(entry);

          this.broadcast({
            type: "presence",
            id: playerId,
            name: leavingPlayer.name || "Player",
            team,
            action: "left",
            ts,
            deployStartedAtMs: this.deployStartedAtMs,
          });
        }
      }
    }

    this.syncPlayerFromSockets();
    this.broadcast(this.getRosterPayload());
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/ws") {
      const roomName = url.searchParams.get("room") || "main";
      const id = env.GAME_ROOM.idFromName(roomName);
      const stub = env.GAME_ROOM.get(id);
      return stub.fetch(request);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response("Not Found", { status: 404 });
  },
};
