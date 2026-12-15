import { createGameSocket } from "./net/socket.js";

document.title = "en.wikipedia.org";

const SHARED_ROOM = "main";
const DEFAULT_NAME = "Player";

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

const playerId = getOrCreatePlayerId();
const nameInput = document.getElementById("nameInput");
const idBadge = document.getElementById("idBadge");
const chatPanel = document.getElementById("chat-panel");
const chatBar = document.getElementById("chat-bar");
const chatLabel = document.getElementById("chat-label");
const chatArrow = document.getElementById("chat-arrow");
const statusText = document.getElementById("statusText");
const logEl = document.getElementById("log");
const chatInput = document.getElementById("chatInput");
const sendBtn = document.getElementById("sendBtn");
const scoreboardOverlay = document.getElementById("scoreboard-overlay");

idBadge.textContent = `#${playerId}`;

const savedName = localStorage.getItem("cs3d_player_name");
nameInput.value = savedName !== null ? savedName : DEFAULT_NAME;

let currentTeam = null; // null | "CT" | "TR" | "SPEC" (inert buttons for now)
let unreadCount = 0;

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

function appendChatLine(user, text, team, countAsUnread = true) {
  const safeUser = escapeHtml(user || "");
  const safeText = escapeHtml(text || "");

  let prefixClass = "prefix-none";
  if (team === "CT") {
    prefixClass = "prefix-ct";
  } else if (team === "TR") {
    prefixClass = "prefix-tr";
  }

  const div = document.createElement("div");
  div.className = "msg-line";
  div.innerHTML = `<span class="${prefixClass}">[${safeUser}]:</span> <span class="msg-text">${safeText}</span>`;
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
});

const socket = createGameSocket(SHARED_ROOM, {
  onStatus(state) {
    setStatus(state);
  },
  onMessage(msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "chat") {
      appendChatLine(msg.name, msg.text, msg.team || null, true);
    } else if (msg.type === "event" || msg.type === "kill") {
      if (msg.text) {
        appendPlainLine(msg.text, true);
      }
    }
  },
});

function sendChat() {
  const text = chatInput.value;
  if (!text.trim()) return;

  const user = nameInput.value;
  localStorage.setItem("cs3d_player_name", user);

  appendChatLine(user, text, currentTeam, false);
  socket.send({
    type: "chat",
    id: playerId,
    name: user,
    team: currentTeam,
    text,
  });

  chatInput.value = "";
}

sendBtn.addEventListener("click", sendChat);
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    sendChat();
  }
});

// Hold Tab for Scoreboard + Unlock Mouse
function showScoreboard() {
  scoreboardOverlay.classList.add("visible");
  if (document.pointerLockElement) {
    document.exitPointerLock();
  }
}

function hideScoreboard() {
  scoreboardOverlay.classList.remove("visible");
}

window.addEventListener("keydown", (e) => {
  if (e.key === "Tab" || e.code === "Tab") {
    e.preventDefault();
    if (!e.repeat) {
      showScoreboard();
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
    hideScoreboard();
  }
});

window.addEventListener("blur", hideScoreboard);

appendPlainLine("CONNECTED TO MAIN", false);
