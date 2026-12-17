// CS2 crosshair model, renderer and share codes.
// Share-code format ported from akiver/csgo-sharecode (MIT, (c) 2017-present AkiVer):
//   - "CS" + 44 chars  => cs2-v1 (CS2 since 30/09/2026, pixel based)
//   - "CSGO-xxxxx-..." => legacy v1 (CS:GO units), v3/v4 (pixel based)
// Everything is converted into the cs2-v1 model internally.

const DICTIONARY = "ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789";
const DICT_LEN = BigInt(DICTIONARY.length);
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const int8 = (n) => (n << 24) >> 24;

export const STYLES = [
  "Dynamic Cross",
  "Dynamic Circle",
  "Dynamic Cross (Classic)",
  "Static Circle",
  "Static Cross",
  "Static Cross (Shot Feedback)",
  "Dot Only",
  "Dynamic Quadrant",
  "Static Square",
  "Static Quadrant",
];
export const OUTLINES = ["None", "Full", "Half"];

export const DEFAULT_CROSSHAIR = {
  style: 4,
  followRecoil: false,
  centerDotEnabled: false,
  tStyleEnabled: false,
  outlineMode: 0,
  red: 0,
  green: 255,
  blue: 0,
  alpha: 255,
  outlineRed: 0,
  outlineGreen: 0,
  outlineBlue: 0,
  outlineAlpha: 255,
  gap: 2,
  length: 4,
  thickness: 1,
  dynamicSpreadLimit: 255,
  splitDistance: 3,
  innerSplitAlpha: 0,
  outerSplitAlpha: 1,
  splitSizeRatio: 1,
  screenHeight: 1080,
  scopeDotScale: 1,
  scopeDotUseCrosshairColor: false,
};

