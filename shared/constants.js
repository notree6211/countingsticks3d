// Shared game constants. Values come from shared/gameconfig.json (edit that, not this file).
// Objects are mutated in place by applyGameConfig() so every module sees server-sent values.
import GAMECONFIG from "./gameconfig.json" with { type: "json" };

export const TICK_RATE = 64;
export const TICK_DT = 1 / TICK_RATE;

export const MOVE = { ...GAMECONFIG.movement };
export const PLAYER = { ...GAMECONFIG.player };
export const GAME = { ...GAMECONFIG.game };
export const NET = { ...GAMECONFIG.net };
export const HITGROUPS = { ...GAMECONFIG.hitgroups };
export const RECOIL = { ...GAMECONFIG.recoil };
export const RENDER = { ...GAMECONFIG.render };

export const HULL = {
  get mins() { return PLAYER.hullMins; },
  get maxsStand() { return PLAYER.hullMaxsStand; },
  get maxsDuck() { return PLAYER.hullMaxsDuck; },
  get viewStand() { return PLAYER.viewStand; },
  get viewDuck() { return PLAYER.viewDuck; },
};

export const MAX_HEALTH_DEFAULT = 100;
export const getMaxHealth = () => PLAYER.maxHealth ?? MAX_HEALTH_DEFAULT;

/** Replace config sections in place (used by the client with the server's copy). */
export function applyGameConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  const sections = { movement: MOVE, player: PLAYER, game: GAME, net: NET, hitgroups: HITGROUPS, recoil: RECOIL, render: RENDER };
  for (const [k, target] of Object.entries(sections)) {
    if (cfg[k] && typeof cfg[k] === "object") {
      for (const key of Object.keys(target)) delete target[key];
      Object.assign(target, cfg[k]);
    }
  }
}

export const GAME_CONFIG_SOURCE = GAMECONFIG;

// Buttons (bitfield)
export const IN = {
  ATTACK: 1 << 0,
  JUMP: 1 << 1,
  DUCK: 1 << 2,
  FORWARD: 1 << 3,
  BACK: 1 << 4,
  MOVELEFT: 1 << 5,
  MOVERIGHT: 1 << 6,
  SPEED: 1 << 7, // walk (shift)
  ATTACK2: 1 << 8,
  RELOAD: 1 << 9,
  USE: 1 << 10,
  RAWDUCK: 1 << 11,
};

export const TEAM = { SPEC: "SPEC", CT: "CT", TR: "TR" };
