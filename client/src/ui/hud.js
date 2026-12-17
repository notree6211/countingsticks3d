// In-game HUD (crosshair, health, ammo, speed, kill feed, messages) in the same Starscape-style
// boxes as the menu: #0d0d0d panels, #595959 borders, Inconsolata.
import { WEAPONS } from "/shared/weapons.js";
import { drawCrosshair, loadCrosshair, saveCrosshair } from "./crosshair.js";

const CSS = `
#hud { position: fixed; inset: 0; pointer-events: none; z-index: 5; font-family: "Inconsolata", Consolas, monospace; color: #f2f2f2; }
#hud.hidden { display: none; }
.hud-box { position: absolute; background: rgba(13,13,13,0.72); border: 1px solid #595959; padding: 6px 10px; font-size: 15px; }
#hud-health { left: 462px; bottom: 10px; min-width: 120px; }
#hud-health .big, #hud-ammo .big { font-size: 26px; font-weight: 700; }
#hud-ammo { right: 10px; bottom: 10px; min-width: 160px; text-align: right; }
#hud-slots { right: 10px; bottom: 86px; display: flex; flex-direction: column; gap: 4px; align-items: flex-end; background: none; border: none; padding: 0; }
.hud-slot { background: rgba(13,13,13,0.55); border: 1px solid #595959; padding: 2px 8px; font-size: 13px; color: #9e9e9e; }
.hud-slot.active { color: #f2f2f2; border-color: #f2f2f2; }
#hud-info { left: 10px; top: 10px; font-size: 13px; line-height: 1.45; min-width: 210px; }
#hud-info .row { display: flex; justify-content: space-between; gap: 14px; }
#hud-info .k { color: #a8a8a8; }
#hud-info .v { font-variant-numeric: tabular-nums; }
#hud-killfeed { right: 10px; top: 10px; display: flex; flex-direction: column; gap: 4px; align-items: flex-end; background: none; border: none; padding: 0; }
.kf-line { background: rgba(13,13,13,0.72); border: 1px solid #595959; padding: 3px 8px; font-size: 13px; }
.kf-line.me { border-color: #ff4d4d; }
.kf-ct { color: #4285f4; } .kf-tr { color: #ffab40; }
#hud-center { left: 50%; top: 62%; transform: translateX(-50%); text-align: center; display: none; }
#hud-hint { left: 50%; top: 56%; transform: translateX(-50%); font-size: 13px; display: none; }
#crosshair { position: absolute; inset: 0; width: 100%; height: 100%; }
#hud-dmgflash { position: absolute; inset: 0; background: radial-gradient(ellipse at center, rgba(255,0,0,0) 45%, rgba(255,0,0,0.45) 100%); opacity: 0; transition: opacity 0.35s; }
#hud-dead { position: absolute; inset: 0; background: rgba(60,0,0,0.25); display: none; }
`;

export class Hud {
  constructor() {
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = document.createElement("div");
    this.root.id = "hud";
    this.root.className = "hidden";
    this.root.innerHTML = `
      <div id="hud-dmgflash"></div><div id="hud-dead"></div>
      <canvas id="crosshair"></canvas>
      <div id="hud-health" class="hud-box">HP <span class="big" id="hud-hp">100</span></div>
      <div id="hud-info" class="hud-box">
        <div class="row"><span class="k">pos</span><span class="v" id="hud-xyz">0 0 0</span></div>
        <div class="row"><span class="k">speed</span><span class="v"><span id="hud-spd">0</span> u/s</span></div>
        <div class="row"><span class="k">fps</span><span class="v" id="hud-fpsv">0</span></div>
        <div class="row"><span class="k">ping</span><span class="v" id="hud-ping">0 ms</span></div>
      </div>
      <div id="hud-ammo" class="hud-box"><div id="hud-wname">-</div><span class="big" id="hud-clip">-</span> / <span id="hud-reserve">-</span></div>
      <div id="hud-slots" class="hud-box"></div>
      <div id="hud-killfeed" class="hud-box"></div>
      <div id="hud-center" class="hud-box"></div>
      <div id="hud-hint" class="hud-box"></div>
`;
    document.body.appendChild(this.root);
    this.$ = (id) => this.root.querySelector(`#${id}`);
    this.crosshair = loadCrosshair();
    this.xhCanvas = this.$("crosshair");
    this.xhCtx = this.xhCanvas.getContext("2d");
    this.xhState = { spreadPx: 0, shotFeedback: 0, recoilOffset: [0, 0] };
    this.setInfoVisible(localStorage.getItem("cs3d_showinfo") !== "0");
    this.feed = [];
  }

