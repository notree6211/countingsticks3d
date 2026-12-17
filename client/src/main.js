import {
  DEFAULT_NAME,
  GAME_VERSION,
  MAP_NAME,
  MAX_CHAT_HISTORY_LINES,
  MAX_CONSOLE_HISTORY_LINES,
  NAME,
  SHARED_ROOM,
  getRealClockHms,
  normalizeTeam,
  pushCapped,
} from "./config.js";
import { createGameSocket } from "./net/socket.js";
import { Game } from "./game/game.js";
import { MenuPanels } from "./ui/menus.js";
import { LifetimeStats } from "./ui/stats.js";
import { createScoreboardController, formatRealDateTimeWithSeconds } from "./ui/scoreboard.js";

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

const escapeHtml = (s) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function loadHistoricalStats() {
  try {
    const p = JSON.parse(localStorage.getItem("cs3d_historical_stats") || "{}");
    return {
      kills: Number(p.kills) || 0,
      deaths: Number(p.deaths) || 0,
      damage: Number(p.damage) || 0,
      roundsOnline: Number(p.roundsOnline) || 0,
    };
  } catch {
    return { kills: 0, deaths: 0, damage: 0, roundsOnline: 0 };
  }
}

function saveHistoricalStats(stats) {
  try {
    localStorage.setItem("cs3d_historical_stats", JSON.stringify(stats));
  } catch {}
}

const playerId = getOrCreatePlayerId();
const el = {
  menuTitleBox: document.getElementById("menuTitleBox"),
  mainMenu: document.getElementById("main-menu"),
  nameInput: document.getElementById("nameInput"),
  idBadge: document.getElementById("idBadge"),
  ctBtn: document.getElementById("ctBtn"),
  trBtn: document.getElementById("trBtn"),
  specBtn: document.getElementById("specBtn"),
  ctMeta: document.getElementById("ctMeta"),
  trMeta: document.getElementById("trMeta"),
  teamChangePrompt: document.getElementById("team-change-prompt"),
  consolePanel: document.getElementById("console-panel"),
  consoleDragBar: document.getElementById("console-drag-bar"),
  consoleClock: document.getElementById("console-clock"),
  consoleLog: document.getElementById("console-log"),
  consoleInput: document.getElementById("consoleInput"),
  chatPanel: document.getElementById("chat-panel"),
  chatBar: document.getElementById("chat-bar"),
  chatLabel: document.getElementById("chat-label"),
  chatArrow: document.getElementById("chat-arrow"),
  statusText: document.getElementById("statusText"),
  log: document.getElementById("log"),
  chatInput: document.getElementById("chatInput"),
  sendBtn: document.getElementById("sendBtn"),
};

el.menuTitleBox.textContent = `${NAME} ${GAME_VERSION} - ${MAP_NAME}`;
el.idBadge.textContent = `#${playerId}`;
const savedName = localStorage.getItem("cs3d_player_name");
el.nameInput.value = savedName !== null ? savedName : DEFAULT_NAME;

let currentTeam = "SPEC";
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
let matchStats = { kills: 0, deaths: 0, damage: 0, roundsOnline: 0, alive: true };
let historicalStats = loadHistoricalStats();
let playersById = new Map();

const scoreboard = createScoreboardController(
  {
    overlayEl: document.getElementById("scoreboard-overlay"),
    topTitleEl: document.getElementById("sbTopTitle"),
    topClockEl: document.getElementById("sbTopClock"),
    topUptimeEl: document.getElementById("sbTopUptime"),
    ctRosterEl: document.getElementById("ct-roster"),
    trRosterEl: document.getElementById("tr-roster"),
    specRosterEl: document.getElementById("spec-roster"),
    contentEl: document.getElementById("sbContent"),
  },
  { deployStartedAtMs }
);

