import { createGameSocket } from "./net/socket.js";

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
const roomInput = document.getElementById("roomInput");
const joinBtn = document.getElementById("joinBtn");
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

let activeRoom = (roomInput.value.trim() || "lobby").slice(0, 16);
let socket = null;

function connectToRoom(roomName) {
  if (socket) {
    socket.close();
  }
  activeRoom = (roomName.trim() || "lobby").slice(0, 16);
  roomInput.value = activeRoom;

  socket = createGameSocket(activeRoom, {
    onStatus(state) {
      statusText.textContent = state;
    },
    onMessage(msg) {
      if (msg.type === "chat") {
        const safeName = escapeHtml((msg.name || "Player").slice(0, 20));
        const safeId = escapeHtml(/^\d{8}$/.test(msg.id || "") ? msg.id : "????????");
        const safeText = escapeHtml((msg.text || "").slice(0, 240));
        appendLine(
          `<span class="meta">[${safeName} #${safeId}]</span> ${safeText}`
        );
      }
    },
  });

  appendLine(`<span class="sys">ROOM ${escapeHtml(activeRoom)} READY</span>`);
}

nameInput.addEventListener("change", () => {
  const clean = nameInput.value.trim() || "Player";
  nameInput.value = clean;
  localStorage.setItem("cs3d_player_name", clean);
});

joinBtn.addEventListener("click", () => {
  connectToRoom(roomInput.value);
});

roomInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") connectToRoom(roomInput.value);
});

function sendChat() {
  const text = chatInput.value.trim();
  if (!text || !socket) return;
  const cleanName = nameInput.value.trim() || "Player";
  localStorage.setItem("cs3d_player_name", cleanName);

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

connectToRoom(activeRoom);
