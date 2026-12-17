// Brush collision world with Quake/Source style swept-AABB traces.
// Brushes: { planes: [[nx,ny,nz,d], ...] (inside: n·p <= d), mins, maxs }

const DIST_EPSILON = 0.03125; // Source DIST_EPSILON
const CELL = 128;

export class CollisionWorld {
  constructor(brushes) {
    this.brushes = brushes.map((b, i) => ({ ...b, id: i, stamp: 0 }));
    this.grid = new Map();
    this.stamp = 0;
    for (const b of this.brushes) {
      const x0 = Math.floor(b.mins[0] / CELL), x1 = Math.floor(b.maxs[0] / CELL);
      const y0 = Math.floor(b.mins[1] / CELL), y1 = Math.floor(b.maxs[1] / CELL);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        const k = x * 65536 + y;
        let list = this.grid.get(k);
        if (!list) this.grid.set(k, (list = []));
        list.push(b);
      }
    }
  }

  /** Gather candidate brushes overlapping an AABB. */
  query(mins, maxs, out = []) {
    out.length = 0;
    const s = ++this.stamp;
    const x0 = Math.floor(mins[0] / CELL), x1 = Math.floor(maxs[0] / CELL);
    const y0 = Math.floor(mins[1] / CELL), y1 = Math.floor(maxs[1] / CELL);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const list = this.grid.get(x * 65536 + y);
      if (!list) continue;
      for (const b of list) {
        if (b.stamp === s) continue;
        b.stamp = s;
        if (b.maxs[0] < mins[0] || b.mins[0] > maxs[0] || b.maxs[1] < mins[1] || b.mins[1] > maxs[1] || b.maxs[2] < mins[2] || b.mins[2] > maxs[2]) continue;
        out.push(b);
      }
    }
    return out;
  }

  /**
   * Sweep an AABB (bmins/bmaxs relative to origin) from start to end.
   * Returns { fraction, endpos, normal, startsolid, allsolid }.
   */
  traceBox(start, end, bmins, bmaxs, out = {}) {
    out.fraction = 1;
    out.startsolid = false;
    out.allsolid = false;
    out.normal = out.normal || [0, 0, 0];
    out.normal[0] = 0; out.normal[1] = 0; out.normal[2] = 0;
    out.plane = null;
    const qmins = [
      Math.min(start[0], end[0]) + bmins[0] - 1, Math.min(start[1], end[1]) + bmins[1] - 1, Math.min(start[2], end[2]) + bmins[2] - 1,
    ];
    const qmaxs = [
      Math.max(start[0], end[0]) + bmaxs[0] + 1, Math.max(start[1], end[1]) + bmaxs[1] + 1, Math.max(start[2], end[2]) + bmaxs[2] + 1,
    ];
    const cands = this.query(qmins, qmaxs, this._tmp || (this._tmp = []));
    for (const b of cands) {
      this._clipBoxToBrush(start, end, bmins, bmaxs, b, out);
      if (out.allsolid) break;
    }
    const f = out.fraction;
    out.endpos = out.endpos || [0, 0, 0];
    out.endpos[0] = start[0] + (end[0] - start[0]) * f;
    out.endpos[1] = start[1] + (end[1] - start[1]) * f;
    out.endpos[2] = start[2] + (end[2] - start[2]) * f;
    return out;
  }

  traceRay(start, end, out = {}) {
    return this.traceBox(start, end, ZERO, ZERO, out);
  }

  _clipBoxToBrush(start, end, mins, maxs, brush, tr) {
    let enterFrac = -1, leaveFrac = 1;
    let clipPlane = null;
    let getout = false, startout = false;
    const planes = brush.planes;
    for (let i = 0; i < planes.length; i++) {
      const p = planes[i];
      const nx = p[0], ny = p[1], nz = p[2];
      // offset the plane by the box: pick the box corner furthest "into" the plane
      const ox = nx < 0 ? maxs[0] : mins[0];
      const oy = ny < 0 ? maxs[1] : mins[1];
      const oz = nz < 0 ? maxs[2] : mins[2];
      const dist = p[3] - (ox * nx + oy * ny + oz * nz);
      const d1 = start[0] * nx + start[1] * ny + start[2] * nz - dist;
      const d2 = end[0] * nx + end[1] * ny + end[2] * nz - dist;
      if (d2 > 0) getout = true;
      if (d1 > 0) startout = true;
      if (d1 > 0 && (d2 >= DIST_EPSILON || d2 >= d1)) return; // completely in front of this plane
      if (d1 <= 0 && d2 <= 0) continue; // completely behind
      if (d1 > d2) {
        const f = (d1 - DIST_EPSILON) / (d1 - d2);
        if (f > enterFrac) { enterFrac = f; clipPlane = p; }
      } else {
        const f = (d1 + DIST_EPSILON) / (d1 - d2);
        if (f < leaveFrac) leaveFrac = f;
      }
    }
    if (!startout) {
      tr.startsolid = true;
      if (!getout) { tr.allsolid = true; tr.fraction = 0; }
      return;
    }
    if (enterFrac < leaveFrac && enterFrac > -1 && enterFrac < tr.fraction) {
      tr.fraction = Math.max(0, enterFrac);
      tr.normal[0] = clipPlane[0]; tr.normal[1] = clipPlane[1]; tr.normal[2] = clipPlane[2];
      tr.plane = clipPlane;
      tr.brush = brush;
    }
  }
}

const ZERO = [0, 0, 0];
