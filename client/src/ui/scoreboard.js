import { GAME_VERSION, MAP_NAME } from "../config.js";

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function formatLocalDateTime(date = new Date()) {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `${yyyy}-${mm}-${dd} | ${hh}:${min}`;
}

export function formatLocalUptime(elapsedMs) {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const hh = pad2(Math.floor(totalSec / 3600));
  const mm = pad2(Math.floor((totalSec % 3600) / 60));
  const ss = pad2(totalSec % 60);
  return `L${hh}:${mm}:${ss}`;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function createScoreboardController(elements, options = {}) {
  const {
    overlayEl,
    topTitleEl,
    topClockEl,
    topUptimeEl,
    ctRosterEl,
    trRosterEl,
    specRosterEl,
    contentEl,
  } = elements;

  const sessionStartMs = options.sessionStartMs ?? Date.now();
  let lastState = {
    players: [],
    ctWins: 0,
    trWins: 0,
    selfId: "",
  };

  topTitleEl.textContent = `CS:CF ${GAME_VERSION} - ${MAP_NAME}`;

  function updateClocks() {
    topClockEl.textContent = `${formatLocalDateTime(new Date())}`;
    topUptimeEl.textContent = formatLocalUptime(Date.now() - sessionStartMs);
  }

  function buildPlayerRows(players, isSpec, selfId) {
    if (!players.length) {
      return "";
    }

    return players
      .map((p) => {
        const isSelf = p.id === selfId;
        const isDead = !isSpec && p.alive === false;
        const classes = ["sb-cell-row"];
        if (isSelf) classes.push("is-self");
        if (isDead) classes.push("is-dead");

        const safeName = escapeHtml(p.name || "Player");
        const safeId = escapeHtml(p.id || "00000000");
        const pingText = typeof p.ping === "number" ? `${Math.round(p.ping)}ms` : "0ms";

        const kText = isSpec ? "-" : String(p.kills ?? 0);
        const dText = isSpec ? "-" : String(p.deaths ?? 0);
        const dmgText = isSpec ? "-" : String(p.damage ?? 0);
        const roundText = isSpec ? "-" : String(p.roundsOnline ?? 0);

        return `
          <div class="${classes.join(" ")}">
            <div class="sb-cell ping">${escapeHtml(pingText)}</div>
            <div class="sb-cell player">
              <span class="sb-player-name">${safeName}</span>
              <span class="sb-player-id">[#${safeId}]</span>
            </div>
            <div class="sb-cell stat-k">${escapeHtml(kText)}</div>
            <div class="sb-cell stat-d">${escapeHtml(dText)}</div>
            <div class="sb-cell stat-dmg">${escapeHtml(dmgText)}</div>
            <div class="sb-cell stat-round">${escapeHtml(roundText)}</div>
          </div>
        `;
      })
      .join("");
  }

  function renderSection(containerEl, teamType, label, winCount, players, selfId) {
    const count = players.length;
    const isSpec = teamType === "SPEC";
    const subLabel = isSpec ? `(${count})` : `[W:${winCount}] (${count})`;
    const badgeClass = teamType === "CT" ? "ct" : teamType === "TR" ? "tr" : "spec";
    const rowsHtml = buildPlayerRows(players, isSpec, selfId);

    containerEl.innerHTML = `
      <div class="sb-team-box ${badgeClass}">
        <div class="sb-team-title">${escapeHtml(label)}</div>
        <div class="sb-team-sub">${escapeHtml(subLabel)}</div>
      </div>
      <div class="sb-rows-col">
        ${rowsHtml}
      </div>
    `;
  }

  function adjustRowCompression() {
    const rows = contentEl.querySelectorAll(".sb-cell-row");
    rows.forEach((r) => {
      r.style.minHeight = "";
      r.style.height = "";
    });

    if (contentEl.scrollHeight <= contentEl.clientHeight || rows.length === 0) {
      return;
    }

    const overflowPx = contentEl.scrollHeight - contentEl.clientHeight;
    const currentMin = 27;
    const shrinkPerRow = Math.min(11, Math.ceil(overflowPx / rows.length) + 1);
    const nextHeight = Math.max(16, currentMin - shrinkPerRow);

    rows.forEach((r) => {
      r.style.minHeight = `${nextHeight}px`;
      r.style.height = `${nextHeight}px`;
    });
  }

  function render(nextState) {
    lastState = {
      players: Array.isArray(nextState?.players) ? nextState.players : lastState.players,
      ctWins: typeof nextState?.ctWins === "number" ? nextState.ctWins : lastState.ctWins,
      trWins: typeof nextState?.trWins === "number" ? nextState.trWins : lastState.trWins,
      selfId: nextState?.selfId ?? lastState.selfId,
    };

    const ctPlayers = lastState.players.filter((p) => p.team === "CT");
    const trPlayers = lastState.players.filter((p) => p.team === "TR");
    const specPlayers = lastState.players.filter((p) => !p.team || p.team === "SPEC");

    renderSection(ctRosterEl, "CT", "Counter-Terrorists", lastState.ctWins, ctPlayers, lastState.selfId);
    renderSection(trRosterEl, "TR", "Terrorists", lastState.trWins, trPlayers, lastState.selfId);
    renderSection(specRosterEl, "SPEC", "Spectating", 0, specPlayers, lastState.selfId);
    updateClocks();
    adjustRowCompression();
  }

  function show() {
    render(lastState);
    overlayEl.classList.add("visible");
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  function hide() {
    overlayEl.classList.remove("visible");
  }

  function isVisible() {
    return overlayEl.classList.contains("visible");
  }

  const clockTimer = window.setInterval(() => {
    if (isVisible()) {
      updateClocks();
    }
  }, 500);

  updateClocks();

  return {
    render,
    show,
    hide,
    isVisible,
    destroy() {
      window.clearInterval(clockTimer);
    },
  };
}
