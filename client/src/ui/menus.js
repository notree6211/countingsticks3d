// Main-menu panels: stats, conventions, how to play, settings (game / keybinds / crosshair).
// Same look as the rest of the UI (Starscape style): #0d0d0d panels, #212121 boxes, #595959 borders.
import { STYLES, OUTLINES, DEFAULT_CROSSHAIR, drawCrosshair, decodeCrosshair, encodeCrosshair, crosshairToConVars } from "./crosshair.js";
import { DEFAULT_BINDS } from "../game/input.js";

const CSS = `
#menu-panel { position: fixed; top: 10px; left: 460px; width: min(780px, calc(100vw - 470px)); max-height: calc(100vh - 20px);
  background: #0d0d0d; border: 1px solid #595959; padding: 8px; z-index: 12; display: none; flex-direction: column; color: #f2f2f2; }
#menu-panel.visible { display: flex; }
.mp-top { background: #212121; border: 1px solid #595959; padding: 6px 10px; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; }
.mp-close { cursor: pointer; user-select: none; padding: 0 4px; }
.mp-tabs { display: flex; gap: 6px; margin-bottom: 8px; }
.mp-tab { background: #212121; border: 1px solid #595959; padding: 5px 12px; cursor: pointer; user-select: none; }
.mp-tab.active { background: #e6e6e6; color: #111; }
.mp-body { overflow-y: auto; min-height: 0; flex: 1; }
.mp-body p, .mp-body li { line-height: 1.45; color: #e6e6e6; }
.mp-body h4 { margin: 10px 0 4px; font-size: 14px; color: #f2f2f2; background: #212121; border: 1px solid #595959; padding: 4px 8px; font-weight: 600; }
.mp-body ul { margin: 4px 0 8px 0; padding-left: 20px; }
.mp-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.mp-stat { background: #212121; border: 1px solid #595959; padding: 8px; }
.mp-stat .l { color: #a8a8a8; font-size: 12px; }
.mp-stat .v { font-size: 20px; font-weight: 700; margin-top: 2px; }
.mp-row { display: grid; grid-template-columns: 210px 1fr 70px; gap: 8px; align-items: center; margin-bottom: 5px; }
.mp-row label { color: #e6e6e6; }
.mp-row input[type=range] { width: 100%; accent-color: #e6e6e6; }
.mp-in, .mp-sel { background: #212121; color: #f2f2f2; border: 1px solid #595959; padding: 3px 6px; font-family: inherit; font-size: 13px; width: 100%; box-sizing: border-box; }
.mp-btn { background: #212121; color: #f2f2f2; border: 1px solid #595959; padding: 5px 10px; cursor: pointer; font-family: inherit; font-size: 13px; }
.mp-btn:hover, .mp-tab:hover { border-color: #f2f2f2; }
.kb-table { width: 100%; border-collapse: separate; border-spacing: 3px; }
.kb-table th { text-align: left; color: #a8a8a8; font-weight: 400; font-size: 12px; padding: 2px 4px; }
.kb-table td { background: #212121; border: 1px solid #595959; padding: 3px 6px; font-size: 13px; }
.kb-table td.kb-cat { background: #0d0d0d; border: none; color: #a8a8a8; padding-top: 8px; }
.kb-cell { cursor: pointer; min-width: 90px; text-align: center; }
.kb-cell:hover { border-color: #f2f2f2 !important; }
.kb-cell.capturing { background: #e6e6e6 !important; color: #111; }
.kb-cell.empty { color: #595959; }
.kb-cell.fixed { cursor: default; color: #9e9e9e; }
.kb-note { color: #a8a8a8; font-size: 12px; margin: 4px 0 8px; }
.xh-wrap { display: grid; grid-template-columns: 1fr 300px; gap: 10px; }
#xh-preview { width: 300px; height: 220px; border: 1px solid #595959; display: block;
  background: linear-gradient(180deg, #9fb7cc 0%, #c9b28e 46%, #8b7355 47%, #6f5a43 100%); }
.xh-code { width: 100%; box-sizing: border-box; background: #212121; color: #f2f2f2; border: 1px solid #595959; padding: 4px 6px; font-family: inherit; font-size: 12px; }
.xh-cvars { width: 100%; height: 120px; box-sizing: border-box; background: #212121; color: #cfcfcf; border: 1px solid #595959; font-family: inherit; font-size: 11px; resize: vertical; }
.xh-msg { font-size: 12px; min-height: 16px; color: #a8a8a8; margin-top: 4px; }
`;