function buildPlayerRecord(raw, fallback = null) {
  const id = String(raw.id || fallback?.id || playerId);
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

function syncUiState() {
  const existing = playersById.get(playerId);
  if (existing) {
    matchStats = { kills: existing.kills, deaths: existing.deaths, damage: existing.damage, roundsOnline: existing.roundsOnline, alive: existing.alive };
  }
  playersById.set(
    playerId,
    buildPlayerRecord(
      {
        id: playerId,
        name: el.nameInput.value,
        team: currentTeam,
        ping: lastPingMs || existing?.ping || 0,
        kills: matchStats.kills,
        deaths: matchStats.deaths,
        damage: matchStats.damage,
        roundsOnline: matchStats.roundsOnline,
        alive: currentTeam === "SPEC" ? true : matchStats.alive,
      },
      existing
    )
  );

  const all = Array.from(playersById.values());
  const ctCount = all.filter((p) => p.team === "CT").length;
  const trCount = all.filter((p) => p.team === "TR").length;
  const specCount = all.filter((p) => !p.team || p.team === "SPEC").length;
  el.ctMeta.textContent = `[W:${ctWins}]  (${ctCount})`;
  el.trMeta.textContent = `[W:${trWins}]  (${trCount})`;
  el.specBtn.textContent = `spec (${specCount})`;

  scoreboard.render({
    players: all,
    ctWins,
    trWins,
    selfId: playerId,
    deployStartedAtMs,
  });
}

function broadcastPlayerState(type = "player_update") {
  if (type === "player_join") {
    socket.send({ type: "player_join", id: playerId, name: el.nameInput.value });
    return;
  }
  // team is changed only through selectTeam(); this just syncs name + ping
  socket.send({ type: "player_update", name: el.nameInput.value, ping: lastPingMs || 0 });
}

function clearTeamChangePrompt() {
  pendingTeamSwitchConfirm = false;
  el.teamChangePrompt.classList.remove("visible");
  if (confirmTimeoutId !== null) {
    window.clearTimeout(confirmTimeoutId);
    confirmTimeoutId = null;
  }
}

function selectTeam(nextTeam, { showMenuAfter = false, resetScore = true } = {}) {
  const normalized = normalizeTeam(nextTeam);
  if (normalized === currentTeam && !showMenuAfter) {
    // same team: just resume playing
    el.mainMenu.classList.add("hidden");
    game?.input.lock();
    return;
  }
  if (resetScore) {
    historicalStats = {
      kills: historicalStats.kills + matchStats.kills,
      deaths: historicalStats.deaths + matchStats.deaths,
      damage: historicalStats.damage + matchStats.damage,
      roundsOnline: historicalStats.roundsOnline + matchStats.roundsOnline,
    };
    saveHistoricalStats(historicalStats);
    matchStats = { kills: 0, deaths: 0, damage: 0, roundsOnline: 0, alive: true };
  }
  currentTeam = normalized;
  clearTeamChangePrompt();
  el.mainMenu.classList.toggle("hidden", !showMenuAfter);
  syncUiState();
  socket.send({ type: "player_update", name: el.nameInput.value, team: currentTeam, resetScore });
  if (!showMenuAfter) game?.input.lock();
}

function triggerTeamChangePrompt() {
  if (currentTeam !== "CT" && currentTeam !== "TR") return;
  if (!pendingTeamSwitchConfirm) {
    pendingTeamSwitchConfirm = true;
    el.teamChangePrompt.classList.add("visible");
    window.clearTimeout(confirmTimeoutId);
    confirmTimeoutId = window.setTimeout(clearTeamChangePrompt, 3000);
    return;
  }
  clearTeamChangePrompt();
  selectTeam("SPEC", { showMenuAfter: true, resetScore: true });
}

function updateChatLabel() {
  const collapsed = el.chatPanel.classList.contains("collapsed");
  el.chatLabel.textContent = collapsed && unreadCount > 0 ? `chat (${unreadCount})` : "chat";
}

function finishLineRender(countAsUnread) {
  if (countAsUnread && el.chatPanel.classList.contains("collapsed")) {
    unreadCount += 1;
    updateChatLabel();
  } else {
    el.log.scrollTop = el.log.scrollHeight;
  }
}

function teamColorClass(team) {
  const t = normalizeTeam(team);
  if (t === "CT") return "prefix-ct";
  if (t === "TR") return "prefix-tr";
  return "prefix-spec";
}

function teamFullLabel(team) {
  const t = normalizeTeam(team);
  if (t === "CT") return "Counter-Terrorist";
  if (t === "TR") return "Terrorist";
  return "Spectator";
}

function formatConsoleEntry(entry) {
  const ts = escapeHtml(entry.ts || getRealClockHms());
  if (entry.kind === "plain") {
    return `<span class="ts-tag">[${ts}]</span> ${escapeHtml(String(entry.text || ""))}`;
  }
  const t = normalizeTeam(entry.team);
  const cls = teamColorClass(t);
  const u = escapeHtml(entry.user || DEFAULT_NAME);
  const id = escapeHtml(entry.id || "00000000");
  if (entry.kind === "presence") {
    return `<span class="ts-tag">[${ts}]</span> <span class="${cls}">${u} (#${id}) (${escapeHtml(t)})</span> <span class="msg-text">${escapeHtml(entry.action || "joined")}.</span>`;
  }
  if (entry.kind === "chat") {
    const prefix = entry.isTeamChat ? `[${u} (#${id})](${escapeHtml(teamFullLabel(t))}):` : `[${u} (#${id})]:`;
    return `<span class="ts-tag">[${ts}]</span> <span class="${cls}">${prefix}</span> <span class="msg-text">${escapeHtml(entry.text || "")}</span>`;
  }
  return "";
}

function rebuildConsoleView() {
  el.consoleLog.innerHTML = sessionConsoleEntries
    .filter((e) => !(e.kind === "chat" && e.isTeamChat && normalizeTeam(e.team) !== currentTeam))
    .map((e) => `<div class="console-line">${formatConsoleEntry(e)}</div>`)
    .join("");
  el.consoleLog.scrollTop = el.consoleLog.scrollHeight;
}

function recordEntry(entry, recordInHistory) {
  if (!recordInHistory) return;
  pushCapped(recentChatEntries, entry, MAX_CHAT_HISTORY_LINES);
  pushCapped(sessionConsoleEntries, entry, MAX_CONSOLE_HISTORY_LINES);
  if (!(entry.kind === "chat" && entry.isTeamChat && normalizeTeam(entry.team) !== currentTeam)) {
    const div = document.createElement("div");
    div.className = "console-line";
    div.innerHTML = formatConsoleEntry(entry);
    el.consoleLog.appendChild(div);
    el.consoleLog.scrollTop = el.consoleLog.scrollHeight;
  }
}

function appendLogEntry(entry, { countAsUnread = true, recordInHistory = true } = {}) {
  const ts = escapeHtml(entry.ts || getRealClockHms());
  const div = document.createElement("div");
  div.className = "msg-line";

  if (entry.kind === "plain") {
    div.classList.add("non-chat-line");
    div.innerHTML = `<span class="ts-tag">[${ts}]</span> ${escapeHtml(String(entry.text || ""))}`;
  } else if (entry.kind === "presence") {
    const cls = teamColorClass(entry.team);
    div.innerHTML = `<span class="ts-tag">[${ts}]</span> <span class="${cls}">${escapeHtml(entry.user || DEFAULT_NAME)} (#${escapeHtml(entry.id || "00000000")})</span> <span class="msg-text">${escapeHtml(entry.action || "joined")}.</span>`;
  } else {
    const t = normalizeTeam(entry.team);
    const cls = teamColorClass(t);
    const u = escapeHtml(entry.user || "");
    const prefix = entry.isTeamChat ? `[${u}](${escapeHtml(teamFullLabel(t))}):` : `[${u}]:`;
    div.innerHTML = `<span class="ts-tag">[${ts}]</span> <span class="${cls}">${prefix}</span> <span class="msg-text">${escapeHtml(entry.text || "")}</span>`;
  }

  el.log.appendChild(div);
  recordEntry(entry, recordInHistory);
  finishLineRender(countAsUnread);
}

function replayHistory(chatEntries, consoleEntries) {
  el.log.innerHTML = "";
  recentChatEntries.length = 0;
  for (const item of (Array.isArray(chatEntries) ? chatEntries : []).slice(-MAX_CHAT_HISTORY_LINES)) {
    if (!item || typeof item !== "object") continue;
    if (item.kind === "chat" && item.isTeamChat && normalizeTeam(item.team) !== currentTeam) continue;
    appendLogEntry(item, { countAsUnread: false, recordInHistory: false });
    pushCapped(recentChatEntries, item, MAX_CHAT_HISTORY_LINES);
  }
  sessionConsoleEntries.length = 0;
  for (const item of (Array.isArray(consoleEntries) ? consoleEntries : recentChatEntries).slice(-MAX_CONSOLE_HISTORY_LINES)) {
    if (item && typeof item === "object") sessionConsoleEntries.push(item);
  }
  rebuildConsoleView();
}

function toggleChatCollapse() {
  const collapsed = el.chatPanel.classList.toggle("collapsed");
  el.chatArrow.textContent = collapsed ? "▲" : "▼";
  if (!collapsed) {
    unreadCount = 0;
    el.log.scrollTop = el.log.scrollHeight;
  }
  updateChatLabel();
}

el.chatBar.addEventListener("click", (e) => {
  e.preventDefault();
  toggleChatCollapse();
});

el.nameInput.addEventListener("input", () => {
  localStorage.setItem("cs3d_player_name", el.nameInput.value);
  syncUiState();
  broadcastPlayerState("player_update");
});

el.ctBtn.addEventListener("click", () => selectTeam("CT"));
el.trBtn.addEventListener("click", () => selectTeam("TR"));
el.specBtn.addEventListener("click", () => selectTeam("SPEC"));

function sendPingProbe() {
  const seq = `${playerId}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  pendingPings.set(seq, performance.now());
  for (const [k, t] of pendingPings.entries()) {
    if (performance.now() - t > 10000) pendingPings.delete(k);
  }
  socket.send({ type: "ping", id: playerId, seq });
}

let activePingIntervalId = null;
let currentPingIntervalMs = PING_CLOSED_INTERVAL_MS;

function schedulePingTimer(intervalMs) {
  if (activePingIntervalId !== null) window.clearInterval(activePingIntervalId);
  currentPingIntervalMs = intervalMs;
  activePingIntervalId = window.setInterval(sendPingProbe, intervalMs);
}

function syncPingRateToScoreboardState() {
  const targetMs = scoreboard.isVisible() || document.pointerLockElement ? PING_OPEN_INTERVAL_MS : PING_CLOSED_INTERVAL_MS;
  if (targetMs !== currentPingIntervalMs) {
    schedulePingTimer(targetMs);
    if (scoreboard.isVisible()) sendPingProbe();
  }
}

function applyRosterPayload(msg) {
  if (typeof msg.deployStartedAtMs === "number") deployStartedAtMs = msg.deployStartedAtMs;
  if (typeof msg.ctWins === "number") ctWins = msg.ctWins;
  if (typeof msg.trWins === "number") trWins = msg.trWins;
  if (Array.isArray(msg.players)) {
    const nextMap = new Map();
    for (const p of msg.players) {
      if (p?.id) nextMap.set(String(p.id), buildPlayerRecord(p, playersById.get(String(p.id))));
    }
    playersById = nextMap;
  }
  syncUiState();
}

const socket = createGameSocket(SHARED_ROOM, {
  onStatus(state) {
    const connected = state === "CONNECTED";
    el.statusText.textContent = connected ? "CONNECTED" : "DISCONNECTED";
    el.statusText.classList.toggle("connected", connected);
    if (connected) {
      broadcastPlayerState("player_join");
      sendPingProbe();
    } else {
      historyLoadedOnce = false;
    }
  },
  onMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    game?.handleMessage(msg);
    if (typeof msg.deployStartedAtMs === "number") deployStartedAtMs = msg.deployStartedAtMs;

    if (msg.type === "pong" && msg.seq && pendingPings.has(msg.seq)) {
      const sentAt = pendingPings.get(msg.seq);
      pendingPings.delete(msg.seq);
      lastPingMs = Math.max(0, Math.round(performance.now() - sentAt));
      if (window.__game) window.__game.ping = lastPingMs;
      broadcastPlayerState("player_update");
      syncUiState();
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
      appendLogEntry({
        kind: "presence",
        user: msg.name,
        id: msg.id,
        team: msg.team || "SPEC",
        action: msg.action || "joined",
        ts: msg.ts,
      });
      return;
    }
    if (msg.type === "chat" || msg.type === "team_chat") {
      if (String(msg.id) === playerId) return;
      const isTeam = msg.type === "team_chat";
      const t = normalizeTeam(msg.team);
      if (isTeam && (t === "SPEC" || t !== currentTeam)) return;
      appendLogEntry({
        kind: "chat",
        user: msg.name,
        id: msg.id,
        text: msg.text,
        team: t,
        isTeamChat: isTeam,
        ts: msg.ts,
      });
      return;
    }
    if ((msg.type === "event" || msg.type === "kill") && msg.text) {
      appendLogEntry({ kind: "plain", text: msg.text, ts: msg.ts });
      return;
    }
    if ((msg.type === "player_join" || msg.type === "player_update") && msg.id) {
      const id = String(msg.id);
      playersById.set(id, buildPlayerRecord(msg, playersById.get(id)));
      syncUiState();
      return;
    }
    if (msg.type === "player_leave" && msg.id && String(msg.id) !== playerId) {
      playersById.delete(String(msg.id));
      syncUiState();
      return;
    }
    if (msg.type === "roster") {
      applyRosterPayload(msg);
    }
    if (msg.type === "player_leave" && msg.id) {
      playersById.delete(String(msg.id));
      syncUiState();
    }
  },
});

function openChatBox(prefill = null) {
  if (el.chatPanel.classList.contains("collapsed")) toggleChatCollapse();
  if (document.pointerLockElement) document.exitPointerLock();
  if (typeof prefill === "string") el.chatInput.value = prefill;
  window.setTimeout(() => {
    el.chatInput.focus();
    const len = el.chatInput.value.length;
    el.chatInput.setSelectionRange(len, len);
  }, 0);
}

function sendChat() {
  const raw = el.chatInput.value;
  if (!raw.trim()) return;
  const user = el.nameInput.value;
  localStorage.setItem("cs3d_player_name", user);
  syncUiState();

  const ts = getRealClockHms();
  const trimmed = raw.trimStart();
  if (trimmed.toLowerCase().startsWith("/team")) {
    const afterCmd = trimmed.slice(5);
    if (!afterCmd.startsWith(" ")) return;
    const teamText = afterCmd.slice(1);
    if (!teamText.trim()) return;
    if (currentTeam !== "CT" && currentTeam !== "TR") {
      appendLogEntry({ kind: "plain", text: "Join CT or TR to send team chat", ts }, { countAsUnread: false, recordInHistory: false });
      el.chatInput.value = "";
      return;
    }
    const entry = { kind: "chat", user, id: playerId, text: teamText, team: currentTeam, isTeamChat: true, ts };
    appendLogEntry(entry, { countAsUnread: false });
    socket.send({ type: "team_chat", id: playerId, name: user, team: currentTeam, text: teamText, ts });
  } else {
    const entry = { kind: "chat", user, id: playerId, text: raw, team: currentTeam, isTeamChat: false, ts };
    appendLogEntry(entry, { countAsUnread: false });
    socket.send({ type: "chat", id: playerId, name: user, team: currentTeam, text: raw, ts });
  }
  el.chatInput.value = "";
}

el.sendBtn.addEventListener("click", sendChat);
el.chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    sendChat();
    el.chatInput.blur();
  } else if (e.key === "Escape") {
    el.chatInput.blur();
  }
});

el.consoleInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    const line = el.consoleInput.value;
    el.consoleInput.value = "";
    if (!line.trim()) return;
    consolePrint(`> ${line}`);
    game?.runCommand(line);
  } else if (e.key === "Escape") {
    toggleConsoleVisibility();
  }
});

function consolePrint(text) {
  const div = document.createElement("div");
  div.className = "console-line";
  div.innerHTML = `<span class="ts-tag">[${escapeHtml(getRealClockHms())}]</span> ${escapeHtml(String(text))}`;
  el.consoleLog.appendChild(div);
  while (el.consoleLog.children.length > MAX_CONSOLE_HISTORY_LINES) el.consoleLog.firstChild.remove();
  el.consoleLog.scrollTop = el.consoleLog.scrollHeight;
}

let dragState = null;
el.consoleDragBar.addEventListener("mousedown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const rect = el.consolePanel.getBoundingClientRect();
  el.consolePanel.style.left = `${rect.left}px`;
  el.consolePanel.style.top = `${rect.top}px`;
  el.consolePanel.style.right = "auto";
  dragState = { offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top };
});

window.addEventListener("mousemove", (e) => {
  if (!dragState) return;
  const maxX = Math.max(0, window.innerWidth - el.consolePanel.offsetWidth);
  const maxY = Math.max(0, window.innerHeight - el.consolePanel.offsetHeight);
  el.consolePanel.style.left = `${Math.min(maxX, Math.max(0, e.clientX - dragState.offsetX))}px`;
  el.consolePanel.style.top = `${Math.min(maxY, Math.max(0, e.clientY - dragState.offsetY))}px`;
});

window.addEventListener("mouseup", () => {
  dragState = null;
});

function toggleConsoleVisibility() {
  const isOpen = el.consolePanel.classList.toggle("visible");
  if (isOpen) {
    if (document.pointerLockElement) document.exitPointerLock();
    el.consoleClock.textContent = formatRealDateTimeWithSeconds(new Date());
    rebuildConsoleView();
    window.setTimeout(() => el.consoleInput.focus(), 0);
  } else {
    el.consoleInput.blur();
  }
}

window.addEventListener("keydown", (e) => {
  if (e.key === "`" || e.key === "~" || e.code === "Backquote") {
    e.preventDefault();
    if (!e.repeat) toggleConsoleVisibility();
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
  const tag = e.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || e.target?.isContentEditable) return;

  const k = (e.key || "").toLowerCase();
  if (k === "y") {
    e.preventDefault();
    openChatBox("");
  } else if (k === "u") {
    e.preventDefault();
    openChatBox("/team ");
  } else if (k === "m" && !e.repeat && (currentTeam === "CT" || currentTeam === "TR")) {
    e.preventDefault();
    triggerTeamChangePrompt();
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
  if (activePingIntervalId !== null) window.clearInterval(activePingIntervalId);
});

