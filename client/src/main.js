import { createGameSocket } from "./net/socket.js";

const SHARED_ROOM = "main";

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
const chatInput = document.getElementById("chatInput");
const sendBtn = document.getElementById("sendBtn");
const logEl = document.getElementById("log");
const idBadge = document.getElementById("idBadge");
const statusText = document.getElementById("statusText");

idBadge.textContent = `#${playerId}`;

const savedName = localStorage.getItem("cs3d_player_name");
if (savedName) nameInput.value = savedName;

function appendLine(html) {
  const div = document.createElement("div");
  div.className = "msg";
  div.innerHTML = html;
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

function renderChatLine(name, id, text) {
  const safeName = escapeHtml((name || "Player").slice(0, 20));
  const safeId = escapeHtml(/^\d{8}$/.test(id || "") ? id : "????????");
  const safeText = escapeHtml(text || "");
  appendLine(`<span class="meta">[${safeName} #${safeId}]</span> ${safeText}`);
}

const socket = createGameSocket(SHARED_ROOM, {
  onStatus(state) {
    statusText.textContent = state;
  },
  onMessage(msg) {
    if (msg && msg.type === "chat") {
      renderChatLine(msg.name, msg.id, msg.text);
    }
  },
});

nameInput.addEventListener("change", () => {
  const clean = nameInput.value.trim() || "Player";
  nameInput.value = clean;
  localStorage.setItem("cs3d_player_name", clean);
});

function sendChat() {
  const text = chatInput.value.trim();
  if (!text) return;
  const cleanName = nameInput.value.trim() || "Player";
  localStorage.setItem("cs3d_player_name", cleanName);

  renderChatLine(cleanName, playerId, text);
  socket.send({
    type: "chat",
    id: playerId,
    name: cleanName,
    text,
  });
  chatInput.value = "";
}

sendBtn.addEventListener("click", sendChat);
chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChat();
});

appendLine(`<span class="sys">CONNECTED TO MAIN</span>`);
