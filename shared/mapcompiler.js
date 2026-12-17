// Map compiler: turns the plotter text files (walls / floors / ramps / boxes / doors)
// into (1) convex collision brushes in Hammer units and (2) render triangles grouped by material.
//
// Plotter space: x right, y down, 0..4096 = radar * 4096.
// World space (Hammer, Z up) uses the real CS2 de_dust2 overview transform so `getpos`
// matches CS2:  X = POS_X + x * SCALE,  Y = POS_Y - y * SCALE  (SCALE = 4.4 / 4 = 1.1).
// Z values in the text files are already Hammer units.
//
// Pure ES module, no dependencies: runs in Node (tools/compile-map.mjs) and the browser.

export const MAP_TRANSFORM = { posX: -2476, posY: 3239, scale: 1.1 };

export const WALL_Z_MIN = -192;
export const WALL_Z_MAX = 320; // walls are tall enough that box tops can't see/jump over them
export const WALL_THICKNESS = 16; // collision slab behind every wall face ("culled side" is solid)
export const LEDGE_HEIGHT = 32; // ledge lip height above the upper floor
export const LEDGE_WIDTH = 32; // ledge thickness (inset into the upper floor)
export const STEP_TOLERANCE = 18; // anything within sv_stepsize is "connected"
export const DOOR_THICKNESS = 6;

// ---------------------------------------------------------------- parsing

const PT_RE = /^\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\](?:\s*\(\s*(-?\d+(?:\.\d+)?)\s*\))?$/;

/** Generic block parser: returns [{header, lines:[...], points:[{x,y,z?}]}] separated by POLYGON STOP. */
export function parseBlocks(text) {
  const blocks = [];
  let cur = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("//") || line.startsWith("```")) continue;
    if (/^POLYGON\s+STOP$/i.test(line)) {
      if (cur) blocks.push(cur);
      cur = null;
      continue;
    }
    const m = line.match(PT_RE);
    if (m) {
      if (!cur) cur = { header: "", lines: [], points: [] };
      cur.points.push({ x: +m[1], y: +m[2], z: m[3] !== undefined ? +m[3] : undefined });
      continue;
    }
    if (!cur) cur = { header: line, lines: [], points: [] };
    else if (!cur.header && cur.points.length === 0) cur.header = line;
    else cur.lines.push(line);
  }
  if (cur && (cur.points.length || cur.lines.length)) blocks.push(cur);
  return blocks;
}

// ---------------------------------------------------------------- geometry helpers

const toWorld = (x, y) => [MAP_TRANSFORM.posX + x * MAP_TRANSFORM.scale, MAP_TRANSFORM.posY - y * MAP_TRANSFORM.scale];

function cleanLoop(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-6) out.push(p);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
  return out;
}

export function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

const ccw = (pts) => (signedArea(pts) < 0 ? pts.slice().reverse() : pts.slice());

