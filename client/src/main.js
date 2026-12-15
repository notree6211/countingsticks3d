import { DEFAULT_NAME, GAME_VERSION, MAP_NAME, SHARED_ROOM } from "./config.js";
import { createGameSocket } from "./net/socket.js";
import { createScoreboardController } from "./ui/scoreboard.js";

document.title = "en.wikipedia.org";

function getOrCreatePlayerId() {
  const key = "cs3d_player_id";
  let id = localStorage.getItem(key);
  if (!/^\d{8}$/.test(id || "")) {
    id = String(Math.floor(10000000 + Math.random() * 90000000));
    localStorage.setItem(key, id);
  }
  return id;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function loadHistoricalStats() {
  try {
    const raw = localStorage.getItem("cs3d_historical_stats");
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      kills: Number(parsed.kills) || 0,
      deaths: Number(parsed.deaths) || 0,
      damage: Number(parsed.damage) || 0,
      roundsOnline: Number(parsed.roundsOnline) || 0,
    };
  } catch {
    return { kills: 0, deaths: 0, damage: 0, roundsOnline: 0 };
  }
}

function saveHistoricalStats(stats) {
  try {
    localStorage.setItem("cs3d_historical_stats", JSON.stringify(stats));
  } catch {
    // Ignore storage errors
  }
}

const playerId = getOrCreatePlayerId();
const menuTitleBox = document.getElementById("menuTitleBox");
const mainMenu = document.getElementById("main-menu");
const nameInput = document.getElementById("nameInput");
const idBadge = document.getElementById("idBadge");
const ctBtn = document.getElementById("ctBtn");
const trBtn = document.getElementById("trBtn");
const specBtn = document.getElementById("specBtn");
const ctMeta = document.getElementById("ctMeta");
const trMeta = document.getElementById("trMeta");
const teamChangePrompt = document.getElementById("team-change-prompt");

const chatPanel = document.getElementById("chat-panel");
const chatBar = document.getElementById("chat-bar");
const chatLabel = document.getElementById("chat-label");
const chatArrow = document.getElementById("chat-arrow");
const statusText = document.getElementById("statusText");
const logEl = document.getElementById("log");
const chatInput = document.getElementById("chatInput");
const sendBtn = document.getElementById("sendBtn");

menuTitleBox.textContent = `CS:CF ${GAME_VERSION} - ${MAP_NAME}`;
idBadge.textContent = `#${playerId}`;

const savedName = localStorage.getItem("cs3d_player_name");
nameInput.value = savedName !== null ? savedName : DEFAULT_NAME;

let currentTeam = "SPEC"; // Default on join: Spectator
let mainMenuDismissed = false;
let pendingTeamSwitchConfirm = false;
let confirmTimeoutId = null;
let unreadCount = 0;

let ctWins = 0;
let trWins = 0;
let lastPingMs = 0;
const pendingPings = new Map();

let matchStats = {
  kills: 0,
  deaths: 0,
  damage: 0,
  roundsOnline: 0,
  alive: true,
};

let historicalStats = loadHistoricalStats();
let playersById = new Map();

function getDisplayName() {
  return nameInput.value;
}

function upsertSelfPlayer() {
  const existing = playersById.get(playerId);
  playersById.set(playerId, {
    id: playerId,
    name: getDisplayName(),
    team: currentTeam,
    ping: lastPingMs || existing?.ping || 0,
    kills: matchStats.kills,
    deaths: matchStats.deaths,
    damage: matchStats.damage,
    roundsOnline: matchStats.roundsOnline,
    alive: currentTeam === "SPEC" ? true : matchStats.alive,
  });
}

function refreshMenuCounts() {
  const allPlayers = Array.from(playersById.values());
  const ctCount = allPlayers.filter((p) => p.team === "CT").length;
  const trCount = allPlayers.filter((p) => p.team === "TR").length;
  const specCount = allPlayers.filter((p) => !p.team || p.team === "SPEC").length;

  ctMeta.textContent = `[W:${ctWins}]  (${ctCount})`;
  trMeta.textContent = `[W:${trWins}]  (${trCount})`;
  specBtn.textContent = `spec (${specCount})`;
}