  show(v) {
    this.root.classList.toggle("hidden", !v);
  }

  setInfoVisible(v) {
    this.$("hud-info").style.display = v ? "" : "none";
    localStorage.setItem("cs3d_showinfo", v ? "1" : "0");
  }

  setCrosshairModel(c) {
    this.crosshair = { ...c };
    saveCrosshair(this.crosshair);
  }

  drawCrosshair(visible) {
    const cv = this.xhCanvas;
    const w = window.innerWidth, h = window.innerHeight;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = this.xhCtx;
    ctx.clearRect(0, 0, w, h);
    if (!visible) return;
    const [rx, ry] = this.crosshair.followRecoil ? this.xhState.recoilOffset : [0, 0];
    drawCrosshair(ctx, this.crosshair, w / 2 + rx, h / 2 + ry, h, this.xhState);
  }

  update({ hp, alive, weapons, active, clip, reserve, reloading, speed, pos, ang, vel, fps, ping, spectating, deadUntil, hint }) {
    this.$("hud-hp").textContent = alive ? Math.max(0, hp | 0) : 0;
    this.$("hud-health").style.display = spectating ? "none" : "";
    this.$("hud-ammo").style.display = spectating || !active ? "none" : "";
    this.drawCrosshair(alive && !spectating);
    const w = WEAPONS[active];
    this.$("hud-wname").textContent = w ? w.name + (reloading ? " (reloading)" : "") : "-";
    this.$("hud-clip").textContent = w && w.type !== "knife" ? clip : "-";
    this.$("hud-reserve").textContent = w && w.type !== "knife" ? reserve : "-";
    this.$("hud-spd").textContent = Math.round(speed || 0);
    if (pos) this.$("hud-xyz").textContent = `${pos[0].toFixed(0)} ${pos[1].toFixed(0)} ${pos[2].toFixed(0)}`;
    this.$("hud-fpsv").textContent = Math.round(fps || 0);
    this.$("hud-ping").textContent = `${Math.round(ping || 0)} ms`;
    const slots = Object.entries(weapons || {}).sort((a, b) => a[0] - b[0]);
    const html = slots.map(([s, id]) => `<div class="hud-slot${id === active ? " active" : ""}">${s} ${WEAPONS[id]?.name || id}</div>`).join("");
    if (html !== this._slots) { this.$("hud-slots").innerHTML = html; this._slots = html; }
    const center = this.$("hud-center");
    let msg = "";
    if (spectating) msg = "SPECTATING — WASD fly, Space/Ctrl up/down, Shift slow · M: change team";
    else if (!alive && deadUntil) msg = `You died. Respawning in ${Math.max(0, (deadUntil - Date.now()) / 1000).toFixed(1)}s`;
    center.style.display = msg ? "block" : "none";
    center.textContent = msg;
    this.$("hud-dead").style.display = !alive && !spectating ? "block" : "none";
    const h = this.$("hud-hint");
    h.style.display = hint ? "block" : "none";
    if (hint) h.textContent = hint;
  }

  damageFlash() {
    const f = this.$("hud-dmgflash");
    f.style.transition = "none";
    f.style.opacity = "1";
    requestAnimationFrame(() => {
      f.style.transition = "opacity 0.5s";
      f.style.opacity = "0";
    });
  }

  killfeed({ killerName, killerTeam, victimName, victimTeam, weapon, hs, involvesMe }) {
    const el = document.createElement("div");
    el.className = `kf-line${involvesMe ? " me" : ""}`;
    const cls = (t) => (t === "CT" ? "kf-ct" : t === "TR" ? "kf-tr" : "");
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    const wname = WEAPONS[weapon]?.name || weapon;
    el.innerHTML = killerName
      ? `<span class="${cls(killerTeam)}">${esc(killerName)}</span> [${esc(wname)}${hs ? " ⌖" : ""}] <span class="${cls(victimTeam)}">${esc(victimName)}</span>`
      : `<span class="${cls(victimTeam)}">${esc(victimName)}</span> [${esc(wname)}]`;
    const feed = this.$("hud-killfeed");
    feed.appendChild(el);
    setTimeout(() => el.remove(), 7000);
    while (feed.children.length > 6) feed.firstChild.remove();
  }
}
