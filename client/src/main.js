import {
  DEFAULT_NAME,
  GAME_VERSION,
  MAP_NAME,
  MAX_HISTORY_LINES,
  NAME,
  SHARED_ROOM,
} from "./config.js";
import { createGameSocket } from "./net/socket.js";
import {
  createScoreboardController,
  formatRealDateTimeWithSeconds,
  formatRealTimeHms,
} from "./ui/scoreboard.js";

document.title = "en.wikipedia.org";

const PING_OPEN_INTERVAL_MS = 1000;
const PING_CLOSED_INTERVAL_MS = 10000;

function getOrCreatePlayerId() {
  const key = "cs3d_player_id";
  let id = localStorage.getItem(key);
  if (!/^\d{8}$/.test(id || "")) {
    id = String(Math.floor(10000000 + Math.random() * 90000000));
    localStorage.setItem(key, id);
  }
  return id;
}

function normalizeTeam(team) {
  if (team === "CT" || team === "TR" || team === "SPEC") {
    return team;
  }
  return "SPEC";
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

const consolePanel = document.getElementById("console-panel");
const consoleDragBar = document.getElementById("console-drag-bar");
const consoleClockEl = document.getElementById("console-clock");
const consoleLogEl = document.getElementById("console-log");
const consoleInput = document.getElementById("consoleInput");

const chatPanel = document.getElementById("chat-panel");
const chatBar = document.getElementById("chat-bar");
const chatLabel = document.getElementById("chat-label");
const chatArrow = document.getElementById("chat-arrow");
const statusText = document.getElementById("statusText");
const logEl = document.getElementById("log");
const chatInput = document.getElementById("chatInput");
const sendBtn = document.getElementById("sendBtn");

menuTitleBox.textContent = `${NAME} ${GAME_VERSION} - ${MAP_NAME}`;
idBadge.textContent = `#${playerId}`;

const savedName = localStorage.getItem("cs3d_player_name");
nameInput.value = savedName !== null ? savedName : DEFAULT_NAME;

let currentTeam = "SPEC";
let mainMenuDismissed = false;
let pendingTeamSwitchConfirm = false;
let confirmTimeoutId = null;
let unreadCount = 0;

let ctWins = 0;
let trWins = 0;
let lastPingMs = 0;
let deployStartedAtMs = Date.now();
let historyLoadedOnce = false;
const pendingPings = new Map();
const recentChatEntries = [];
const sessionConsoleEntries = [];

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

function getRealClockHms() {
  return formatRealTimeHms(new Date());
}

function updateConsoleClock() {
  consoleClockEl.textContent = formatRealDateTimeWithSeconds(new Date());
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
}, { deployStartedAtMs });