const scoreboard = createScoreboardController({
  overlayEl: document.getElementById("scoreboard-overlay"),
  topTitleEl: document.getElementById("sbTopTitle"),
  topClockEl: document.getElementById("sbTopClock"),
  topUptimeEl: document.getElementById("sbTopUptime"),
  ctRosterEl: document.getElementById("ct-roster"),
  trRosterEl: document.getElementById("tr-roster"),
  specRosterEl: document.getElementById("spec-roster"),
  contentEl: document.getElementById("sbContent"),
});

function syncUiState() {
  upsertSelfPlayer();
  refreshMenuCounts();
  scoreboard.render({
    players: Array.from(playersById.values()),
    ctWins,
    trWins,
    selfId: playerId,
  });
}

function setMainMenuVisible(visible) {
  mainMenuDismissed = !visible;
  if (visible) {
    mainMenu.classList.remove("hidden");
  } else {
    mainMenu.classList.add("hidden");
  }
}

function clearTeamChangePrompt() {
  pendingTeamSwitchConfirm = false;
  teamChangePrompt.classList.remove("visible");
  if (confirmTimeoutId !== null) {
    window.clearTimeout(confirmTimeoutId);
    confirmTimeoutId = null;
  }
}

function triggerTeamChangePrompt() {
  if (currentTeam !== "CT" && currentTeam !== "TR") return;

  if (!pendingTeamSwitchConfirm) {
    pendingTeamSwitchConfirm = true;
    teamChangePrompt.classList.add("visible");
    if (confirmTimeoutId !== null) {
      window.clearTimeout(confirmTimeoutId);
    }
    confirmTimeoutId = window.setTimeout(() => {
      clearTeamChangePrompt();
    }, 3000);
    return;
  }

  clearTeamChangePrompt();
  selectTeam("SPEC", { showMenuAfter: true, resetScore: true });
}

function broadcastPlayerState(type = "player_update") {
  socket.send({
    type,
    id: playerId,
    name: getDisplayName(),
    team: currentTeam,
    ping: lastPingMs,
    kills: matchStats.kills,
    deaths: matchStats.deaths,
    damage: matchStats.damage,
    roundsOnline: matchStats.roundsOnline,
    alive: matchStats.alive,
  });
}

function selectTeam(nextTeam, opts = {}) {
  const { showMenuAfter = false, resetScore = true } = opts;

  if (resetScore) {
    historicalStats = {
      kills: historicalStats.kills + matchStats.kills,
      deaths: historicalStats.deaths + matchStats.deaths,
      damage: historicalStats.damage + matchStats.damage,
      roundsOnline: historicalStats.roundsOnline + matchStats.roundsOnline,
    };
    saveHistoricalStats(historicalStats);

    matchStats = {
      kills: 0,
      deaths: 0,
      damage: 0,
      roundsOnline: 0,
      alive: true,
    };
  }

  currentTeam = nextTeam;
  clearTeamChangePrompt();
  setMainMenuVisible(showMenuAfter);
  syncUiState();
  broadcastPlayerState("player_update");
}

function updateChatLabel() {
  const isCollapsed = chatPanel.classList.contains("collapsed");
  if (isCollapsed && unreadCount > 0) {
    chatLabel.textContent = `chat (${unreadCount})`;
  } else {
    chatLabel.textContent = "chat";
  }
}