export function pointInPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Ear-clipping triangulation of a simple CCW polygon. Returns index triples. */
export function triangulate(pts) {
  const n = pts.length;
  if (n < 3) return [];
  const idx = [...Array(n).keys()];
  const tris = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p, a, b, c) => cross(a, b, p) >= -1e-9 && cross(b, c, p) >= -1e-9 && cross(c, a, p) >= -1e-9;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
      const a = pts[i0], b = pts[i1], c = pts[i2];
      const cr = cross(a, b, c);
      if (cr <= 1e-9) {
        if (Math.abs(cr) <= 1e-9) { idx.splice(i, 1); clipped = true; break; } // collinear: drop
        continue;
      }
      let ok = true;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const p = pts[j];
        if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1]) || (p[0] === c[0] && p[1] === c[1])) continue;
        if (inTri(p, a, b, c)) { ok = false; break; }
      }
      if (!ok) continue;
      tris.push([i0, i1, i2]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

// ---------------------------------------------------------------- solids
// A solid is a vertical prism over a convex CCW footprint, with a planar top
// (z = a*x + b*y + c) and a flat bottom. Everything in the map is built from these.

function planeThrough(p0, p1, p2) {
  // z = a x + b y + c through three points
  let n = cross3(sub3(p1, p0), sub3(p2, p0));
  if (n[2] < 0) n = [-n[0], -n[1], -n[2]];
  if (Math.abs(n[2]) < 1e-9) return { a: 0, b: 0, c: Math.max(p0[2], p1[2], p2[2]) };
  return { a: -n[0] / n[2], b: -n[1] / n[2], c: (n[0] * p0[0] + n[1] * p0[1] + n[2] * p0[2]) / n[2] };
}

function makeSolid(poly, top, bottom, kind, mat, opts = {}) {
  return { poly: ccw(poly), top, bottom, kind, mat, sideMat: opts.sideMat || mat, renderSides: opts.renderSides !== false, renderTop: opts.renderTop !== false, name: opts.name || "" };
}
const topZ = (s, x, y) => s.top.a * x + s.top.b * y + s.top.c;
const flatTop = (z) => ({ a: 0, b: 0, c: z });

// ---------------------------------------------------------------- brushes

function solidToBrush(s) {
  const P = s.poly;
  const verts = [];
  for (const p of P) {
    verts.push([p[0], p[1], topZ(s, p[0], p[1])]);
    verts.push([p[0], p[1], s.bottom]);
  }
  const planes = [];
  const addPlane = (n, d) => {
    for (const q of planes) if (dot3(q, n) > 0.99999 && Math.abs(q[3] - d) < 0.01) return;
    planes.push([n[0], n[1], n[2], d]);
  };
  // sides
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const n = norm3([b[1] - a[1], -(b[0] - a[0]), 0]);
    addPlane(n, n[0] * a[0] + n[1] * a[1]);
  }
  // top & bottom
  const tn = norm3([-s.top.a, -s.top.b, 1]);
  addPlane(tn, dot3(tn, verts[0]));
  addPlane([0, 0, -1], -s.bottom);
  // axial bevels
  const mins = [Infinity, Infinity, Infinity], maxs = [-Infinity, -Infinity, -Infinity];
  for (const v of verts) for (let k = 0; k < 3; k++) { mins[k] = Math.min(mins[k], v[k]); maxs[k] = Math.max(maxs[k], v[k]); }
  addPlane([1, 0, 0], maxs[0]); addPlane([-1, 0, 0], -mins[0]);
  addPlane([0, 1, 0], maxs[1]); addPlane([0, -1, 0], -mins[1]);
  addPlane([0, 0, 1], maxs[2]);
  // edge bevels for sloped tops (keeps AABB sliding smooth across ramp edges)
  if (Math.abs(s.top.a) > 1e-9 || Math.abs(s.top.b) > 1e-9) {
    for (let i = 0; i < P.length; i++) {
      const a = [P[i][0], P[i][1], topZ(s, P[i][0], P[i][1])];
      const bp = P[(i + 1) % P.length];
      const b = [bp[0], bp[1], topZ(s, bp[0], bp[1])];
      const e = norm3(sub3(b, a));
      for (const ax of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
        for (const sg of [1, -1]) {
          let n = cross3(e, ax.map((v) => v * sg));
          if (Math.hypot(...n) < 1e-6) continue;
          n = norm3(n);
          const d = dot3(n, a);
          if (verts.every((v) => dot3(n, v) - d <= 0.01)) addPlane(n, d);
        }
      }
    }
  }
  return { planes: planes.map((p) => p.map((v) => +v.toFixed(5))), mins: mins.map((v) => +v.toFixed(3)), maxs: maxs.map((v) => +v.toFixed(3)), mat: s.mat };
}

// ---------------------------------------------------------------- render faces