const consoleClockTimerId = window.setInterval(() => {
  el.consoleClock.textContent = formatRealDateTimeWithSeconds(new Date());
}, 500);

el.consoleClock.textContent = formatRealDateTimeWithSeconds(new Date());
schedulePingTimer(PING_CLOSED_INTERVAL_MS);
syncUiState();
appendLogEntry({ kind: "plain", text: "CONNECTED TO MAIN", ts: getRealClockHms() }, { countAsUnread: false, recordInHistory: false });

// ---------------------------------------------------------------- game
const gameContainer = document.getElementById("game-container");
const loadingEl = document.getElementById("loading");
const game = new Game({
  container: gameContainer,
  socket,
  playerId,
  getName: () => el.nameInput.value,
  log: (t) => consolePrint(t),
  onLocalTeam: (team) => {
    if (team !== currentTeam) {
      currentTeam = team;
      syncUiState();
    }
  },
});
window.__game = game;
game
  .load()
  .then(() => loadingEl?.remove())
  .catch((err) => {
    if (loadingEl) loadingEl.textContent = `Failed to load map: ${err.message}`;
  });

// Esc / losing pointer lock brings the menu back; clicking the world resumes
document.addEventListener("pointerlockchange", () => {
  const locked = document.pointerLockElement === game.canvas;
  syncPingRateToScoreboardState();
  if (locked) {
    el.mainMenu.classList.add("hidden");
    return;
  }
  // chat/console steal the pointer on purpose; only Esc should bring the menu back
  setTimeout(() => {
    const typing = document.activeElement?.tagName === "INPUT";
    if (!typing && !el.consolePanel.classList.contains("visible") && document.pointerLockElement !== game.canvas) {
      el.mainMenu.classList.remove("hidden");
    }
  }, 60);
});
game.canvas.addEventListener("click", () => {
  el.mainMenu.classList.add("hidden");
  game.input.lock();
});
const lifetimeStats = new LifetimeStats(playerId);
game.stats = lifetimeStats;
const menus = new MenuPanels({ game, stats: lifetimeStats });
document.getElementById("settingsBtn")?.addEventListener("click", () => menus.openSettings());
document.getElementById("statsBtn")?.addEventListener("click", () => menus.openStats());
document.getElementById("conventionsBtn")?.addEventListener("click", () => menus.openConventions());
document.getElementById("howtoBtn")?.addEventListener("click", () => menus.openHowToPlay());
document.addEventListener("pointerlockchange", () => {
  if (document.pointerLockElement === game.canvas) menus.close();
});