function recordIncomingActivity() {
  if (chatPanel.classList.contains("collapsed")) {
    unreadCount += 1;
    updateChatLabel();
  } else {
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function setStatus(state) {
  if (state === "CONNECTED") {
    statusText.textContent = "CONNECTED";
    statusText.classList.add("connected");
  } else {
    statusText.textContent = "DISCONNECTED";
    statusText.classList.remove("connected");
  }
}

function appendPlainLine(text, countAsUnread = true) {
  const div = document.createElement("div");
  div.className = "msg-line non-chat-line";
  div.textContent = String(text);
  logEl.appendChild(div);

  if (countAsUnread) {
    recordIncomingActivity();
  } else {
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function getPrefixClassForTeam(team) {
  if (team === "CT") return "prefix-ct";
  if (team === "TR") return "prefix-tr";
  return "prefix-none";
}

function formatTeamLabel(team) {
  if (team === "CT") return "Counter-Terrorist";
  if (team === "TR") return "Terrorist";
  return "Spectator";
}

function appendChatLine(user, text, team, isTeamChat = false, countAsUnread = true) {
  const safeUser = escapeHtml(user || "");
  const safeText = escapeHtml(text || "");
  const prefixClass = getPrefixClassForTeam(team);

  const prefixText = isTeamChat
    ? `[${safeUser}](${formatTeamLabel(team)}):`
    : `[${safeUser}]:`;

  const div = document.createElement("div");
  div.className = "msg-line";
  div.innerHTML = `<span class="${prefixClass}">${prefixText}</span> <span class="msg-text">${safeText}</span>`;
  logEl.appendChild(div);

  if (countAsUnread) {
    recordIncomingActivity();
  } else {
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function toggleChatCollapse() {
  const collapsed = chatPanel.classList.toggle("collapsed");
  chatArrow.textContent = collapsed ? "▲" : "▼";
  if (!collapsed) {
    unreadCount = 0;
    logEl.scrollTop = logEl.scrollHeight;
  }
  updateChatLabel();
}

chatBar.addEventListener("click", (e) => {
  e.preventDefault();
  toggleChatCollapse();
});

chatBar.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    toggleChatCollapse();
  }
});

nameInput.addEventListener("input", () => {
  localStorage.setItem("cs3d_player_name", nameInput.value);
  syncUiState();
  broadcastPlayerState("player_update");
});

ctBtn.addEventListener("click", () => selectTeam("CT", { showMenuAfter: false, resetScore: true }));
trBtn.addEventListener("click", () => selectTeam("TR", { showMenuAfter: false, resetScore: true }));
specBtn.addEventListener("click", () => selectTeam("SPEC", { showMenuAfter: false, resetScore: true }));

function sendPingProbe() {
  const seq = `${playerId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  pendingPings.set(seq, performance.now());

  // Clean up stale unanswered probes older than 10s
  const now = performance.now();
  for (const [k, t] of pendingPings.entries()) {
    if (now - t > 10000) {
      pendingPings.delete(k);
    }
  }

  socket.send({
    type: "ping",
    id: playerId,
    seq,
  });
}

const socket = createGameSocket(SHARED_ROOM, {
  onStatus(state) {
    setStatus(state);
    if (state === "CONNECTED") {
      broadcastPlayerState("player_join");
      sendPingProbe();
    }
  },
  onMessage(msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "pong" && msg.seq && pendingPings.has(msg.seq)) {
      const sentAt = pendingPings.get(msg.seq);
      pendingPings.delete(msg.seq);
      const rtt = Math.max(0, Math.round(performance.now() - sentAt));
      lastPingMs = rtt;
      syncUiState();
      broadcastPlayerState("player_update");
      return;
    }

    if (msg.type === "chat") {
      if (msg.id === playerId) return;
      appendChatLine(msg.name, msg.text, msg.team || null, false, true);
    } else if (msg.type === "team_chat") {
      if (msg.id === playerId) return;
      if (msg.team && msg.team === currentTeam) {
        appendChatLine(msg.name, msg.text, msg.team, true, true);
      }
    } else if (msg.type === "event" || msg.type === "kill") {
      if (msg.text) {
        appendPlainLine(msg.text, true);
      }
    } else if (msg.type === "player_join" || msg.type === "player_update") {
      if (msg.id) {
        const existing = playersById.get(msg.id);
        playersById.set(msg.id, {
          id: msg.id,
          name: msg.name ?? existing?.name ?? "Player",
          team: msg.team ?? existing?.team ?? "SPEC",
          ping: typeof msg.ping === "number" ? msg.ping : (existing?.ping ?? 0),
          kills: msg.kills !== undefined ? Number(msg.kills) || 0 : (existing?.kills ?? 0),
          deaths: msg.deaths !== undefined ? Number(msg.deaths) || 0 : (existing?.deaths ?? 0),
          damage: msg.damage !== undefined ? Number(msg.damage) || 0 : (existing?.damage ?? 0),
          roundsOnline: msg.roundsOnline !== undefined ? Number(msg.roundsOnline) || 0 : (existing?.roundsOnline ?? 0),
          alive: msg.alive !== undefined ? msg.alive !== false : (existing?.alive ?? true),
        });
        syncUiState();
      }
    } else if (msg.type === "player_leave") {
      if (msg.id && msg.id !== playerId) {
        playersById.delete(msg.id);
        syncUiState();
      }
    } else if (msg.type === "roster") {
      if (Array.isArray(msg.players)) {
        const nextMap = new Map();
        for (const p of msg.players) {
          if (p && p.id) {
            nextMap.set(p.id, {
              id: p.id,
              name: p.name ?? "Player",
              team: p.team ?? "SPEC",
              ping: typeof p.ping === "number" ? p.ping : 0,
              kills: Number(p.kills) || 0,
              deaths: Number(p.deaths) || 0,
              damage: Number(p.damage) || 0,
              roundsOnline: Number(p.roundsOnline) || 0,
              alive: p.alive !== false,
            });
          }
        }
        playersById = nextMap;
        if (typeof msg.ctWins === "number") ctWins = msg.ctWins;
        if (typeof msg.trWins === "number") trWins = msg.trWins;
        syncUiState();
      }
    }
  },
});

const pingIntervalId = window.setInterval(() => {
  sendPingProbe();
}, 4000);

function openChatBox(prefill = null, unlockMouse = true) {
  if (chatPanel.classList.contains("collapsed")) {
    toggleChatCollapse();
  }
  if (unlockMouse && document.pointerLockElement) {
    document.exitPointerLock();
  }
  if (typeof prefill === "string") {
    chatInput.value = prefill;
  }
  window.setTimeout(() => {
    chatInput.focus();
    const len = chatInput.value.length;
    chatInput.setSelectionRange(len, len);
  }, 0);
}

function sendChat() {
  const raw = chatInput.value;
  if (!raw.trim()) return;

  const user = getDisplayName();
  localStorage.setItem("cs3d_player_name", user);
  syncUiState();

  const trimmedStart = raw.trimStart();
  if (trimmedStart.startsWith("/team ")) {
    const teamText = trimmedStart.slice(6);
    if (!teamText.trim()) return;

    appendChatLine(user, teamText, currentTeam, true, false);
    socket.send({
      type: "team_chat",
      id: playerId,
      name: user,
      team: currentTeam,
      text: teamText,
    });
  } else {
    appendChatLine(user, raw, currentTeam, false, false);
    socket.send({
      type: "chat",
      id: playerId,
      name: user,
      team: currentTeam,
      text: raw,
    });
  }

  chatInput.value = "";
}

sendBtn.addEventListener("click", sendChat);
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    sendChat();
    chatInput.blur();
  } else if (e.key === "Escape") {
    chatInput.blur();
  }
});

function isTypingInField(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Tab" || e.code === "Tab") {
    e.preventDefault();
    if (!e.repeat) {
      scoreboard.show();
    }
    return;
  }

  if (isTypingInField(e.target)) {
    return;
  }

  const keyLower = (e.key || "").toLowerCase();

  if (keyLower === "y") {
    e.preventDefault();
    openChatBox("", true);
    return;
  }

  if (keyLower === "u") {
    e.preventDefault();
    openChatBox("/team ", true);
    return;
  }

  if (keyLower === "m") {
    if (!e.repeat && (currentTeam === "CT" || currentTeam === "TR")) {
      e.preventDefault();
      triggerTeamChangePrompt();
    }
    return;
  }

  // Tilde intentionally does nothing yet
  if (e.key === "`" || e.code === "Backquote") {
    // Reserved for future console
  }
});

window.addEventListener("keyup", (e) => {
  if (e.key === "Tab" || e.code === "Tab") {
    e.preventDefault();
    scoreboard.hide();
  }
});

window.addEventListener("blur", () => {
  scoreboard.hide();
});

window.addEventListener("beforeunload", () => {
  window.clearInterval(pingIntervalId);
});

syncUiState();
setMainMenuVisible(!mainMenuDismissed);
appendPlainLine("CONNECTED TO MAIN", false);
