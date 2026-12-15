import { DurableObject } from "cloudflare:workers";

const MAX_HISTORY_LINES = 16;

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
    this.socketToPlayerId = new Map();
    this.history = [];
  }

  pushHistory(entry) {
    this.history.push(entry);
    while (this.history.length > MAX_HISTORY_LINES) {
      this.history.shift();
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

  upsertPlayer(msg, ws) {
    if (!msg.id) return;
    const id = String(msg.id);
    this.socketToPlayerId.set(ws, id);

    const existing = this.players.get(id);
    this.players.set(id, {
      id,
      name: typeof msg.name === "string" ? msg.name : (existing?.name ?? "Player"),
      team: normalizeTeam(msg.team ?? existing?.team ?? "SPEC"),
      ping: typeof msg.ping === "number" ? msg.ping : (existing?.ping ?? 0),
      kills: msg.kills !== undefined ? Number(msg.kills) || 0 : (existing?.kills ?? 0),
      deaths: msg.deaths !== undefined ? Number(msg.deaths) || 0 : (existing?.deaths ?? 0),
      damage: msg.damage !== undefined ? Number(msg.damage) || 0 : (existing?.damage ?? 0),
      roundsOnline: msg.roundsOnline !== undefined ? Number(msg.roundsOnline) || 0 : (existing?.roundsOnline ?? 0),
      alive: msg.alive !== undefined ? msg.alive !== false : (existing?.alive ?? true),
    });
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);

    this.sendToSocket(server, this.getRosterPayload());
    if (this.history.length > 0) {
      this.sendToSocket(server, {
        type: "history",
        deployStartedAtMs: this.deployStartedAtMs,
        entries: this.history,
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
      const isNewPlayer = id && !this.players.has(id);
      const joinMsg = { ...msg, team: "SPEC" };
      this.upsertPlayer(joinMsg, ws);

      if (isNewPlayer) {
        const ts = getRealClockHms();
        const name = typeof msg.name === "string" && msg.name.length > 0 ? msg.name : "Player";
        this.pushHistory({
          kind: "presence",
          user: name,
          id,
          team: "SPEC",
          action: "joined",
          ts,
        });
        this.broadcast({
          type: "presence",
          id,
          name,
          team: "SPEC",
          action: "joined",
          ts,
          deployStartedAtMs: this.deployStartedAtMs,
        });
      }

      this.sendToSocket(ws, this.getRosterPayload());
      if (this.history.length > 0) {
        this.sendToSocket(ws, {
          type: "history",
          deployStartedAtMs: this.deployStartedAtMs,
          entries: this.history,
        });
      }
      this.broadcast(this.getRosterPayload());
      return;
    }

    if (msg.type === "player_update") {
      this.upsertPlayer(msg, ws);
      this.broadcast(this.getRosterPayload());
      return;
    }

    if (msg.type === "chat") {
      const ts = getRealClockHms();
      const team = normalizeTeam(msg.team);
      const user = typeof msg.name === "string" ? msg.name : "Player";
      const text = typeof msg.text === "string" ? msg.text : "";
      if (!text.trim()) return;

      this.pushHistory({
        kind: "chat",
        user,
        id: msg.id ? String(msg.id) : "00000000",
        text,
        team,
        isTeamChat: false,
        ts,
      });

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

      this.pushHistory({
        kind: "chat",
        user,
        id: msg.id ? String(msg.id) : "00000000",
        text,
        team,
        isTeamChat: true,
        ts,
      });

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

      this.pushHistory({
        kind: "plain",
        text,
        ts,
      });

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
    const playerId = this.socketToPlayerId.get(ws);
    this.socketToPlayerId.delete(ws);

    if (playerId) {
      let stillConnected = false;
      for (const mappedId of this.socketToPlayerId.values()) {
        if (mappedId === playerId) {
          stillConnected = true;
          break;
        }
      }
      if (!stillConnected) {
        const leavingPlayer = this.players.get(playerId);
        this.players.delete(playerId);

        if (leavingPlayer) {
          const ts = getRealClockHms();
          const team = normalizeTeam(leavingPlayer.team);
          this.pushHistory({
            kind: "presence",
            user: leavingPlayer.name || "Player",
            id: playerId,
            team,
            action: "left",
            ts,
          });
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
      this.broadcast(this.getRosterPayload());
    }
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