export const ACTIONS = [
  ["Movement", "Move forward", "+forward"],
  ["Movement", "Move back", "+back"],
  ["Movement", "Strafe left", "+moveleft"],
  ["Movement", "Strafe right", "+moveright"],
  ["Movement", "Jump", "+jump"],
  ["Movement", "Duck", "+duck"],
  ["Movement", "Walk", "+speed"],
  ["Combat", "Fire", "+attack"],
  ["Combat", "Secondary attack / knife stab", "+attack2"],
  ["Combat", "Reload", "+reload"],
  ["Combat", "Use / pick up weapon", "+use"],
  ["Combat", "Primary weapon", "slot1"],
  ["Combat", "Secondary weapon", "slot2"],
  ["Combat", "Knife", "slot3"],
  ["Combat", "Last weapon used", "lastinv"],
  ["Combat", "Drop weapon", "drop"],
];
const FIXED = [
  ["Interface (fixed)", "Scoreboard", "Tab"],
  ["Interface (fixed)", "All chat", "Y"],
  ["Interface (fixed)", "Team chat", "U"],
  ["Interface (fixed)", "Change team", "M"],
  ["Interface (fixed)", "Console", "`"],
  ["Interface (fixed)", "Menu / release mouse", "Esc"],
];
const SLOTS = 4;

