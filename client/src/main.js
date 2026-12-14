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
const chatArrow = document.getElementById("chat-arrow");
const statusText = document.getElementById("statusText");
const logEl = document.getElementById("log");
const chatInput = document.getElementById("chatInput");
const sendBtn = document.getElementById("sendBtn");

idBadge.textContent = `#${playerId}`;

const savedName = localStorage.getItem("cs3d_player_name");
nameInput.value = savedName !== null ? savedName : DEFAULT_NAME;

let currentTeam = null; // null | "CT" | "TR" | "SPEC" (inert buttons for now)

function setStatus(state) {
  if (state === "CONNECTED") {
    statusText.textContent = "CONNECTED";
    statusText.classList.add("connected");
  } else {
    statusText.textContent = "DISCONNECTED";
    statusText.classList.remove("connected");
  }
}

function appendPlainLine(text) {
  const div = document.createElement("div");
  div.className = "msg-line non-chat-line";
  div.textContent = String(text);
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

function appendChatLine(id, user, text, team) {
  const safeId = escapeHtml(/^\d{8}$/.test(id || "") ? id : playerId);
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
  div.innerHTML = `<span class="${prefixClass}">[#${safeId} ${safeUser}]:</span> <span class="msg-text">${safeText}</span>`;
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

function toggleChatCollapse() {
  const collapsed = chatPanel.classList.toggle("collapsed");
  chatArrow.textContent = collapsed ? "▲" : "▼";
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
      appendChatLine(msg.id, msg.name, msg.text, msg.team || null);
    } else if (msg.type === "event" || msg.type === "kill") {
      if (msg.text) {
        appendPlainLine(msg.text);
      }
    }
  },
});

function sendChat() {
  const text = chatInput.value;
  if (!text.trim()) return;

  const user = nameInput.value;
  localStorage.setItem("cs3d_player_name", user);

  appendChatLine(playerId, user, text, currentTeam);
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

// Tilde intentionally does nothing yet
window.addEventListener("keydown", (e) => {
  if (e.key === "`" || e.code === "Backquote") {
    // Reserved for future console
  }
});

appendPlainLine("CONNECTED TO MAIN");