function syncUiState() {
  upsertSelfPlayer();
  refreshMenuCounts();
  scoreboard.render({
    players: Array.from(playersById.values()),
    ctWins,
    trWins,
    selfId: playerId,
    deployStartedAtMs,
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
  const normalized = normalizeTeam(nextTeam);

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

  currentTeam = normalized;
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

function pushChatHistoryRecord(entry) {
  recentChatEntries.push(entry);
  while (recentChatEntries.length > MAX_HISTORY_LINES) {
    recentChatEntries.shift();
  }
}

function pushConsoleHistoryRecord(entry) {
  sessionConsoleEntries.push(entry);
}

function getColorClassForTeam(team) {
  const norm = normalizeTeam(team);
  if (norm === "CT") return "prefix-ct";
  if (norm === "TR") return "prefix-tr";
  if (norm === "SPEC") return "prefix-spec";
  return "prefix-none";
}

function formatTeamLabel(team) {
  const norm = normalizeTeam(team);
  if (norm === "CT") return "Counter-Terrorist";
  if (norm === "TR") return "Terrorist";
  return "Spectator";
}

function appendConsoleHtml(html) {
  const div = document.createElement("div");
  div.className = "console-line";
  div.innerHTML = html;
  consoleLogEl.appendChild(div);
  consoleLogEl.scrollTop = consoleLogEl.scrollHeight;
}

function formatEntryForConsole(entry) {
  const ts = escapeHtml(entry.ts || getRealClockHms());
  if (entry.kind === "plain") {
    return `<span class="ts-tag">[${ts}]</span> ${escapeHtml(String(entry.text || ""))}`;
  }
  if (entry.kind === "presence") {
    const normTeam = normalizeTeam(entry.team);
    const colorClass = getColorClassForTeam(normTeam);
    return `<span class="ts-tag">[${ts}]</span> <span class="${colorClass}">${escapeHtml(entry.user || DEFAULT_NAME)} (#${escapeHtml(entry.id || "00000000")}) (${escapeHtml(normTeam)})</span> <span class="msg-text">${escapeHtml(entry.action || "joined")}.</span>`;
  }
  if (entry.kind === "chat") {
    const normTeam = normalizeTeam(entry.team);
    const colorClass = getColorClassForTeam(normTeam);
    const prefix = entry.isTeamChat
      ? `[${escapeHtml(entry.user || "")} (#${escapeHtml(entry.id || "00000000")})](${escapeHtml(formatTeamLabel(normTeam))}):`
      : `[${escapeHtml(entry.user || "")} (#${escapeHtml(entry.id || "00000000")})]:`;
    return `<span class="ts-tag">[${ts}]</span> <span class="${colorClass}">${prefix}</span> <span class="msg-text">${escapeHtml(entry.text || "")}</span>`;
  }
  return "";
}

function rebuildConsoleView() {
  consoleLogEl.innerHTML = "";
  for (const entry of sessionConsoleEntries) {
    if (entry.kind === "chat" && entry.isTeamChat && normalizeTeam(entry.team) !== currentTeam) {
      continue;
    }
    const html = formatEntryForConsole(entry);
    if (html) {
      const div = document.createElement("div");
      div.className = "console-line";
      div.innerHTML = html;
      consoleLogEl.appendChild(div);
    }
  }
  consoleLogEl.scrollTop = consoleLogEl.scrollHeight;
}

function appendPlainLine(text, countAsUnread = true, timestampStr = null, recordInHistory = true) {
  const ts = timestampStr || getRealClockHms();
  const safeTs = escapeHtml(ts);
  const safeText = escapeHtml(String(text));

  const div = document.createElement("div");
  div.className = "msg-line non-chat-line";
  div.innerHTML = `<span class="ts-tag">[${safeTs}]</span> ${safeText}`;
  logEl.appendChild(div);

  if (recordInHistory) {
    const entry = { kind: "plain", text: String(text), ts };
    pushChatHistoryRecord(entry);
    pushConsoleHistoryRecord(entry);
    appendConsoleHtml(formatEntryForConsole(entry));
  }

  if (countAsUnread) {
    recordIncomingActivity();
  } else {
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function appendPresenceLine(user, id, team, action, countAsUnread = true, timestampStr = null, recordInHistory = true) {
  const ts = timestampStr || getRealClockHms();
  const normTeam = normalizeTeam(team);
  const safeTs = escapeHtml(ts);
  const safeUser = escapeHtml(user || DEFAULT_NAME);
  const safeId = escapeHtml(id || "00000000");
  const safeAction = escapeHtml(action || "joined");
  const colorClass = getColorClassForTeam(normTeam);

  const chatDiv = document.createElement("div");
  chatDiv.className = "msg-line";
  chatDiv.innerHTML = `<span class="ts-tag">[${safeTs}]</span> <span class="${colorClass}">${safeUser} (#${safeId})</span> <span class="msg-text">${safeAction}.</span>`;
  logEl.appendChild(chatDiv);

  const entry = {
    kind: "presence",
    user: user || DEFAULT_NAME,
    id: id || "00000000",
    team: normTeam,
    action: action || "joined",
    ts,
  };

  if (recordInHistory) {
    pushChatHistoryRecord(entry);
    pushConsoleHistoryRecord(entry);
    appendConsoleHtml(formatEntryForConsole(entry));
  }

  if (countAsUnread) {
    recordIncomingActivity();
  } else {
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function appendChatLine(
  user,
  id,
  text,
  team,
  isTeamChat = false,
  countAsUnread = true,
  timestampStr = null,
  recordInHistory = true
) {
  const ts = timestampStr || getRealClockHms();
  const normTeam = normalizeTeam(team);
  const safeTs = escapeHtml(ts);
  const safeUser = escapeHtml(user || "");
  const safeText = escapeHtml(text || "");
  const prefixClass = getColorClassForTeam(normTeam);

  const chatPrefix = isTeamChat
    ? `[${safeUser}](${formatTeamLabel(normTeam)}):`
    : `[${safeUser}]:`;

  const div = document.createElement("div");
  div.className = "msg-line";
  div.innerHTML = `<span class="ts-tag">[${safeTs}]</span> <span class="${prefixClass}">${chatPrefix}</span> <span class="msg-text">${safeText}</span>`;
  logEl.appendChild(div);

  const entry = {
    kind: "chat",
    user: user || "",
    id: id || "00000000",
    text: text || "",
    team: normTeam,
    isTeamChat: Boolean(isTeamChat),
    ts,
  };

  if (recordInHistory) {
    pushChatHistoryRecord(entry);
    pushConsoleHistoryRecord(entry);
    if (!isTeamChat || normTeam === currentTeam) {
      appendConsoleHtml(formatEntryForConsole(entry));
    }
  }

  if (countAsUnread) {
    recordIncomingActivity();
  } else {
    logEl.scrollTop = logEl.scrollHeight;
  }
}

function replayHistory(chatEntries, allConsoleEntries) {
  const chatSlice = Array.isArray(chatEntries) ? chatEntries.slice(-MAX_HISTORY_LINES) : [];
  const consoleSlice = Array.isArray(allConsoleEntries) ? allConsoleEntries : chatSlice;

  logEl.innerHTML = "";
  recentChatEntries.length = 0;

  for (const item of chatSlice) {
    if (!item || typeof item !== "object") continue;
    if (item.kind === "chat") {
      if (item.isTeamChat && normalizeTeam(item.team) !== currentTeam) continue;
      appendChatLine(
        item.user,
        item.id,
        item.text,
        item.team,
        Boolean(item.isTeamChat),
        false,
        item.ts || null,
        false
      );
      pushChatHistoryRecord(item);
    } else if (item.kind === "presence") {
      appendPresenceLine(
        item.user,
        item.id,
        item.team,
        item.action,
        false,
        item.ts || null,
        false
      );
      pushChatHistoryRecord(item);
    } else if (item.kind === "plain" && item.text) {
      appendPlainLine(item.text, false, item.ts || null, false);
      pushChatHistoryRecord(item);
    }
  }

  sessionConsoleEntries.length = 0;
  for (const item of consoleSlice) {
    if (!item || typeof item !== "object") continue;
    sessionConsoleEntries.push(item);
  }
  rebuildConsoleView();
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

let activePingIntervalId = null;
let currentPingIntervalMs = PING_CLOSED_INTERVAL_MS;

function schedulePingTimer(intervalMs) {
  if (activePingIntervalId !== null) {
    window.clearInterval(activePingIntervalId);
    activePingIntervalId = null;
  }
  currentPingIntervalMs = intervalMs;
  activePingIntervalId = window.setInterval(() => {
    sendPingProbe();
  }, intervalMs);
}

function syncPingRateToScoreboardState() {
  const targetMs = scoreboard.isVisible() ? PING_OPEN_INTERVAL_MS : PING_CLOSED_INTERVAL_MS;
  if (targetMs !== currentPingIntervalMs) {
    schedulePingTimer(targetMs);
    if (scoreboard.isVisible()) {
      sendPingProbe();
    }
  }
}

function applyRosterPayload(msg) {
  if (typeof msg.deployStartedAtMs === "number") {
    deployStartedAtMs = msg.deployStartedAtMs;
  }
  if (typeof msg.ctWins === "number") ctWins = msg.ctWins;
  if (typeof msg.trWins === "number") trWins = msg.trWins;

  if (Array.isArray(msg.players)) {
    const nextMap = new Map();
    for (const p of msg.players) {
      if (p && p.id) {
        const existing = playersById.get(p.id);
        nextMap.set(p.id, {
          id: p.id,
          name: p.name ?? existing?.name ?? DEFAULT_NAME,
          team: normalizeTeam(p.team ?? existing?.team ?? "SPEC"),
          ping: typeof p.ping === "number" ? p.ping : (existing?.ping ?? 0),
          kills: Number(p.kills) || 0,
          deaths: Number(p.deaths) || 0,
          damage: Number(p.damage) || 0,
          roundsOnline: Number(p.roundsOnline) || 0,
          alive: p.alive !== false,
        });
      }
    }
    playersById = nextMap;
  }

  syncUiState();
}

const socket = createGameSocket(SHARED_ROOM, {
  onStatus(state) {
    setStatus(state);
    if (state === "CONNECTED") {
      broadcastPlayerState("player_join");
      socket.send({
        type: "request_sync",
        id: playerId,
      });
      sendPingProbe();
    } else {
      historyLoadedOnce = false;
    }
  },
  onMessage(msg) {
    if (!msg || typeof msg !== "object") return;

    if (typeof msg.deployStartedAtMs === "number") {
      deployStartedAtMs = msg.deployStartedAtMs;
    }

    if (msg.type === "pong" && msg.seq && pendingPings.has(msg.seq)) {
      const sentAt = pendingPings.get(msg.seq);
      pendingPings.delete(msg.seq);
      const rtt = Math.max(0, Math.round(performance.now() - sentAt));
      lastPingMs = rtt;
      syncUiState();
      broadcastPlayerState("player_update");
      return;
    }

    if (msg.type === "history" && Array.isArray(msg.entries)) {
      if (!historyLoadedOnce) {
        historyLoadedOnce = true;
        replayHistory(msg.entries, msg.consoleEntries);
      }
      return;
    }

    if (msg.type === "presence") {
      appendPresenceLine(
        msg.name,
        msg.id,
        msg.team || "SPEC",
        msg.action || "joined",
        true,
        msg.ts || null,
        true
      );
      return;
    }

    if (msg.type === "chat") {
      if (msg.id === playerId) return;
      appendChatLine(
        msg.name,
        msg.id,
        msg.text,
        normalizeTeam(msg.team),
        false,
        true,
        msg.ts || null,
        true
      );
    } else if (msg.type === "team_chat") {
      if (msg.id === playerId) return;
      const msgTeam = normalizeTeam(msg.team);
      if ((msgTeam === "CT" || msgTeam === "TR") && msgTeam === currentTeam) {
        appendChatLine(
          msg.name,
          msg.id,
          msg.text,
          msgTeam,
          true,
          true,
          msg.ts || null,
          true
        );
      }
    } else if (msg.type === "event" || msg.type === "kill") {
      if (msg.text) {
        appendPlainLine(msg.text, true, msg.ts || null, true);
      }
    } else if (msg.type === "player_join" || msg.type === "player_update") {
      if (msg.id) {
        const existing = playersById.get(msg.id);
        playersById.set(msg.id, {
          id: msg.id,
          name: msg.name ?? existing?.name ?? DEFAULT_NAME,
          team: normalizeTeam(msg.team ?? existing?.team ?? "SPEC"),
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
      applyRosterPayload(msg);
    }
  },
});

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

  const ts = getRealClockHms();
  const leadingTrimmed = raw.trimStart();

  if (leadingTrimmed.toLowerCase().startsWith("/team")) {
    const afterCmd = leadingTrimmed.slice(5);
    if (!afterCmd.startsWith(" ")) {
      return;
    }
    const teamText = afterCmd.slice(1);
    if (!teamText.trim()) return;

    if (currentTeam !== "CT" && currentTeam !== "TR") {
      appendPlainLine("Join CT or TR to send team chat", false, ts, false);
      chatInput.value = "";
      return;
    }

    appendChatLine(user, playerId, teamText, currentTeam, true, false, ts, true);
    socket.send({
      type: "team_chat",
      id: playerId,
      name: user,
      team: currentTeam,
      text: teamText,
      ts,
    });
  } else {
    appendChatLine(user, playerId, raw, currentTeam, false, false, ts, true);
    socket.send({
      type: "chat",
      id: playerId,
      name: user,
      team: currentTeam,
      text: raw,
      ts,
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

// Console command input: typing works, Enter intentionally does nothing and prints nothing
consoleInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
  }
});

// Dragging console panel by its top bar
let dragState = null;

consoleDragBar.addEventListener("mousedown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const rect = consolePanel.getBoundingClientRect();
  consolePanel.style.left = `${rect.left}px`;
  consolePanel.style.top = `${rect.top}px`;
  consolePanel.style.right = "auto";
  dragState = {
    offsetX: e.clientX - rect.left,
    offsetY: e.clientY - rect.top,
  };
});

window.addEventListener("mousemove", (e) => {
  if (!dragState) return;
  const maxX = Math.max(0, window.innerWidth - consolePanel.offsetWidth);
  const maxY = Math.max(0, window.innerHeight - consolePanel.offsetHeight);
  const nextX = Math.min(maxX, Math.max(0, e.clientX - dragState.offsetX));
  const nextY = Math.min(maxY, Math.max(0, e.clientY - dragState.offsetY));
  consolePanel.style.left = `${nextX}px`;
  consolePanel.style.top = `${nextY}px`;
});

window.addEventListener("mouseup", () => {
  dragState = null;
});

function toggleConsoleVisibility() {
  const isOpen = consolePanel.classList.toggle("visible");
  if (isOpen) {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    updateConsoleClock();
    rebuildConsoleView();
    window.setTimeout(() => consoleInput.focus(), 0);
  } else {
    consoleInput.blur();
  }
}

function isTypingInField(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

window.addEventListener("keydown", (e) => {
  // Tilde always toggles console open/closed
  if (e.key === "`" || e.key === "~" || e.code === "Backquote") {
    e.preventDefault();
    if (!e.repeat) {
      toggleConsoleVisibility();
    }
    return;
  }

  if (e.key === "Tab" || e.code === "Tab") {
    e.preventDefault();
    if (!e.repeat) {
      scoreboard.show();
      syncPingRateToScoreboardState();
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
  }
});

window.addEventListener("keyup", (e) => {
  if (e.key === "Tab" || e.code === "Tab") {
    e.preventDefault();
    scoreboard.hide();
    syncPingRateToScoreboardState();
  }
});

window.addEventListener("blur", () => {
  scoreboard.hide();
  syncPingRateToScoreboardState();
  dragState = null;
});

window.addEventListener("beforeunload", () => {
  if (activePingIntervalId !== null) {
    window.clearInterval(activePingIntervalId);
  }
});

const consoleClockTimerId = window.setInterval(updateConsoleClock, 500);
updateConsoleClock();
schedulePingTimer(PING_CLOSED_INTERVAL_MS);

syncUiState();
setMainMenuVisible(!mainMenuDismissed);
appendPlainLine("CONNECTED TO MAIN", false, getRealClockHms(), false);
