export const NAME = "CS:WSS";
export const GAME_VERSION = "v1.0.0";
export const MAP_NAME = "de_dust2";
export const SHARED_ROOM = "main";
export const DEFAULT_NAME = "Player";
export const MAX_CHAT_HISTORY_LINES = 16;
export const MAX_CONSOLE_HISTORY_LINES = 300;
export const BUGS = "NONE";

export function normalizeTeam(team) {
  return team === "CT" || team === "TR" || team === "SPEC" ? team : "SPEC";
}

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function formatElapsedHms(elapsedMs) {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const hh = pad2(Math.floor(totalSec / 3600));
  const mm = pad2(Math.floor((totalSec % 3600) / 60));
  const ss = pad2(totalSec % 60);
  return `${hh}:${mm}:${ss}`;
}

export function getRealClockHms(date = new Date()) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function pushCapped(list, entry, maxLen) {
  list.push(entry);
  while (list.length > maxLen) {
    list.shift();
  }
}