const prettyKey = (k) => {
  if (!k) return "";
  if (k.startsWith("Key")) return k.slice(3);
  if (k.startsWith("Digit")) return k.slice(5);
  if (k.startsWith("Numpad")) return "Num " + k.slice(6);
  const map = { MOUSE1: "Mouse 1", MOUSE2: "Mouse 2", MOUSE3: "Mouse 3", MOUSE4: "Mouse 4", MOUSE5: "Mouse 5", MWHEELUP: "Wheel up", MWHEELDOWN: "Wheel down",
    ControlLeft: "L Ctrl", ControlRight: "R Ctrl", ShiftLeft: "L Shift", ShiftRight: "R Shift", AltLeft: "L Alt", AltRight: "R Alt", Space: "Space",
    ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", CapsLock: "Caps" };
  return map[k] || k;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export class MenuPanels {
  constructor({ game, stats }) {
    this.game = game;
    this.stats = stats;
    const st = document.createElement("style");
    st.textContent = CSS;
    document.head.appendChild(st);
    this.el = document.createElement("div");
    this.el.id = "menu-panel";
    document.body.appendChild(this.el);
    this.capture = null;
    window.addEventListener("keydown", (e) => {
      if (this.capture) return this.onCapture(e, e.code, e);
      if (e.key === "Escape" && this.el.classList.contains("visible") && !document.pointerLockElement) this.close();
    }, true);
    window.addEventListener("mousedown", (e) => { if (this.capture && !e.target.closest?.(".kb-cell.capturing")) this.onCapture(e, `MOUSE${e.button + 1}`, e); }, true);
    window.addEventListener("wheel", (e) => { if (this.capture) this.onCapture(e, e.deltaY > 0 ? "MWHEELDOWN" : "MWHEELUP", e); }, { capture: true, passive: false });
  }

  get visible() { return this.el.classList.contains("visible"); }
  close() { this.el.classList.remove("visible"); this.capture = null; }

  frame(title, tabs, active, body) {
    this.el.innerHTML = `<div class="mp-top"><span>${esc(title)}</span><span class="mp-close" data-close>[x]</span></div>
      ${tabs ? `<div class="mp-tabs">${tabs.map(([k, n]) => `<div class="mp-tab${k === active ? " active" : ""}" data-tab="${k}">${esc(n)}</div>`).join("")}</div>` : ""}
      <div class="mp-body">${body}</div>`;
    this.el.classList.add("visible");
    this.el.querySelector("[data-close]").onclick = () => this.close();
    for (const t of this.el.querySelectorAll("[data-tab]")) t.onclick = () => this.openSettings(t.dataset.tab);
    return this.el.querySelector(".mp-body");
  }

  // -------------------------------------------------------------- stats
  openStats() {
    const s = this.stats.summary();
    const cell = (l, v) => `<div class="mp-stat"><div class="l">${l}</div><div class="v">${v}</div></div>`;
    const body = this.frame("STATS — lifetime (this browser)", null, null, `
      <div class="mp-grid">
        ${cell("K/D", s.kd)}${cell("Kills", s.kills)}${cell("Deaths", s.deaths)}${cell("Headshot %", s.hsPct + "%")}
        ${cell("ADR (dmg / life)", s.adr)}${cell("Damage", s.damage)}${cell("Accuracy", s.accuracy + "%")}${cell("Best streak", s.bestStreak)}
        ${cell("Lives", s.spawns)}${cell("Shots fired", s.shots)}${cell("Hits", s.hits)}${cell("Time alive", s.playtime)}
      </div>
      <p class="kb-note">Stats are saved in this browser under your player id (${esc(this.game.playerId)}). Clearing site data resets them.</p>
      <button class="mp-btn" data-reset>Reset stats</button>`);
    body.querySelector("[data-reset]").onclick = () => {
      if (confirm("Reset all lifetime stats for this browser?")) { this.stats.reset(); this.openStats(); }
    };
  }

  // -------------------------------------------------------------- conventions
  openConventions() {
    this.frame("CONVENTIONS — how to be a good teammate", null, null, `
      <h4>Do</h4><ul>
        <li>If you have the bomb, go plant it — the bomb is the T side's win condition. Don't hold it in spawn or lurk with it.</li>
        <li>Call out what you see: enemy count, location (use callouts like "long", "B tunnels", "mid doors") and HP if you hit someone ("one hit, 27 left").</li>
        <li>Trade your teammates: when a teammate peeks, be close enough to swing and kill whoever kills them.</li>
        <li>Stop before you shoot (counter-strafe) — moving shots are inaccurate in CS.</li>
        <li>Stay alive when the round is lost to keep your weapon for the next round (save).</li>
        <li>Drop a weapon for a teammate who can't afford one (G).</li>
        <li>Play your position — if you're the only one on a site as CT, hold it and call for rotates.</li>
        <li>Say "nice try" and move on. Tilted teams lose rounds.</li>
      </ul>
      <h4>Don't</h4><ul>
        <li>Don't steal aces — if a teammate has 4 kills and is in a 1v1, let them finish unless the round is at risk.</li>
        <li>Don't bait — don't hide behind a teammate and let them die so you can get the kill. Peek together.</li>
        <li>Don't steal weapons that a teammate dropped for someone else, and don't grab a teammate's AWP/rifle off the floor.</li>
        <li>Don't flash or block your teammates, and don't stand in doorways or on top of teammates.</li>
        <li>Don't run around making noise when your team is trying to listen (walk with Shift).</li>
        <li>Don't spam chat or mic during a clutch — let the last player alive concentrate.</li>
        <li>Don't rush alone without telling anyone, and don't go AFK.</li>
        <li>No cheats, no exploits, no griefing. Team damage is a no.</li>
      </ul>`);
  }

  // -------------------------------------------------------------- how to play
  openHowToPlay() {
    this.frame("HOW TO PLAY — Counter-Strike in 2 minutes", null, null, `
      <h4>The goal</h4>
      <p>Two teams: <b style="color:#ffab40">Terrorists (T)</b> and <b style="color:#4285f4">Counter-Terrorists (CT)</b>. In a normal CS round the T side tries to
      plant the bomb on one of two bomb sites (A or B) and protect it until it explodes. The CT side tries to stop the plant —
      or defuse the bomb after it's planted. A team also wins the round by killing everyone on the other team.
      Each player only has one life per round, so every fight matters.</p>
      <p><i>Right now this server runs a deathmatch-style warm-up: you respawn 3 seconds after dying. Rounds, the bomb and the economy come later.</i></p>
      <h4>The map: de_dust2</h4>
      <p>T spawn is at the bottom, CT spawn at the top. <b>A site</b> is top-right (reached through "long A" or "short / catwalk"),
      <b>B site</b> is top-left (reached through "B tunnels"). <b>Mid</b> connects everything — "mid doors" lead to CT spawn and B.</p>
      <h4>Moving & shooting (what makes CS different)</h4><ul>
        <li>Guns are only accurate when you're standing still (or moving very slowly). Tap the opposite movement key to stop instantly before you shoot ("counter-strafing").</li>
        <li>Rifles kick up and then sideways when you hold the trigger — short bursts or tapping are more accurate. Pull your mouse down against the spray.</li>
        <li>Headshots do 4× damage: an AK headshot kills in one hit. Aim at head height.</li>
        <li>Crouching (Ctrl) makes you more accurate but slow. Walking (Shift) is silent and slow. Jumping makes you very inaccurate.</li>
        <li>Your knife (3) lets you run fastest (250 u/s). The AK slows you to 215.</li>
        <li>Bunny hopping: jump again exactly when you land (scroll wheel is bound to jump) and strafe with A/D while turning the mouse to keep speed.</li>
      </ul>
      <h4>Controls</h4>
      <p>WASD move · Space / mouse wheel jump · Ctrl or C duck · Shift walk · Mouse 1 shoot · Mouse 2 knife stab · R reload · 1/2/3 weapons · Q last weapon ·
      G drop · E pick up · Tab scoreboard · Y chat · U team chat · M change team · \` console · Esc menu. Everything can be rebound in Settings → Keybinds.</p>`);
  }

  // -------------------------------------------------------------- settings
  openSettings(tab = this.lastTab || "game") {
    this.lastTab = tab;
    this.capture = null;
    const tabs = [["game", "Game"], ["keybinds", "Keybinds"], ["crosshair", "Crosshair"]];
    if (tab === "keybinds") return this.renderKeybinds(this.frame("SETTINGS", tabs, tab, ""));
    if (tab === "crosshair") return this.renderCrosshair(this.frame("SETTINGS", tabs, tab, ""));
    return this.renderGame(this.frame("SETTINGS", tabs, tab, ""));
  }

  renderGame(body) {
    const g = this.game;
    const rows = [
      ["sensitivity", "Sensitivity (same as CS2)", 0.05, 10, 0.01],
      ["m_yaw", "m_yaw", 0.005, 0.05, 0.001],
      ["fov_cs", "FOV (4:3 horizontal, CS = 90)", 70, 120, 1],
      ["viewmodel_fov", "viewmodel_fov", 54, 68, 1],
      ["viewmodel_offset_x", "viewmodel_offset_x", -2.5, 2.5, 0.1],
      ["viewmodel_offset_y", "viewmodel_offset_y", -2, 2, 0.1],
      ["viewmodel_offset_z", "viewmodel_offset_z", -2, 2, 0.1],
      ["volume", "Volume", 0, 1, 0.01],
    ];
    body.innerHTML = rows.map(([k, label, min, max, step]) => `
      <div class="mp-row"><label>${label}</label><input type="range" min="${min}" max="${max}" step="${step}" value="${g.cvars[k]}" data-cv="${k}" />
      <input class="mp-in" data-cvn="${k}" value="${g.cvars[k]}" /></div>`).join("") + `
      <div class="mp-row"><label>Shadows</label><select class="mp-sel" data-toggle="r_shadows"><option value="1">On</option><option value="0">Off</option></select><span></span></div>
      <div class="mp-row"><label>Info box (pos / speed / fps / ping)</label><select class="mp-sel" data-toggle="cl_showinfo"><option value="1">On</option><option value="0">Off</option></select><span></span></div>
      <p class="kb-note">Mouse input is raw (unaccelerated) when your browser supports it, so your CS2 sensitivity feels the same here.
      Every setting is also a console command (\` then type help).</p>`;
    const set = (k, v) => {
      g.runCommand(`${k} ${v}`);
      body.querySelector(`[data-cv="${k}"]`).value = g.cvars[k];
      body.querySelector(`[data-cvn="${k}"]`).value = g.cvars[k];
    };
    for (const r of body.querySelectorAll("[data-cv]")) r.oninput = () => set(r.dataset.cv, r.value);
    for (const r of body.querySelectorAll("[data-cvn]")) r.onchange = () => set(r.dataset.cvn, r.value);
    const sh = body.querySelector('[data-toggle="r_shadows"]');
    sh.value = String(g.cvars.r_shadows ? 1 : 0);
    sh.onchange = () => g.runCommand(`r_shadows ${sh.value}`);
    const inf = body.querySelector('[data-toggle="cl_showinfo"]');
    inf.value = localStorage.getItem("cs3d_showinfo") === "0" ? "0" : "1";
    inf.onchange = () => g.runCommand(`cl_showinfo ${inf.value}`);
  }

  keysFor(cmd) {
    return Object.entries(this.game.input.binds).filter(([, c]) => c === cmd).map(([k]) => k);
  }

  renderKeybinds(body) {
    const cats = [...new Set(ACTIONS.map((a) => a[0]))];
    let html = `<p class="kb-note">Click a cell, then press a key, mouse button or scroll the wheel. Esc cancels, Delete/Backspace clears.
      Each action can have up to ${SLOTS} keys. A key can only do one thing — binding it moves it from its old action.</p>
      <table class="kb-table"><tr><th>Action</th>${Array.from({ length: SLOTS }, (_, i) => `<th>Key ${i + 1}</th>`).join("")}</tr>`;
    for (const cat of cats) {
      html += `<tr><td class="kb-cat" colspan="${SLOTS + 1}">${cat}</td></tr>`;
      for (const [, label, cmd] of ACTIONS.filter((a) => a[0] === cat)) {
        const keys = this.keysFor(cmd);
        html += `<tr><td>${esc(label)}</td>${Array.from({ length: SLOTS }, (_, i) => {
          const k = keys[i];
          return `<td class="kb-cell${k ? "" : " empty"}" data-cmd="${cmd}" data-key="${k || ""}">${k ? esc(prettyKey(k)) : "—"}</td>`;
        }).join("")}</tr>`;
      }
    }
    html += `<tr><td class="kb-cat" colspan="${SLOTS + 1}">Interface (fixed)</td></tr>`;
    for (const [, label, key] of FIXED) html += `<tr><td>${label}</td><td class="kb-cell fixed">${key}</td>${"<td class='kb-cell fixed'></td>".repeat(SLOTS - 1)}</tr>`;
    html += `</table><div style="margin-top:8px;display:flex;gap:6px"><button class="mp-btn" data-defaults>Reset to defaults</button><span class="xh-msg" data-msg></span></div>`;
    body.innerHTML = html;
    for (const cell of body.querySelectorAll(".kb-cell[data-cmd]")) {
      cell.onclick = (e) => {
        e.stopPropagation();
        for (const c of body.querySelectorAll(".capturing")) c.classList.remove("capturing");
        cell.classList.add("capturing");
        cell.textContent = "press a key…";
        this.capture = { cmd: cell.dataset.cmd, oldKey: cell.dataset.key || null, body };
      };
    }
    body.querySelector("[data-defaults]").onclick = () => {
      const inp = this.game.input;
      inp.binds = { ...DEFAULT_BINDS };
      try { localStorage.setItem("cs3d_binds", JSON.stringify(inp.binds)); } catch {}
      this.renderKeybinds(body);
    };
  }

  onCapture(e, key, ev) {
    ev.preventDefault();
    ev.stopPropagation();
    const { cmd, oldKey, body } = this.capture;
    this.capture = null;
    const inp = this.game.input;
    let msg = "";
    if (key === "Escape") return this.renderKeybinds(body);
    if (key === "Delete" || key === "Backspace") {
      if (oldKey) delete inp.binds[oldKey];
    } else if (key === "Backquote" || key === "Tab") {
      msg = `${prettyKey(key)} is reserved for the interface`;
    } else {
      if (inp.binds[key] && inp.binds[key] !== cmd) {
        const from = ACTIONS.find((a) => a[2] === inp.binds[key]);
        msg = `${prettyKey(key)} moved from "${from ? from[1] : inp.binds[key]}"`;
      }
      if (oldKey) delete inp.binds[oldKey];
      inp.binds[key] = cmd;
    }
    try { localStorage.setItem("cs3d_binds", JSON.stringify(inp.binds)); } catch {}
    this.renderKeybinds(body);
    if (msg) body.querySelector("[data-msg]").textContent = msg;
  }

  // -------------------------------------------------------------- crosshair editor (CS2)
  renderCrosshair(body) {
    const hud = this.game.hud;
    const c = { ...hud.crosshair };
    const num = (k, label, min, max, step = 1) => `<div class="mp-row"><label>${label}</label><input type="range" min="${min}" max="${max}" step="${step}" data-k="${k}" value="${c[k]}" /><input class="mp-in" data-kn="${k}" value="${c[k]}" /></div>`;
    const bool = (k, label) => `<div class="mp-row"><label>${label}</label><select class="mp-sel" data-b="${k}"><option value="0">Off</option><option value="1">On</option></select><span></span></div>`;
    body.innerHTML = `<div class="xh-wrap"><div>
      <div class="mp-row"><label>Crosshair style</label><select class="mp-sel" data-sel="style">${STYLES.map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select><span></span></div>
      ${bool("centerDotEnabled", "Center dot")}
      ${num("length", "Length (px)", 0, 50)}
      ${num("thickness", "Thickness (px)", 0, 32)}
      ${num("gap", "Gap (px)", -20, 50)}
      <div class="mp-row"><label>Outline</label><select class="mp-sel" data-sel="outlineMode">${OUTLINES.map((s, i) => `<option value="${i}">${s}</option>`).join("")}</select><span></span></div>
      ${num("red", "Red", 0, 255)}${num("green", "Green", 0, 255)}${num("blue", "Blue", 0, 255)}${num("alpha", "Opacity", 0, 255)}
      ${num("outlineRed", "Outline red", 0, 255)}${num("outlineGreen", "Outline green", 0, 255)}${num("outlineBlue", "Outline blue", 0, 255)}${num("outlineAlpha", "Outline opacity", 0, 255)}
      ${num("screenHeight", "Screen height (px)", 240, 2160)}
      ${bool("tStyleEnabled", "T style")}
      ${bool("followRecoil", "Follow recoil")}
      ${bool("scopeDotUseCrosshairColor", "Use crosshair color for scope dot")}
      ${num("scopeDotScale", "Scope dot scale", 0.1, 2, 0.01)}
      ${num("splitDistance", "Split distance", 0, 127)}
      ${num("innerSplitAlpha", "Inner split alpha", 0, 1, 0.01)}
      ${num("outerSplitAlpha", "Outer split alpha", 0.3, 1, 0.01)}
      ${num("splitSizeRatio", "Split size ratio", 0, 1, 0.01)}
      ${num("dynamicSpreadLimit", "Dynamic spread limit", 0, 255)}
      </div><div>
        <canvas id="xh-preview" width="300" height="220"></canvas>
        <div class="xh-msg">Preview (dynamic styles open up as if moving)</div>
        <h4>Import</h4>
        <input class="xh-code" data-import placeholder="Paste a CS2 code (CS…) or CSGO-xxxxx-xxxxx-… " />
        <div style="display:flex;gap:6px;margin-top:6px"><button class="mp-btn" data-doimport>Import</button><button class="mp-btn" data-default>Default</button><button class="mp-btn" data-random>Random</button></div>
        <div class="xh-msg" data-xmsg></div>
        <h4>Export</h4>
        <input class="xh-code" data-export readonly />
        <div style="display:flex;gap:6px;margin-top:6px"><button class="mp-btn" data-copy>Copy code</button><button class="mp-btn" data-copycv>Copy console cvars</button></div>
        <textarea class="xh-cvars" data-cvars readonly></textarea>
      </div></div>`;
    const q = (s) => body.querySelector(s);
    const preview = q("#xh-preview");
    let t0 = performance.now();
    const apply = (next, { from } = {}) => {
      Object.assign(c, next);
      hud.setCrosshairModel(c);
      for (const r of body.querySelectorAll("[data-k]")) if (r !== from) r.value = c[r.dataset.k];
      for (const r of body.querySelectorAll("[data-kn]")) if (r !== from) r.value = c[r.dataset.kn];
      for (const r of body.querySelectorAll("[data-b]")) r.value = c[r.dataset.b] ? "1" : "0";
      for (const r of body.querySelectorAll("[data-sel]")) r.value = String(c[r.dataset.sel]);
      q("[data-export]").value = encodeCrosshair(c);
      q("[data-cvars]").value = crosshairToConVars(c);
    };
    const draw = () => {
      if (!body.isConnected) return;
      const ctx = preview.getContext("2d");
      ctx.clearRect(0, 0, 300, 220);
      const tt = (performance.now() - t0) / 1000;
      // scale like a 1080p screen cropped to the preview
      drawCrosshair(ctx, c, 150, 110, 1080, { spreadPx: (Math.sin(tt * 2) * 0.5 + 0.5) * 18, shotFeedback: Math.max(0, 1 - (tt % 0.6) / 0.15) });
      requestAnimationFrame(draw);
    };
    for (const r of body.querySelectorAll("[data-k]")) r.oninput = () => apply({ [r.dataset.k]: +r.value }, { from: r });
    for (const r of body.querySelectorAll("[data-kn]")) r.onchange = () => { const v = parseFloat(r.value); if (Number.isFinite(v)) apply({ [r.dataset.kn]: v }); };
    for (const r of body.querySelectorAll("[data-b]")) r.onchange = () => apply({ [r.dataset.b]: r.value === "1" });
    for (const r of body.querySelectorAll("[data-sel]")) r.onchange = () => apply({ [r.dataset.sel]: +r.value });
    q("[data-doimport]").onclick = () => {
      try {
        apply(decodeCrosshair(q("[data-import]").value));
        q("[data-xmsg]").textContent = "Imported.";
      } catch (e) { q("[data-xmsg]").textContent = e.message; }
    };
    q("[data-default]").onclick = () => apply({ ...DEFAULT_CROSSHAIR });
    q("[data-random]").onclick = () => apply({
      style: [2, 4, 4, 4, 5][Math.floor(Math.random() * 5)], length: 1 + Math.floor(Math.random() * 8), thickness: 1 + Math.floor(Math.random() * 3),
      gap: Math.floor(Math.random() * 6) - 1, red: Math.floor(Math.random() * 256), green: Math.floor(Math.random() * 256), blue: Math.floor(Math.random() * 256),
      outlineMode: Math.floor(Math.random() * 3), centerDotEnabled: Math.random() < 0.3, tStyleEnabled: Math.random() < 0.15,
    });
    const copy = (text, what) => {
      navigator.clipboard?.writeText(text).then(() => (q("[data-xmsg]").textContent = `${what} copied`), () => (q("[data-xmsg]").textContent = "Clipboard blocked — select and copy manually"));
    };
    q("[data-copy]").onclick = () => copy(q("[data-export]").value, "Code");
    q("[data-copycv]").onclick = () => copy(q("[data-cvars]").value, "Cvars");
    apply({});
    draw();
    this.game.onCrosshairChanged = () => { if (body.isConnected) this.renderCrosshair(body); };
  }
}