function emitSolid(out, s) {
  const P = s.poly;
  const push = (mat, a, b, c) => {
    const n = norm3(cross3(sub3(b, a), sub3(c, a)));
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) return;
    const g = out[mat] || (out[mat] = []);
    g.push(...a, ...b, ...c);
  };
  if (s.renderTop) {
    const t = triangulate(P);
    for (const [i, j, k] of t) {
      const v = (p) => [p[0], p[1], topZ(s, p[0], p[1])];
      push(s.mat, v(P[i]), v(P[j]), v(P[k]));
    }
  }
  if (s.renderSides) {
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      const at = [a[0], a[1], topZ(s, a[0], a[1])], bt = [b[0], b[1], topZ(s, b[0], b[1])];
      const ab = [a[0], a[1], s.bottom], bb = [b[0], b[1], s.bottom];
      // outward facing (CCW footprint seen from above => outward = right of edge)
      push(s.sideMat, ab, bb, bt);
      push(s.sideMat, ab, bt, at);
    }
  }
}

function emitQuad(out, mat, a, b, c, d) {
  const g = out[mat] || (out[mat] = []);
  g.push(...a, ...b, ...c, ...a, ...c, ...d);
}

// ---------------------------------------------------------------- compile

export function compileMap({ walls = "", floors = "", ramps = "", boxes = "", doors = "" }) {
  const solids = []; // render + collision
  const wallRecords = []; // {pts(world), outer}
  const renderOut = {};
  const brushes = [];
  const info = { floors: [], ramps: [], stairs: [], boxes: [], doors: [], ledges: 0 };

  // ---- walls
  for (const b of parseBlocks(walls)) {
    if (b.points.length < 2) continue;
    const name = (b.header || "WALL").toUpperCase();
    const outer = name.startsWith("OUTER");
    let pts = cleanLoop(b.points.map((p) => toWorld(p.x, p.y)));
    if (pts.length < 3) continue;
    pts = ccw(pts);
    wallRecords.push({ name, pts, outer });
  }
  const solidWallAt = (x, y) => {
    for (const w of wallRecords) {
      const inside = pointInPoly(x, y, w.pts);
      if (w.outer ? !inside : inside) return true;
    }
    return false;
  };
  for (const w of wallRecords) {
    const P = w.pts;
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      // CCW polygon: right of edge = outside polygon. Solid side is inside for blocks, outside for the perimeter.
      const right = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
      const solidDir = w.outer ? right : [-right[0], -right[1]];
      const T = WALL_THICKNESS;
      const slab = [a, b, [b[0] + solidDir[0] * T, b[1] + solidDir[1] * T], [a[0] + solidDir[0] * T, a[1] + solidDir[1] * T]];
      brushes.push(solidToBrush(makeSolid(slab, flatTop(WALL_Z_MAX), WALL_Z_MIN, "wall", "wall")));
      // visible face looks away from the solid side
      const A0 = [a[0], a[1], WALL_Z_MIN], B0 = [b[0], b[1], WALL_Z_MIN], B1 = [b[0], b[1], WALL_Z_MAX], A1 = [a[0], a[1], WALL_Z_MAX];
      // winding so normal = -solidDir
      const n = cross3(sub3(B0, A0), sub3(B1, A0));
      if (n[0] * -solidDir[0] + n[1] * -solidDir[1] >= 0) emitQuad(renderOut, "wall", A0, B0, B1, A1);
      else emitQuad(renderOut, "wall", B0, A0, A1, B1);
    }
  }

  // ---- floors (flat, possibly concave): solid columns down to WALL_Z_MIN
  const floorRecords = [];
  for (const b of parseBlocks(floors)) {
    const m = (b.header || "").match(/^(.*?)\s+(-?\d+(?:\.\d+)?)\s*$/);
    if (!m || b.points.length < 3) continue;
    const name = m[1].trim(), z = +m[2];
    const pts = ccw(cleanLoop(b.points.map((p) => toWorld(p.x, p.y))));
    floorRecords.push({ name, z, pts });
    info.floors.push(name);
    for (const [i, j, k] of triangulate(pts)) {
      solids.push(makeSolid([pts[i], pts[j], pts[k]], flatTop(z), WALL_Z_MIN, "floor", "floor", { renderSides: false, name }));
    }
  }

  // ---- ramps / stairs / spirals
  for (const b of parseBlocks(ramps)) {
    const header = (b.header || "").trim();
    if (/^SPIRAL\b/i.test(header)) {
      const kv = {};
      for (const l of b.lines) {
        const mm = l.match(/^(\w+)\s+(.*)$/);
        if (mm) kv[mm[1].toLowerCase()] = mm[2];
      }
      const c = (kv.center || "").match(/\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/) || (b.points[0] ? [0, b.points[0].x, b.points[0].y] : null);
      const [r0, r1] = (kv.radius || "0 128").split(/\s+/).map(Number);
      const [a0, a1] = (kv.angle || "90 0").split(/\s+/).map(Number);
      const [z0, z1] = (kv.z || "0 -64").split(/\s+/).map(Number);
      const steps = Math.max(1, parseInt(kv.steps || "6", 10));
      const cx = +c[1], cy = +c[2];
      for (let i = 0; i < steps; i++) {
        const t0 = a0 + ((a1 - a0) * i) / steps, t1 = a0 + ((a1 - a0) * (i + 1)) / steps;
        const zTop = steps === 1 ? z1 : z0 + ((z1 - z0) * i) / (steps - 1);
        const arc = [];
        const sub = 3;
        for (let k = 0; k <= sub; k++) {
          const t = ((t0 + ((t1 - t0) * k) / sub) * Math.PI) / 180;
          arc.push([cx + Math.cos(t) * r1, cy + Math.sin(t) * r1]);
        }
        let poly;
        if (r0 > 0.5) {
          const inner = [];
          for (let k = sub; k >= 0; k--) {
            const t = ((t0 + ((t1 - t0) * k) / sub) * Math.PI) / 180;
            inner.push([cx + Math.cos(t) * r0, cy + Math.sin(t) * r0]);
          }
          poly = [...arc, ...inner];
        } else poly = [[cx, cy], ...arc];
        // wedges with r0 > 0 are not convex: split into quads
        const world = poly.map(([x, y]) => toWorld(x, y));
        if (r0 > 0.5) {
          for (let k = 0; k < sub; k++) {
            const q = [world[k], world[k + 1], world[world.length - 2 - k], world[world.length - 1 - k]];
            solids.push(makeSolid(q, flatTop(zTop), WALL_Z_MIN, "stair", "floor", { sideMat: "stairside", name: header }));
          }
        } else solids.push(makeSolid(world, flatTop(zTop), WALL_Z_MIN, "stair", "floor", { sideMat: "stairside", name: header }));
      }
      info.stairs.push(header);
      continue;
    }
    if (b.points.length !== 4 || b.points.some((p) => p.z === undefined)) continue;
    const isStairs = /^STAIRS\b/i.test(header);
    const pts = b.points.map((p) => [...toWorld(p.x, p.y), p.z]);
    if (isStairs) {
      // two high points, two low points; low edge -> high edge
      const zs = pts.map((p) => p[2]);
      const zHi = Math.max(...zs), zLo = Math.min(...zs);
      const hiIdx = [], loIdx = [];
      pts.forEach((p, i) => (Math.abs(p[2] - zHi) < 1e-6 ? hiIdx : loIdx).push(i));
      if (hiIdx.length !== 2 || loIdx.length !== 2) continue;
      // order: low edge L0->L1, high edge H0->H1 such that L0~H0 are on the same side
      let [L0, L1] = loIdx.map((i) => pts[i]);
      let [H0, H1] = hiIdx.map((i) => pts[i]);
      if (Math.hypot(L0[0] - H0[0], L0[1] - H0[1]) + Math.hypot(L1[0] - H1[0], L1[1] - H1[1]) >
          Math.hypot(L0[0] - H1[0], L0[1] - H1[1]) + Math.hypot(L1[0] - H0[0], L1[1] - H0[1])) [H0, H1] = [H1, H0];
      const nm = header.match(/(\d+)\s*$/);
      const steps = nm ? Math.max(1, +nm[1]) : Math.max(1, Math.ceil((zHi - zLo) / 16));
      const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      for (let i = 0; i < steps; i++) {
        const ta = i / steps, tb = (i + 1) / steps;
        const quad = [lerp(L0, H0, ta), lerp(L1, H1, ta), lerp(L1, H1, tb), lerp(L0, H0, tb)];
        const z = zLo + ((zHi - zLo) * (i + 1)) / steps;
        solids.push(makeSolid(quad, flatTop(z), WALL_Z_MIN, "stair", "floor", { sideMat: "stairside", name: header }));
      }
      info.stairs.push(header);
    } else {
      // ramp quad -> 2 triangles (each planar), sides rendered as tan skirts
      const tris = [[pts[0], pts[1], pts[2]], [pts[0], pts[2], pts[3]]];
      for (const t of tris) {
        const pl = planeThrough(t[0], t[1], t[2]);
        solids.push(makeSolid(t.map((p) => [p[0], p[1]]), pl, WALL_Z_MIN, "ramp", "floor", { sideMat: "ledge", name: header }));
      }
      info.ramps.push(header);
    }
  }

  // ---- boxes: "BOX NAME (zmin,zmax)" + convex footprint
  for (const b of parseBlocks(boxes)) {
    const m = (b.header || "").match(/^(?:BOX\s+)?(.*?)\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*$/i);
    if (!m || b.points.length < 3) continue;
    const pts = ccw(cleanLoop(b.points.map((p) => toWorld(p.x, p.y))));
    const tris = signedArea(pts) > 0 && isConvex(pts) ? [pts] : triangulate(pts).map(([i, j, k]) => [pts[i], pts[j], pts[k]]);
    for (const t of tris) solids.push(makeSolid(t, flatTop(+m[3]), +m[2], "box", "box", { name: m[1] }));
    info.boxes.push(m[1]);
  }

  // ---- doors: "DOORS NAME" / hinge [x,y] [x,y] / z zmin zmax / open a b  (one shared double-door model)
  for (const b of parseBlocks(doors)) {
    const kv = {};
    for (const l of b.lines) {
      const mm = l.match(/^(\w+)\s+(.*)$/);
      if (mm) kv[mm[1].toLowerCase()] = mm[2];
    }
    const hp = [...(kv.hinge || "").matchAll(/\[\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\]/g)].map((x) => toWorld(+x[1], +x[2]));
    if (hp.length !== 2) continue;
    const [z0, z1] = (kv.z || "0 120").split(/\s+/).map(Number);
    const [o0, o1] = (kv.open || "0 0").split(/\s+/).map(Number);
    for (const leaf of doorLeaves(hp[0], hp[1], o0, o1)) {
      solids.push(makeSolid(leaf, flatTop(z1), z0, "door", "door", { name: b.header }));
    }
    info.doors.push(b.header);
  }

  // ---- ledges (user rule): where a flat floor drops to a lower surface without a ramp/stairs and
  // without a wall, add a lip 32u tall and 32u wide on the upper floor, extended down to the lower floor.
  const walkables = solids.filter((s) => s.kind !== "door");
  const surfacesAt = (x, y) => {
    const out = [];
    for (const s of walkables) {
      if (x < s._minx || x > s._maxx || y < s._miny || y > s._maxy) continue;
      if (pointInPoly(x, y, s.poly)) out.push(s);
    }
    return out;
  };
  for (const s of walkables) {
    s._minx = Math.min(...s.poly.map((p) => p[0])); s._maxx = Math.max(...s.poly.map((p) => p[0]));
    s._miny = Math.min(...s.poly.map((p) => p[1])); s._maxy = Math.max(...s.poly.map((p) => p[1]));
  }
  const SAMPLE = 8, PROBE = 4;
  for (const f of floorRecords) {
    const P = f.pts;
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1) continue;
      const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      const n = [d[1], -d[0]]; // outward for CCW
      const nSamples = Math.max(1, Math.round(len / SAMPLE));
      const flags = [];
      for (let k = 0; k < nSamples; k++) {
        const t = (k + 0.5) * (len / nSamples);
        const px = a[0] + d[0] * t, py = a[1] + d[1] * t;
        const qx = px + n[0] * PROBE, qy = py + n[1] * PROBE;
        const ix = px - n[0] * PROBE, iy = py - n[1] * PROBE;
        let flag = null;
        if (!solidWallAt(qx, qy) && !solidWallAt(ix, iy)) {
          // is the edge itself hidden under a higher surface?
          const covered = surfacesAt(ix, iy).some((s) => topZ(s, ix, iy) > f.z + 1);
          if (!covered) {
            let h = -Infinity, blocked = false;
            for (const s of surfacesAt(qx, qy)) {
              const z = topZ(s, qx, qy);
              if (z > f.z + STEP_TOLERANCE) { if (s.bottom < f.z) blocked = true; }
              else if (z > h) h = z;
            }
            if (!blocked && h < f.z - STEP_TOLERANCE) flag = h === -Infinity ? WALL_Z_MIN : h;
          }
        }
        flags.push(flag);
      }
      // merge runs
      let k = 0;
      while (k < nSamples) {
        if (flags[k] === null) { k++; continue; }
        let e = k, low = flags[k];
        while (e + 1 < nSamples && flags[e + 1] !== null) { e++; low = Math.min(low, flags[e]); }
        const t0 = (k * len) / nSamples, t1 = ((e + 1) * len) / nSamples;
        const p0 = [a[0] + d[0] * t0, a[1] + d[1] * t0], p1 = [a[0] + d[0] * t1, a[1] + d[1] * t1];
        const W = LEDGE_WIDTH;
        const strip = [p0, p1, [p1[0] - n[0] * W, p1[1] - n[1] * W], [p0[0] - n[0] * W, p0[1] - n[1] * W]];
        solids.push(makeSolid(strip, flatTop(f.z + LEDGE_HEIGHT), low, "ledge", "ledge", { name: `${f.name} LEDGE` }));
        info.ledges++;
        k = e + 1;
      }
    }
  }

  // ---- emit
  for (const s of solids) {
    brushes.push(solidToBrush(s));
    emitSolid(renderOut, s);
  }
  const render = {};
  for (const [mat, arr] of Object.entries(renderOut)) render[mat] = arr.map((v) => Math.round(v * 100) / 100);

  let mins = [Infinity, Infinity, Infinity], maxs = [-Infinity, -Infinity, -Infinity];
  for (const b of brushes) for (let k = 0; k < 3; k++) { mins[k] = Math.min(mins[k], b.mins[k]); maxs[k] = Math.max(maxs[k], b.maxs[k]); }
  return { version: 1, units: "hammer", transform: MAP_TRANSFORM, bounds: { mins, maxs }, brushes, render, info };
}