// ---------------------------------------------------------------- base57 helpers
function charsToBytes(chars, byteLength) {
  let big = 0n;
  for (const c of [...chars].reverse()) {
    const i = DICTIONARY.indexOf(c);
    if (i < 0) throw new Error("Invalid crosshair code");
    big = big * DICT_LEN + BigInt(i);
  }
  const hex = big.toString(16).padStart(byteLength * 2, "0");
  if (hex.length > byteLength * 2) throw new Error("Invalid crosshair code");
  const out = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function bytesToChars(bytes, charCount) {
  let total = BigInt("0x" + bytes.map((b) => (b & 0xff).toString(16).padStart(2, "0")).join(""));
  let s = "";
  for (let i = 0; i < charCount; i++) {
    s += DICTIONARY[Number(total % DICT_LEN)];
    total /= DICT_LEN;
  }
  return s;
}

function checkSum(bytes) {
  if (bytes[0] !== sum(bytes.slice(1)) % 256) throw new Error("Crosshair code checksum mismatch");
}

// ---------------------------------------------------------------- decode
export function decodeCrosshair(codeRaw) {
  const code = String(codeRaw || "").trim();
  if (new RegExp(`^CS[${DICTIONARY}]{44}$`).test(code)) {
    const b = charsToBytes(code.slice(2), 32);
    checkSum(b);
    if (b[1] !== 1) throw new Error("Unsupported CS2 crosshair version");
    const screenHeight = b[2] | (b[3] << 8);
    const bits = b[18] | (b[19] << 8) | (b[20] << 16) | (b[21] << 24);
    return {
      style: Math.min(b[4] & 0x1f, 9),
      followRecoil: (b[4] & 0x20) !== 0,
      centerDotEnabled: (b[4] & 0x40) !== 0,
      tStyleEnabled: (b[4] & 0x80) !== 0,
      outlineMode: Math.min(b[13] >>> 6, 2),
      red: b[5], green: b[6], blue: b[7], alpha: b[8],
      outlineRed: b[9], outlineGreen: b[10], outlineBlue: b[11], outlineAlpha: b[12],
      gap: clamp(((b[14] | (b[15] << 8)) << 16) >> 16, -3840, 3840),
      length: b[16],
      thickness: Math.min(b[13] & 0x3f, 32),
      dynamicSpreadLimit: b[17],
      splitDistance: bits & 0x7f,
      innerSplitAlpha: Math.min((bits >> 7) & 0x7f, 100) / 100,
      outerSplitAlpha: (Math.min((bits >> 14) & 0x7f, 70) + 30) / 100,
      splitSizeRatio: Math.min((bits >> 21) & 0x7f, 100) / 100,
      screenHeight: Math.max(screenHeight || 1080, 240),
      scopeDotScale: Math.min((b[22] + 10) / 100, 2),
      scopeDotUseCrosshairColor: ((bits >>> 28) & 1) === 1,
    };
  }
  if (new RegExp(`^CSGO(-?[${DICTIONARY}]{5}){5}$`).test(code)) {
    const b = charsToBytes(code.replace(/CSGO|-/g, ""), 18);
    checkSum(b);
    if (b[1] === 1) return legacyV1ToModel(b);
    if (b[1] === 3 || b[1] === 4) {
      const bits = b[10] | (b[11] << 8) | (b[12] << 16) | (b[13] << 24);
      return {
        ...DEFAULT_CROSSHAIR,
        style: Math.min(b[2] & 0xf, 9),
        followRecoil: (b[2] & 0x10) !== 0,
        centerDotEnabled: (b[2] & 0x40) !== 0,
        tStyleEnabled: (b[2] & 0x80) !== 0,
        outlineMode: b[1] === 4 ? (b[13] >> 4) & 3 : (b[2] & 0x20) ? 1 : 0,
        red: b[3], green: b[4], blue: b[5], alpha: b[6],
        gap: b[7],
        length: b[8],
        dynamicSpreadLimit: b[9],
        splitDistance: bits & 0x7f,
        innerSplitAlpha: ((bits >> 7) & 0x1f) / 20,
        outerSplitAlpha: (((bits >> 12) & 0xf) + 6) / 20,
        splitSizeRatio: ((bits >> 16) & 0x7f) / 100,
        thickness: (bits >> 23) & 0x1f,
        screenHeight: Math.max(b[14] | (b[15] << 8) || 1080, 240),
      };
    }
    throw new Error("Unsupported crosshair code version");
  }
  throw new Error("Not a crosshair share code (expected CS… or CSGO-xxxxx-…)");
}

// CS:GO-era codes use "units" relative to a 480px-high screen; convert to pixels at 1080p.
function legacyV1ToModel(b) {
  const COLORS = [[255, 0, 0], [0, 255, 0], [255, 255, 0], [0, 0, 255], [0, 255, 255]];
  const colorIdx = b[10] & 7;
  const [r, g, bl] = colorIdx === 5 ? [b[4], b[5], b[6]] : COLORS[colorIdx] || [b[4], b[5], b[6]];
  const k = 1080 / 480;
  const thickness = b[12] / 10, length = b[14] / 10, gap = int8(b[2]) / 10;
  const alphaEnabled = ((b[13] >> 4) & 4) === 4;
  const legacyStyle = (b[13] & 0xf) >> 1; // 0 default,1 default static,2 classic,3 classic dynamic,4 classic static,5 legacy
  return {
    ...DEFAULT_CROSSHAIR,
    style: legacyStyle === 4 || legacyStyle === 1 ? 4 : legacyStyle === 5 ? 5 : 2,
    centerDotEnabled: ((b[13] >> 4) & 1) === 1,
    tStyleEnabled: ((b[13] >> 4) & 8) === 8,
    followRecoil: ((b[8] >> 4) & 8) === 8,
    outlineMode: (b[10] & 8) === 8 ? 1 : 0,
    red: r, green: g, blue: bl,
    alpha: alphaEnabled ? b[7] : 255,
    thickness: Math.max(1, Math.round(thickness * k)),
    length: Math.max(0, Math.round(length * k)),
    gap: Math.round((gap + 5) * k) - 2, // CS:GO gap 0 ~ a few px of real gap
    splitDistance: b[8] & 7,
    innerSplitAlpha: (b[10] >> 4) / 10,
    outerSplitAlpha: Math.max(0.3, (b[11] & 0xf) / 10),
    splitSizeRatio: (b[11] >> 4) / 10,
    screenHeight: 1080,
  };
}

// ---------------------------------------------------------------- encode (always cs2-v1)
export function encodeCrosshair(c) {
  const inner = Math.round(clamp(c.innerSplitAlpha, 0, 1) * 100);
  const outer = Math.round(clamp(c.outerSplitAlpha, 0.3, 1) * 100) - 30;
  const ratio = Math.round(clamp(c.splitSizeRatio, 0, 1) * 100);
  const bits = clamp(c.splitDistance | 0, 0, 127) | (inner << 7) | (outer << 14) | (ratio << 21) | (Number(!!c.scopeDotUseCrosshairColor) << 28);
  const sh = clamp(c.screenHeight | 0, 0, 65535);
  const sds = Math.round(clamp(c.scopeDotScale, 0.1, 2) * 100) - 10;
  const b = new Array(32).fill(0);
  b[1] = 1;
  b[2] = sh & 0xff;
  b[3] = sh >> 8;
  b[4] = clamp(c.style | 0, 0, 9) | (Number(!!c.followRecoil) << 5) | (Number(!!c.centerDotEnabled) << 6) | (Number(!!c.tStyleEnabled) << 7);
  b[5] = clamp(c.red | 0, 0, 255); b[6] = clamp(c.green | 0, 0, 255); b[7] = clamp(c.blue | 0, 0, 255); b[8] = clamp(c.alpha | 0, 0, 255);
  b[9] = clamp(c.outlineRed | 0, 0, 255); b[10] = clamp(c.outlineGreen | 0, 0, 255); b[11] = clamp(c.outlineBlue | 0, 0, 255); b[12] = clamp(c.outlineAlpha | 0, 0, 255);
  b[13] = clamp(c.thickness | 0, 0, 32) | (clamp(c.outlineMode | 0, 0, 2) << 6);
  const gap = clamp(Math.round(c.gap), -3840, 3840);
  b[14] = gap & 0xff;
  b[15] = (gap >> 8) & 0xff;
  b[16] = clamp(c.length | 0, 0, 255);
  b[17] = clamp(c.dynamicSpreadLimit | 0, 0, 255);
  b[18] = bits & 0xff; b[19] = (bits >> 8) & 0xff; b[20] = (bits >> 16) & 0xff; b[21] = (bits >>> 24) & 0xff;
  b[22] = sds;
  b[0] = sum(b) & 0xff;
  return "CS" + bytesToChars(b, 44);
}

export function crosshairToConVars(c) {
  return [
    `cl_crosshairstyle "${c.style}"`, `cl_crosshair_length "${c.length}"`, `cl_crosshair_thickness "${c.thickness}"`,
    `cl_crosshair_gap "${c.gap}"`, `cl_crosshair_drawoutline "${c.outlineMode}"`,
    `cl_crosshaircolor_r "${c.red}"`, `cl_crosshaircolor_g "${c.green}"`, `cl_crosshaircolor_b "${c.blue}"`, `cl_crosshaircolor_a "${c.alpha}"`,
    `cl_crosshairoutline_r "${c.outlineRed}"`, `cl_crosshairoutline_g "${c.outlineGreen}"`, `cl_crosshairoutline_b "${c.outlineBlue}"`, `cl_crosshairoutline_a "${c.outlineAlpha}"`,
    `cl_crosshairdot "${+c.centerDotEnabled}"`, `cl_crosshair_t "${+c.tStyleEnabled}"`, `cl_crosshair_recoil "${+c.followRecoil}"`,
    `cl_crosshair_dynamic_spread_limit "${c.dynamicSpreadLimit}"`, `cl_crosshair_dynamic_splitdist "${c.splitDistance}"`,
    `cl_crosshair_dynamic_splitalpha_innermod "${c.innerSplitAlpha}"`, `cl_crosshair_dynamic_splitalpha_outermod "${c.outerSplitAlpha}"`,
    `cl_crosshair_dynamic_maxdist_splitratio "${c.splitSizeRatio}"`, `cl_crosshair_screen_height "${c.screenHeight}"`,
    `cl_ironsight_dot_scale "${c.scopeDotScale}"`, `cl_ironsight_usecrosshaircolor "${+c.scopeDotUseCrosshairColor}"`,
  ].join("\n");
}

/** cvar name -> model key, for console commands */
export const CVAR_MAP = {
  cl_crosshairstyle: "style", cl_crosshair_length: "length", cl_crosshairsize: "length", cl_crosshair_thickness: "thickness",
  cl_crosshairthickness: "thickness", cl_crosshair_gap: "gap", cl_crosshairgap: "gap", cl_crosshair_drawoutline: "outlineMode",
  cl_crosshaircolor_r: "red", cl_crosshaircolor_g: "green", cl_crosshaircolor_b: "blue", cl_crosshaircolor_a: "alpha", cl_crosshairalpha: "alpha",
  cl_crosshairoutline_r: "outlineRed", cl_crosshairoutline_g: "outlineGreen", cl_crosshairoutline_b: "outlineBlue", cl_crosshairoutline_a: "outlineAlpha",
  cl_crosshairdot: "centerDotEnabled", cl_crosshair_t: "tStyleEnabled", cl_crosshair_recoil: "followRecoil",
  cl_crosshair_dynamic_spread_limit: "dynamicSpreadLimit", cl_crosshair_dynamic_splitdist: "splitDistance",
  cl_crosshair_dynamic_splitalpha_innermod: "innerSplitAlpha", cl_crosshair_dynamic_splitalpha_outermod: "outerSplitAlpha",
  cl_crosshair_dynamic_maxdist_splitratio: "splitSizeRatio", cl_crosshair_screen_height: "screenHeight",
  cl_ironsight_dot_scale: "scopeDotScale", cl_ironsight_usecrosshaircolor: "scopeDotUseCrosshairColor",
};

// ---------------------------------------------------------------- rendering
const isDynamic = (s) => s === 0 || s === 1 || s === 2 || s === 7;
const isCircle = (s) => s === 1 || s === 3;
const isQuad = (s) => s === 7 || s === 9 || s === 8;

/**
 * Draw the crosshair centred at (cx, cy) on a 2D context.
 * @param spreadPx extra gap in pixels for dynamic styles (from weapon inaccuracy)
 * @param shotFeedback 0..1 pulse for the shot feedback style
 */
export function drawCrosshair(ctx, c, cx, cy, viewportH, { spreadPx = 0, shotFeedback = 0 } = {}) {
  const k = viewportH / Math.max(240, c.screenHeight || 1080);
  const T = Math.max(1, Math.round(c.thickness * k));
  const L = Math.round(c.length * k);
  let G = Math.round(c.gap * k);
  if (isDynamic(c.style)) G += Math.round(Math.min(spreadPx, c.dynamicSpreadLimit * k));
  if (c.style === 5) G += Math.round(shotFeedback * 4 * k);
  const fill = `rgba(${c.red},${c.green},${c.blue},${c.alpha / 255})`;
  const out = `rgba(${c.outlineRed},${c.outlineGreen},${c.outlineBlue},${c.outlineAlpha / 255})`;
  const ox = Math.round(cx) - (T % 2 ? 0 : 0), oy = Math.round(cy);
  const rects = [];
  const half = Math.floor(T / 2);
  if (c.style !== 6 && !isCircle(c.style)) {
    if (isQuad(c.style)) {
      // square / quadrant styles: four corner brackets
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cxr = sx < 0 ? ox - G - L : ox + G; // horizontal arm
        const cyr = sy < 0 ? oy - G - T : oy + G;
        rects.push([cxr, cyr, L, T]);
        const vx = sx < 0 ? ox - G - T : ox + G;
        const vy = sy < 0 ? oy - G - L : oy + G;
        rects.push([vx, vy, T, L]);
      }
    } else {
      rects.push([ox + G, oy - half, L, T]); // right
      rects.push([ox - G - L, oy - half, L, T]); // left
      rects.push([ox - half, oy + G, T, L]); // bottom
      if (!c.tStyleEnabled) rects.push([ox - half, oy - G - L, T, L]); // top
    }
  }
  if (c.centerDotEnabled || c.style === 6) rects.push([ox - half, oy - half, T, T]);

  if (c.outlineMode > 0) {
    ctx.fillStyle = out;
    for (const [x, y, w, h] of rects) {
      if (c.outlineMode === 1) ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
      else ctx.fillRect(x + 1, y + 1, w, h); // half: drop shadow on bottom/right
    }
  }
  ctx.fillStyle = fill;
  for (const [x, y, w, h] of rects) ctx.fillRect(x, y, w, h);

  if (isCircle(c.style)) {
    const R = Math.max(1, G + L / 2);
    if (c.outlineMode > 0) {
      ctx.strokeStyle = out;
      ctx.lineWidth = T + 2;
      ctx.beginPath(); ctx.arc(ox, oy, R, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.strokeStyle = fill;
    ctx.lineWidth = T;
    ctx.beginPath(); ctx.arc(ox, oy, R, 0, Math.PI * 2); ctx.stroke();
  }
}

export function loadCrosshair() {
  try {
    const raw = JSON.parse(localStorage.getItem("cs3d_crosshair_v2") || "null");
    if (raw && typeof raw === "object") return { ...DEFAULT_CROSSHAIR, ...raw };
  } catch {}
  return { ...DEFAULT_CROSSHAIR };
}

export function saveCrosshair(c) {
  try { localStorage.setItem("cs3d_crosshair_v2", JSON.stringify(c)); } catch {}
}
