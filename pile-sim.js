/* Two-dimensional discrete element model of a poured heap.
   Bidisperse discs, linear (Hooke) contacts, Cundall-Strack tangential springs
   with a Coulomb cap |Ft| <= mu*Fn, and a rough base of fixed grains.
   Units: large-grain diameter = 1, large-grain mass = 1, gravity = 1. */
(function (root) {
  "use strict";

  const KN = 800, KT = KN * 2 / 7, ZETA = 0.45, DT = 0.0025, SKIN = 0.3;
  const R_BIG = 0.5, R_SMALL = 0.3;

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class PileSim {
    constructor(opts) {
      this.mu = opts.mu;
      this.target = opts.grains;
      this.half = opts.halfWidth;
      this.rate = opts.rate || 5;
      this.rand = rng(opts.seed || 1);
      const base = Math.ceil((2 * this.half) / 0.62);
      const cap = this.target + base + 8;
      for (const k of ["x", "y", "vx", "vy", "w", "fx", "fy", "tq", "r", "m", "x0", "y0", "born"]) this[k] = new Float64Array(cap);
      this.n = 0; this.poured = 0; this.time = 0; this.credit = 0; this.peak = 0; this.calm = 0;
      this.pi = []; this.pj = []; this.ps = []; this.fn = []; this.ft = [];
      this.sm = []; // smoothed normal force, for drawing
      this.finger = { on: false, x: 0, y: 0, tx: 0, ty: 0, r: 1.6 }; this.touch = [];
      let x = -this.half;
      while (x < this.half && this.n < base + 4) {
        const r = this.rand() < 0.5 ? R_BIG : R_SMALL;
        this.add(x + r, 0, r); x += 2 * r;
      }
      this.fixed = this.n;
      this.dirty = true;
    }

    add(x, y, r) {
      const i = this.n++;
      this.x[i] = x; this.y[i] = y; this.r[i] = r; this.m[i] = 4 * r * r;
      this.vx[i] = this.vy[i] = this.w[i] = 0; this.born[i] = this.time;
      return i;
    }

    remove(i) {
      const l = --this.n;
      if (i !== l) for (const k of ["x", "y", "vx", "vy", "w", "r", "m", "x0", "y0", "born"]) this[k][i] = this[k][l];
      const pi = [], pj = [], ps = [], sm = [];
      for (let c = 0; c < this.pi.length; c++) {
        let a = this.pi[c], b = this.pj[c], s = this.ps[c];
        if (a === i || b === i) continue;
        if (a === l) a = i;
        if (b === l) b = i;
        if (a > b) { const t = a; a = b; b = t; }
        pi.push(a); pj.push(b); ps.push(s); sm.push(this.sm[c]);
      }
      this.pi = pi; this.pj = pj; this.ps = ps; this.sm = sm; this.dirty = true;
    }

    pour() {
      if (this.poured >= this.target) return;
      this.credit += this.rate * DT;
      if (this.credit < 1) return;
      const r = this.rand() < 0.5 ? R_BIG : R_SMALL;
      const x = (this.rand() - 0.5) * 3, y = this.peak + 4;
      for (let i = this.fixed; i < this.n; i++) {
        const dx = this.x[i] - x, dy = this.y[i] - y, s = this.r[i] + r;
        if (dx * dx + dy * dy < s * s) return;
      }
      const i = this.add(x, y, r);
      this.vy[i] = -1.5; this.poured++; this.credit -= 1; this.dirty = true;
    }

    rebuild() {
      const old = new Map();
      for (let c = 0; c < this.pi.length; c++) if (this.ps[c] !== 0 || this.sm[c] > 0) old.set(this.pi[c] * 4096 + this.pj[c], c);
      const cell = 1 + SKIN, cols = Math.ceil((2 * this.half + 8) / cell), grid = new Map();
      const pi = [], pj = [], ps = [], sm = [];
      for (let i = 0; i < this.n; i++) {
        const cx = Math.floor((this.x[i] + this.half + 4) / cell), cy = Math.floor((this.y[i] + 2) / cell);
        for (let gy = cy - 1; gy <= cy + 1; gy++) for (let gx = cx - 1; gx <= cx + 1; gx++) {
          const b = grid.get(gy * cols + gx);
          if (!b) continue;
          for (const j of b) {
            if (i < this.fixed && j < this.fixed) continue;
            const dx = this.x[i] - this.x[j], dy = this.y[i] - this.y[j], s = this.r[i] + this.r[j] + SKIN;
            if (dx * dx + dy * dy < s * s) {
              const o = old.get(j * 4096 + i);
              pi.push(j); pj.push(i); ps.push(o === undefined ? 0 : this.ps[o]); sm.push(o === undefined ? 0 : this.sm[o]);
            }
          }
        }
        const k = cy * cols + cx, b = grid.get(k);
        if (b) b.push(i); else grid.set(k, [i]);
        this.x0[i] = this.x[i]; this.y0[i] = this.y[i];
      }
      this.pi = pi; this.pj = pj; this.ps = ps; this.sm = sm; this.dirty = false;
    }

    step() {
      this.pour();
      const { x, y, vx, vy, w, fx, fy, tq, r, m, x0, y0 } = this, n = this.n, mu = this.mu;
      if (!this.dirty) for (let i = this.fixed; i < n; i++) {
        const dx = x[i] - x0[i], dy = y[i] - y0[i];
        if (dx * dx + dy * dy > SKIN * SKIN / 4) { this.dirty = true; break; }
      }
      if (this.dirty) this.rebuild();
      for (let i = 0; i < n; i++) { fx[i] = 0; fy[i] = -m[i]; tq[i] = 0; }
      const { pi, pj, ps, fn, ft: tn, sm } = this;
      fn.length = tn.length = pi.length;
      for (let c = 0; c < pi.length; c++) {
        const i = pi[c], j = pj[c], dx = x[j] - x[i], dy = y[j] - y[i], s = r[i] + r[j], d2 = dx * dx + dy * dy;
        if (d2 >= s * s) { ps[c] = 0; fn[c] = 0; tn[c] = 0; sm[c] *= 0.97; continue; }
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
        const me = i < this.fixed ? m[j] : m[i] * m[j] / (m[i] + m[j]);
        const g = 2 * ZETA * Math.sqrt(KN * me);
        const rvx = vx[j] - vx[i], rvy = vy[j] - vy[i];
        const vn = rvx * nx + rvy * ny, vt = -rvx * ny + rvy * nx - (w[i] * r[i] + w[j] * r[j]);
        let f = KN * (s - d) - g * vn;
        if (f < 0) f = 0;
        let xi = ps[c] + vt * DT, ft = -KT * xi - 0.5 * g * vt;
        const cap = mu * f;
        if (ft > cap || ft < -cap) { ft = ft > 0 ? cap : -cap; xi = -(ft + 0.5 * g * vt) / KT; }
        ps[c] = xi; fn[c] = f; tn[c] = ft; sm[c] += (f - sm[c]) * 0.03;
        const Fx = f * nx - ft * ny, Fy = f * ny + ft * nx;
        fx[j] += Fx; fy[j] += Fy; fx[i] -= Fx; fy[i] -= Fy;
        tq[i] -= ft * r[i]; tq[j] -= ft * r[j];
      }
      if (this.finger.on) this.press();
      let ke = 0, lost = -1;
      for (let i = this.fixed; i < n; i++) {
        vx[i] += fx[i] / m[i] * DT; vy[i] += fy[i] / m[i] * DT;
        w[i] += tq[i] / (0.5 * m[i] * r[i] * r[i]) * DT;
        x[i] += vx[i] * DT; y[i] += vy[i] * DT;
        ke += m[i] * (vx[i] * vx[i] + vy[i] * vy[i]);
        if (x[i] < -this.half - 1 || x[i] > this.half + 1 || y[i] < -2) lost = i;
      }
      if (lost >= 0) this.remove(lost);
      this.time += DT;
      const free = Math.max(1, this.n - this.fixed);
      this.calm = this.poured >= this.target && ke / free < 2e-5 ? this.calm + 1 : 0;
      if ((this.tick = (this.tick || 0) + 1) % 40 === 0) this.findPeak();
    }

    /* A round probe that follows the pointer at limited speed and pushes grains aside. */
    press() {
      const p = this.finger, dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy), most = 7 * DT;
      const k = d > most ? most / d : 1;
      p.x += dx * k; p.y += dy * k; this.touch.length = 0; this.calm = 0;
      for (let i = this.fixed; i < this.n; i++) {
        const gx = this.x[i] - p.x, gy = this.y[i] - p.y, s = this.r[i] + p.r, d2 = gx * gx + gy * gy;
        if (d2 >= s * s) continue;
        const g = Math.sqrt(d2) || 1e-6, nx = gx / g, ny = gy / g;
        const f = Math.max(0, Math.min(90, KN * 0.5 * (s - g)) - 6 * (this.vx[i] * nx + this.vy[i] * ny));
        this.fx[i] += f * nx; this.fy[i] += f * ny; this.touch.push(i, Math.atan2(-ny, -nx), f);
      }
    }

    findPeak() {
      let p = 0;
      for (let i = this.fixed; i < this.n; i++) if (Math.abs(this.x[i]) < 6 && Math.abs(this.vy[i]) < 0.4 && this.y[i] > p) p = this.y[i];
      this.peak = p;
    }

    /* Height of the pile above a given x. */
    surfaceAt(x) {
      let h = 0;
      for (let i = this.fixed; i < this.n; i++) if (Math.abs(this.x[i] - x) < 1.6 && Math.abs(this.vy[i]) < 1 && this.y[i] + this.r[i] > h) h = this.y[i] + this.r[i];
      return h;
    }

    get settled() { return this.calm > 400; }

    /* Highest settled grain in each one-diameter column. */
    surface() {
      const top = new Map();
      for (let i = this.fixed; i < this.n; i++) {
        if (Math.abs(this.vy[i]) > 0.5) continue;
        const k = Math.floor(this.x[i]), y = this.y[i] + this.r[i];
        if (!(top.get(k) >= y)) top.set(k, y);
      }
      return [...top].map(([k, y]) => [k + 0.5, y]).sort((a, b) => a[0] - b[0]);
    }

    /* Mean slope of the two flanks, fitted between 15% and 85% of the height. */
    angle() {
      const s = this.surface();
      if (s.length < 10) return null;
      const h = Math.max(...s.map((p) => p[1]));
      const apex = s.filter((p) => p[1] > 0.9 * h).reduce((a, p, _, q) => a + p[0] / q.length, 0);
      const flanks = [-1, 1].map((side) => {
        const q = s.filter((p) => (p[0] - apex) * side > 0 && p[1] > 0.15 * h && p[1] < 0.85 * h);
        if (q.length < 4) return null;
        const mx = q.reduce((a, p) => a + p[0], 0) / q.length, my = q.reduce((a, p) => a + p[1], 0) / q.length;
        let a = 0, b = 0;
        for (const p of q) { a += (p[0] - mx) * (p[1] - my); b += (p[0] - mx) ** 2; }
        return { slope: a / b, mx, my };
      });
      if (!flanks[0] || !flanks[1]) return null;
      const deg = (Math.atan(Math.abs(flanks[0].slope)) + Math.atan(Math.abs(flanks[1].slope))) * 90 / Math.PI;
      return { deg, flanks, height: h };
    }
  }

  PileSim.DT = DT;
  if (typeof module !== "undefined" && module.exports) module.exports = PileSim;
  else root.PileSim = PileSim;
})(typeof window !== "undefined" ? window : globalThis);