function isConvex(pts) {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], c = pts[(i + 2) % pts.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) < 1e-9) continue;
    const s = Math.sign(cr);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

/**
 * The single shared double-door model: two rectangular leaves hinged at each end of the opening,
 * each half the opening wide, swung open by the given angles toward the left-hand normal of A->B.
 */
export function doorLeaves(A, B, openA = 0, openB = 0) {
  const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const u = [(B[0] - A[0]) / len, (B[1] - A[1]) / len];
  const half = len / 2;
  const leaf = (hinge, dir, deg, side) => {
    const t = (deg * Math.PI) / 180 * side;
    const c = Math.cos(t), s = Math.sin(t);
    const v = [dir[0] * c - dir[1] * s, dir[0] * s + dir[1] * c];
    const w = [-v[1] * DOOR_THICKNESS * 0.5, v[0] * DOOR_THICKNESS * 0.5];
    const end = [hinge[0] + v[0] * (half - 1), hinge[1] + v[1] * (half - 1)];
    return [[hinge[0] - w[0], hinge[1] - w[1]], [end[0] - w[0], end[1] - w[1]], [end[0] + w[0], end[1] + w[1]], [hinge[0] + w[0], hinge[1] + w[1]]];
  };
  // plotter y is flipped in world, so "left of A->B in the plotter" is "right" in world: side sign compensates.
  return [leaf(A, u, openA, -1), leaf(B, [-u[0], -u[1]], openB, 1)];
}
