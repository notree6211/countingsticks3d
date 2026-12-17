// Lifetime stats stored per browser player id (localStorage).
const blank = () => ({ kills: 0, deaths: 0, headshots: 0, damage: 0, spawns: 0, shots: 0, hits: 0, playtimeSec: 0, bestStreak: 0, firstSeen: Date.now() });

export class LifetimeStats {
  constructor(playerId) {
    this.key = `cs3d_stats_${playerId}`;
    this.data = blank();
    try {
      Object.assign(this.data, JSON.parse(localStorage.getItem(this.key) || "{}"));
    } catch {}
    // migrate the old aggregate the menu used to keep
    try {
      const old = JSON.parse(localStorage.getItem("cs3d_historical_stats") || "null");
      if (old && !this.data.migrated) {
        this.data.kills += Number(old.kills) || 0;
        this.data.deaths += Number(old.deaths) || 0;
        this.data.damage += Number(old.damage) || 0;
        this.data.spawns += Number(old.roundsOnline) || 0;
        this.data.migrated = true;
      }
    } catch {}
    this.streak = 0;
    this.dirty = false;
    setInterval(() => this.flush(), 5000);
    window.addEventListener("beforeunload", () => this.flush());
  }
  add(k, n = 1) {
    this.data[k] = (this.data[k] || 0) + n;
    this.dirty = true;
  }
  onKill(hs) {
    this.add("kills");
    if (hs) this.add("headshots");
    this.streak++;
    this.data.bestStreak = Math.max(this.data.bestStreak || 0, this.streak);
  }
  onDeath() {
    this.add("deaths");
    this.streak = 0;
  }
  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    try { localStorage.setItem(this.key, JSON.stringify(this.data)); } catch {}
  }
  summary() {
    const d = this.data;
    const kd = d.deaths ? d.kills / d.deaths : d.kills;
    return {
      ...d,
      kd: kd.toFixed(2),
      hsPct: d.kills ? ((d.headshots / d.kills) * 100).toFixed(1) : "0.0",
      adr: d.spawns ? (d.damage / d.spawns).toFixed(1) : "0.0",
      accuracy: d.shots ? ((d.hits / d.shots) * 100).toFixed(1) : "0.0",
      playtime: `${Math.floor(d.playtimeSec / 3600)}h ${Math.floor((d.playtimeSec % 3600) / 60)}m`,
    };
  }
  reset() {
    this.data = blank();
    this.data.migrated = true;
    this.dirty = true;
    this.flush();
  }
}
