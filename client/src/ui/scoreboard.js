import { GAME_VERSION, MAP_NAME, NAME, formatElapsedHms, pad2 } from "../config.js";

export function formatLocalDateTime(date = new Date()) {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `${yyyy}-${mm}-${dd} | ${hh}:${min}`;
}

export function formatRealDateTimeWithSeconds(date = new Date()) {
  return `${formatLocalDateTime(date)}:${pad2(date.getSeconds())}`;
}

export function formatDeployLocalUptime(elapsedMs) {
  return `local ${formatElapsedHms(elapsedMs)}`;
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

  let deployStartedAtMs = options.deployStartedAtMs ?? Date.now();
  let lastState = { players: [], ctWins: 0, trWins: 0, selfId: "", deployStartedAtMs };
  topTitleEl.textContent = `${NAME} ${GAME_VERSION} - ${MAP_NAME}`;

  function updateClocks() {
    topClockEl.textContent = formatLocalDateTime(new Date());
    const anchor = typeof lastState.deployStartedAtMs === "number" ? lastState.deployStartedAtMs : deployStartedAtMs;
    topUptimeEl.textContent = formatDeployLocalUptime(Date.now() - anchor);
  }

  function getRowStyleClass(player, teamType, selfId) {
    const isSpec = teamType === "SPEC";
    if (player.id === selfId) {
      if (isSpec) return "is-self-spec";
      if (teamType === "CT") return "is-self-ct";
      if (teamType === "TR") return "is-self-tr";
    }
    if (isSpec) return "is-spec-other";
    if (player.alive === false) return "is-dead";
    return "";
  }

  function buildPlayerRows(players, teamType, selfId) {
    const isSpec = teamType === "SPEC";
    return players
      .map((p) => {
        const rowClass = getRowStyleClass(p, teamType, selfId);
        const pingText = typeof p.ping === "number" ? `${Math.round(p.ping)}ms` : "0ms";
        const vals = isSpec
          ? ["-", "-", "-", "-"]
          : [
              String(Number(p.kills) || 0),
              String(Number(p.deaths) || 0),
              String(Number(p.damage) || 0),
              String(Number(p.roundsOnline) || 0),
            ];
        return `
          <div class="sb-cell-row ${rowClass}">
            <div class="sb-cell ping">${escapeHtml(pingText)}</div>
            <div class="sb-cell player">
              <span class="sb-player-name">${escapeHtml(p.name || "Player")}</span>
              <span class="sb-player-id">[#${escapeHtml(p.id || "00000000")}]</span>
            </div>
            <div class="sb-cell stat-k">${escapeHtml(vals[0])}</div>
            <div class="sb-cell stat-d">${escapeHtml(vals[1])}</div>
            <div class="sb-cell stat-dmg">${escapeHtml(vals[2])}</div>
            <div class="sb-cell stat-round">${escapeHtml(vals[3])}</div>
          </div>`;
      })
      .join("");
  }

  function renderSection(containerEl, teamType, label, winCount, players, selfId) {
    const count = players.length;
    const subLabel = teamType === "SPEC" ? `(${count})` : `[W:${winCount}] (${count})`;
    const badgeClass = teamType === "CT" ? "ct" : teamType === "TR" ? "tr" : "spec";
    containerEl.innerHTML = `
      <div class="sb-team-box ${badgeClass}">
        <div class="sb-team-title">${escapeHtml(label)}</div>
        <div class="sb-team-sub">${escapeHtml(subLabel)}</div>
      </div>
      <div class="sb-rows-col">${buildPlayerRows(players, teamType, selfId)}</div>`;
  }

  function adjustRowCompression() {
    const rows = contentEl.querySelectorAll(".sb-cell-row");
    rows.forEach((r) => {
      r.style.minHeight = "";
      r.style.height = "";
    });
    if (contentEl.scrollHeight <= contentEl.clientHeight || rows.length === 0) return;
    const shrinkPerRow = Math.min(11, Math.ceil((contentEl.scrollHeight - contentEl.clientHeight) / rows.length) + 1);
    const nextHeight = Math.max(16, 27 - shrinkPerRow);
    rows.forEach((r) => {
      r.style.minHeight = `${nextHeight}px`;
      r.style.height = `${nextHeight}px`;
    });
  }

  function render(nextState) {
    if (typeof nextState?.deployStartedAtMs === "number") deployStartedAtMs = nextState.deployStartedAtMs;
    lastState = {
      players: Array.isArray(nextState?.players) ? nextState.players : lastState.players,
      ctWins: typeof nextState?.ctWins === "number" ? nextState.ctWins : lastState.ctWins,
      trWins: typeof nextState?.trWins === "number" ? nextState.trWins : lastState.trWins,
      selfId: nextState?.selfId ?? lastState.selfId,
      deployStartedAtMs,
    };
    renderSection(ctRosterEl, "CT", "Counter-Terrorists", lastState.ctWins, lastState.players.filter((p) => p.team === "CT"), lastState.selfId);
    renderSection(trRosterEl, "TR", "Terrorists", lastState.trWins, lastState.players.filter((p) => p.team === "TR"), lastState.selfId);
    renderSection(specRosterEl, "SPEC", "Spectating", 0, lastState.players.filter((p) => !p.team || p.team === "SPEC"), lastState.selfId);
    updateClocks();
    adjustRowCompression();
  }

  function show() {
    render(lastState);
    overlayEl.classList.add("visible");
    if (document.pointerLockElement) document.exitPointerLock();
  }

  function hide() {
    overlayEl.classList.remove("visible");
  }

  function isVisible() {
    return overlayEl.classList.contains("visible");
  }

  const clockTimer = window.setInterval(() => {
    if (isVisible()) updateClocks();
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
