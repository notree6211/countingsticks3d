// Weapon/item registry. Data lives in shared/weaponconfig.json (one block per item id).
// The server sends its copy on join; applyWeaponConfig() swaps it in place.
import CONFIG from "./weaponconfig.json" with { type: "json" };
import { HITGROUPS, PLAYER } from "./constants.js";

export const WEAPONS = {};
export const SLOT_OF = {};

export function applyWeaponConfig(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  for (const k of Object.keys(WEAPONS)) delete WEAPONS[k];
  for (const k of Object.keys(SLOT_OF)) delete SLOT_OF[k];
  for (const [id, def] of Object.entries(cfg)) {
    if (id.startsWith("_") || !def || typeof def !== "object") continue;
    WEAPONS[id] = { id, damageScale: 1, ...def };
    SLOT_OF[id] = def.slot;
  }
}
applyWeaponConfig(CONFIG);

export const WEAPON_CONFIG_SOURCE = CONFIG;
export const getLoadout = () => (PLAYER.loadout || ["knife"]).filter((w) => WEAPONS[w]);

export const cycleTime = (id, secondary = false) => {
  const w = WEAPONS[id];
  if (!w) return 1;
  if (w.type === "knife") return secondary ? w.secondary.cycle : w.primary.cycle;
  return 60 / w.rpm;
};

/** Shared damage model (no armor yet). */
export function computeDamage(weaponId, hitgroup, distance, opts = {}) {
  const w = WEAPONS[weaponId];
  if (!w) return 0;
  const scale = w.damageScale ?? 1;
  if (w.type === "knife") {
    const atk = opts.secondary ? w.secondary : w.primary;
    if (opts.backstab) return Math.round(atk.backstab * scale);
    if (opts.secondary) return Math.round(atk.damage * scale);
    return Math.round((opts.first === false ? w.primary.damage : w.primary.damageFirst) * scale);
  }
  const mult = hitgroup === "head" ? (w.headshotMultiplier ?? HITGROUPS.head ?? 4) : (HITGROUPS[hitgroup] ?? 1);
  const falloff = Math.pow(w.rangeModifier ?? 1, Math.max(0, distance) / 500);
  return Math.max(1, Math.floor(w.damage * scale * falloff * mult));
}
