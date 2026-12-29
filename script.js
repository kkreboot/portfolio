(function () {
  "use strict";
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TAU = Math.PI * 2;
  const $ = (id) => document.getElementById(id);

  function rng(a) { return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }
  /* White light through crossed polarizers: colour as a function of fringe order. */
  function fringe(n, gain) {
    const g = gain || 255;
    return [0.82, 1, 1.2].map((k) => Math.round(g * Math.sin(Math.PI * n * k) ** 2));
  }

  /* ------------------------------------------------------------------
     Photoelastic discs. Each grain is one quad; the fragment shader sums
     the Flamant stress field of its contact forces and turns the principal
     stress difference into interference colours.
     ------------------------------------------------------------------ */
  const CONTACTS = 8, FLOATS = 4 + CONTACTS * 3;
  const VERT = `#version 300 es
  layout(location=0) in vec2 corner; layout(location=1) in vec4 disc;
  layout(location=2) in vec4 a0; layout(location=3) in vec4 a1; layout(location=4) in vec4 a2;
  layout(location=5) in vec4 a3; layout(location=6) in vec4 a4; layout(location=7) in vec4 a5;
  uniform vec2 size; out vec2 p; flat out float alpha; flat out vec3 q[8];
  void main() {
    p = corner * (1.0 + 1.5 / disc.z); alpha = disc.w;
    q[0]=a0.xyz; q[1]=vec3(a0.w,a1.xy); q[2]=vec3(a1.zw,a2.x); q[3]=a2.yzw;
    q[4]=a3.xyz; q[5]=vec3(a3.w,a4.xy); q[6]=vec3(a4.zw,a5.x); q[7]=a5.yzw;
    gl_Position = vec4((disc.xy + p * disc.z) / size * 2.0 - 1.0, 0.0, 1.0);
  }`;
  const FRAG = `#version 300 es
  precision highp float;
  in vec2 p; flat in float alpha; flat in vec3 q[8]; uniform float gain; out vec4 colour;
  void main() {
    float r = length(p), w = fwidth(r), edge = 1.0 - smoothstep(1.0 - w, 1.0 + w, r);
    if (edge <= 0.0) discard;
    float xx = 0.0, yy = 0.0, xy = 0.0;
    for (int k = 0; k < 8; k++) {
      if (q[k].y <= 0.0) continue;
      vec2 c = vec2(cos(q[k].x), sin(q[k].x)), F = -q[k].y * c + q[k].z * vec2(-c.y, c.x), d = p - c;
      float m = dot(d, d) + 0.012; vec2 h = d / sqrt(m);
      float s = 2.0 * dot(F, h) / (3.14159 * sqrt(m));
      xx -= s * h.x * h.x; yy -= s * h.y * h.y; xy -= s * h.x * h.y;
    }
    float n = gain * sqrt((xx - yy) * (xx - yy) + 4.0 * xy * xy);
    vec3 a = 3.14159 * n * vec3(0.82, 1.0, 1.2), light = sin(a) * sin(a);
    light = mix(vec3(0.55), light, exp(-0.28 * max(n - 1.0, 0.0)));
    float rim = smoothstep(0.80, 0.97, r);
    vec3 glass = mix(vec3(0.098, 0.055, 0.255), vec3(0.360, 0.290, 0.700), rim);
    vec3 c = glass + light * (1.0 - 0.45 * rim) * vec3(1.0, 0.97, 0.98);
    float o = edge * alpha; colour = vec4(min(c, 1.0) * o, o);
  }`;

  class Photoelastic {
    static create(canvas) {
      const gl = canvas.getContext("webgl2", { antialias: false, premultipliedAlpha: true, alpha: true });
      return gl ? new Photoelastic(canvas, gl) : null;
    }
    constructor(canvas, gl) {
      this.canvas = canvas; this.gl = gl;
      const prog = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(prog, s);
      }
      gl.linkProgram(prog); gl.useProgram(prog);
      this.size = gl.getUniformLocation(prog, "size"); this.gain = gl.getUniformLocation(prog, "gain");
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      for (let k = 0; k < 7; k++) {
        gl.enableVertexAttribArray(k + 1); gl.vertexAttribPointer(k + 1, 4, gl.FLOAT, false, FLOATS * 4, k * 16); gl.vertexAttribDivisor(k + 1, 1);
      }
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.data = new Float32Array(0); this.used = new Uint8Array(0); this.n = 0;
    }
    resize(w, h, cap) {
      this.dpr = Math.min(devicePixelRatio || 1, cap || 2); this.w = w; this.h = h;
      this.canvas.width = Math.round(w * this.dpr); this.canvas.height = Math.round(h * this.dpr);
    }
    begin(n) {
      if (this.data.length < n * FLOATS) { this.data = new Float32Array(n * FLOATS * 2); this.used = new Uint8Array(n * 2); }
      this.data.fill(0, 0, n * FLOATS); this.used.fill(0, 0, n); this.n = n;
    }
    disc(i, x, y, r, alpha) { const o = i * FLOATS; this.data[o] = x; this.data[o + 1] = y; this.data[o + 2] = r; this.data[o + 3] = alpha; }
    contact(i, angle, fn, ft) {
      const k = this.used[i]; if (k >= CONTACTS) return;
      this.used[i]++; const o = i * FLOATS + 4 + k * 3; this.data[o] = angle; this.data[o + 1] = fn; this.data[o + 2] = ft;
    }
    end(gain) {
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(this.size, this.w, this.h); gl.uniform1f(this.gain, gain);
      gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.n * FLOATS), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
    }
  }

  /* Used only where WebGL2 is missing. */
  function plainDiscs(canvas, w, h, list) {
    const dpr = Math.min(devicePixelRatio || 1, 2), ctx = canvas.getContext("2d");
    canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const [x, y, r, f] of list) { const c = fringe(Math.min(0.9, f)); ctx.beginPath(); ctx.arc(x, h - y, r, 0, TAU); ctx.fillStyle = `rgb(${c.map((v) => 26 + v * 0.8)})`; ctx.fill(); }
  }

  /* Pointer that presses on a simulation. Vertical swipes still scroll the page. */
  function pressable(canvas, set) {
    const at = (e, on) => { const b = canvas.getBoundingClientRect(); set(on, e.clientX - b.left, b.bottom - e.clientY); };
    let held = false;
    canvas.addEventListener("pointerdown", (e) => { if (e.button) return; held = true; try { canvas.setPointerCapture(e.pointerId); } catch (_) {} at(e, true); });
    canvas.addEventListener("pointermove", (e) => { if (held) at(e, true); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(t, (e) => { if (held) { held = false; at(e, false); } });
  }

  /* Runs a scene only while it is on screen. */
  function play(canvas, scene) {
    let on = false, last = 0, width = 0, height = 0;
    const size = () => { if (canvas.clientWidth !== width || canvas.clientHeight !== height) { width = canvas.clientWidth; height = canvas.clientHeight; scene.resize(canvas.clientWidth, canvas.clientHeight); if (calm) scene.still(); } };
    const loop = (now) => {
      if (!on) return;
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
      if (!document.hidden) scene.frame(dt);
      requestAnimationFrame(loop);
    };
    new IntersectionObserver((e) => {
      const now = e[e.length - 1].isIntersecting; if (now === on) return; on = now;
      if (on) { size(); if (!calm) requestAnimationFrame(loop); }
    }, { rootMargin: "80px" }).observe(canvas);
    addEventListener("resize", () => { if (on) size(); });
  }

  /* ---------- Opening pile ---------- */
  (function hero() {
    const canvas = $("pile"), slider = $("mu"), out = $("mu-out"), light = Photoelastic.create(canvas);
    let W = 0, H, scale, half, sim, seed = Math.floor(Math.random() * 1e6), idle = false, awake = 0;
    const phone = () => W < 760;

    function start() {
      sim = new PileSim({ mu: +slider.value, grains: phone() ? 150 : 440, halfWidth: half, rate: 6, seed: ++seed });
      idle = false; awake = 0;
      if (calm) settle(sim);
    }
    /* Reduced motion: compute the finished pile in short chunks, then draw it once. */
    function settle(job) {
      if (job !== sim) return;
      const t0 = performance.now(), end = job.target / 6 + 90;
      while (!job.settled && job.time < end && performance.now() - t0 < 30) job.step();
      if (job.settled || job.time >= end) { idle = true; draw(); } else setTimeout(settle, 0, job);
    }
    function draw() {
      const n = sim.n, X = (x) => W / 2 + x * scale, Y = (y) => (y + 0.2) * scale;
      if (!light) {
        const load = new Float32Array(n);
        sim.pi.forEach((i, c) => { load[i] += sim.sm[c]; load[sim.pj[c]] += sim.sm[c]; });
        plainDiscs(canvas, W, H, Array.from({ length: n }, (_, i) => [X(sim.x[i]), Y(sim.y[i]), sim.r[i] * scale, load[i] / 90]));
        return;
      }
      light.begin(n);
      for (let i = 0; i < n; i++) light.disc(i, X(sim.x[i]), Y(sim.y[i]), sim.r[i] * scale - 0.4, i < sim.fixed ? 1 : Math.min(1, (sim.time - sim.born[i]) * 1.6));
      for (let c = 0; c < sim.pi.length; c++) {
        const f = sim.sm[c]; if (f < 0.02) continue;
        const i = sim.pi[c], j = sim.pj[c], a = Math.atan2(sim.y[j] - sim.y[i], sim.x[j] - sim.x[i]);
        const t = sim.fn[c] > 0 ? -sim.ft[c] / sim.fn[c] * f : 0;
        light.contact(i, a, f / sim.r[i], t / sim.r[i]); light.contact(j, a + Math.PI, f / sim.r[j], t / sim.r[j]);
      }
      if (sim.finger.on) for (let k = 0; k < sim.touch.length; k += 3) light.contact(sim.touch[k], sim.touch[k + 1], sim.touch[k + 2] / sim.r[sim.touch[k]], 0);
      light.end(phone() ? 0.06 : 0.044);
    }
    const scene = {
      resize(w, h) {
        W = w; H = h; half = phone() ? 14.5 : Math.max(26, w / 56); scale = W / (2 * half);
        if (light) light.resize(W, H); start();
        if (!calm) { while (sim.time < 42) sim.step(); draw(); }
      },
      still() {},
      frame(dt) {
        if (idle) return;
        const steps = Math.ceil(13 * dt / PileSim.DT), t0 = performance.now();
        for (let k = 0; k < steps; k++) { sim.step(); if (k % 16 === 15 && performance.now() - t0 > 9) break; }
        awake += dt;
        if (!sim.finger.on && (sim.settled || awake > 45)) idle = true;
        draw();
      }
    };
    let timer;
    slider.addEventListener("input", () => { out.textContent = (+slider.value).toFixed(2); clearTimeout(timer); timer = setTimeout(start, 250); });
    $("again").addEventListener("click", start);
    pressable(canvas, (on, x, y) => {
      if (calm) return;
      const p = sim.finger; p.tx = (x - W / 2) / scale; p.ty = Math.max(p.r, y / scale);
      if (on && !p.on) { p.x = p.tx; p.y = Math.max(p.ty, sim.surfaceAt(p.x) + p.r); }
      p.on = on; idle = false; awake = 0; sim.calm = 0;
    });
    play(canvas, scene);
    window.__pile = { get sim() { return sim; }, get idle() { return idle; } };
  })();

  /* ---------- Research scenes ---------- */
  const scenes = {
    /* Soft discs in a periodic box that slowly swell until they jam, then relax. */
    jam(canvas) {
      const light = Photoelastic.create(canvas), R = rng(4), KN = 420, DT = 0.008, probe = { on: false, x: 0, y: 0 };
      let W, H, s, Lx, Ly, g = [], base = 1, t = 2.2, swell = 1;
      const wrap = (d, l) => d - l * Math.round(d / l);
      const links = [];
      function step() {
        t += DT * 0.42; swell = base * (1 + 0.041 * Math.sin(t)); links.length = 0;
        for (const a of g) { a.fx = -1.2 * a.vx + (R() - 0.5) * 2.4; a.fy = -1.2 * a.vy + (R() - 0.5) * 2.4; a.push = 0; }
        for (let i = 0; i < g.length; i++) for (let j = 0; j < i; j++) {
          const a = g[i], b = g[j], dx = wrap(b.x - a.x, Lx), q = (a.r + b.r) * swell;
          if (dx > q || dx < -q) continue;
          const dy = wrap(b.y - a.y, Ly), d2 = dx * dx + dy * dy; if (d2 >= q * q) continue;
          const d = Math.sqrt(d2) || 1e-6, nx = dx / d, ny = dy / d, f = Math.max(0, KN * (q - d) - 4 * ((b.vx - a.vx) * nx + (b.vy - a.vy) * ny));
          a.fx -= f * nx; a.fy -= f * ny; b.fx += f * nx; b.fy += f * ny; links.push(i, j, Math.atan2(ny, nx), KN * (q - d));
        }
        for (const a of g) {
          if (probe.on) {
            const dx = a.x - probe.x, dy = a.y - probe.y, q = a.r + 0.9, d = Math.hypot(dx, dy) || 1e-6;
            if (d < q) { const f = Math.min(70, 200 * (q - d)); a.fx += f * dx / d; a.fy += f * dy / d; a.push = f; a.dir = Math.atan2(-dy, -dx); }
          }
          const m = 4 * a.r * a.r; a.vx += a.fx / m * DT; a.vy += a.fy / m * DT;
          a.x = (a.x + a.vx * DT + Lx) % Lx; a.y = (a.y + a.vy * DT + Ly) % Ly;
        }
      }
      function draw() {
        const list = [], own = g.map(() => []);
        g.forEach((a, i) => { for (const ox of [-Lx, 0, Lx]) for (const oy of [-Ly, 0, Ly]) {
          const x = a.x + ox, y = a.y + oy; if (x > -1 && x < Lx + 1 && y > -1 && y < Ly + 1) { own[i].push(list.length); list.push([x * s, y * s, a.r * swell * s - 1]); }
        } });
        if (!light) { const load = g.map(() => 0); for (let k = 0; k < links.length; k += 4) { load[links[k]] += links[k + 3]; load[links[k + 1]] += links[k + 3]; }
          g.forEach((_, i) => own[i].forEach((o) => list[o].push(load[i] / 90))); plainDiscs(canvas, W, H, list); return; }
        light.begin(list.length); list.forEach((d, i) => light.disc(i, d[0], d[1], d[2], 1));
        for (let k = 0; k < links.length; k += 4) {
          const [i, j, a, f] = links.slice(k, k + 4);
          for (const o of own[i]) light.contact(o, a, f / g[i].r, 0); for (const o of own[j]) light.contact(o, a + Math.PI, f / g[j].r, 0);
        }
        g.forEach((a, i) => { if (a.push > 0) for (const o of own[i]) light.contact(o, a.dir, a.push / a.r, 0); });
        light.end(0.024);
      }
      pressable(canvas, (on, x, y) => { probe.on = on; probe.x = x / s; probe.y = y / s; });
      return {
        resize(w, h) {
          W = w; H = h; s = w < 760 ? 64 : 92; Lx = W / s; Ly = H / s; if (light) light.resize(W, H, 1.5);
          g = []; let area = 0;
          while (area < 0.845 * Lx * Ly) { const r = R() < 0.5 ? 0.5 : 0.36; g.push({ x: R() * Lx, y: R() * Ly, vx: 0, vy: 0, r }); area += Math.PI * r * r; }
          base = Math.sqrt(0.845 * Lx * Ly / area);
          t = -1.6; for (let i = 0; i < 500; i++) { step(); for (const a of g) { a.vx *= 0.9; a.vy *= 0.9; } }
          t = 0.2; for (let i = 0; i < 200; i++) step(); draw();
        },
        still() { for (let i = 0; i < 300; i++) step(); draw(); },
        frame() { for (let k = 0; k < 3; k++) step(); draw(); }
      };
    },

    active(canvas) { return swarm(canvas, false); },
    lanes(canvas) { return swarm(canvas, true); },

    /* Random geometric network whose links open one by one until a giant cluster spans it. */
    network(canvas) {
      const R = rng(12), ctx = canvas.getContext("2d"); let W, H, p = [], e = [], nb = [], order = [], t = 0.9, hover = null, shown = -1;
      const shades = Array.from({ length: 28 }, (_, k) => `rgb(${fringe(0.22 + 0.76 * k / 27, 235).map((v) => 20 + v)})`);
      function draw(frac) {
        const open = Math.round(frac * e.length); if (open === shown) return; shown = open;
        const root = p.map((_, i) => i), size = p.map(() => 1), find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
        for (let k = 0; k < open; k++) { let a = find(e[k][0]), b = find(e[k][1]); if (a !== b) { if (size[a] < size[b]) [a, b] = [b, a]; root[b] = a; size[a] += size[b]; } }
        let big = 0; p.forEach((_, i) => { const r = find(i); if (size[r] > size[find(big)]) big = r; }); big = find(big);
        /* Colour the largest cluster by the number of links from its most central node. */
        let from = -1, best = 1e9; p.forEach((q, i) => { const d = Math.hypot(q[0] - W / 2, q[1] - H / 2); if (find(i) === big && d < best) { best = d; from = i; } });
        const hop = new Int32Array(p.length).fill(-1), queue = [from]; hop[from] = 0; let far = 1;
        for (let h = 0; h < queue.length; h++) { const i = queue[h]; for (const [j, k] of nb[i]) if (k < open && hop[j] < 0) { hop[j] = hop[i] + 1; far = Math.max(far, hop[j]); queue.push(j); } }
        ctx.clearRect(0, 0, W, H); ctx.lineCap = "round";
        const bins = shades.map(() => []), dim = [];
        for (let k = 0; k < open; k++) { const h = hop[e[k][0]]; (h < 0 ? dim : bins[Math.min(27, Math.floor(28 * h / (far + 1)))]).push(e[k]); }
        const lines = (list, c, w) => { ctx.beginPath(); for (const [i, j] of list) { ctx.moveTo(p[i][0], p[i][1]); ctx.lineTo(p[j][0], p[j][1]); } ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke(); };
        lines(dim, "#2f6a70", 1.2); bins.forEach((b, k) => b.length && lines(b, shades[k], 2.2));
        ctx.beginPath(); p.forEach((q, i) => { if (hop[i] < 0) { ctx.moveTo(q[0] + 1.8, q[1]); ctx.arc(q[0], q[1], 1.8, 0, TAU); } }); ctx.fillStyle = "#4d8f94"; ctx.fill();
        p.forEach((q, i) => { if (hop[i] >= 0) { ctx.beginPath(); ctx.arc(q[0], q[1], 3, 0, TAU); ctx.fillStyle = shades[Math.min(27, Math.floor(28 * hop[i] / (far + 1)))]; ctx.fill(); } });
      }
      canvas.addEventListener("pointermove", (ev) => { const b = canvas.getBoundingClientRect(); hover = (ev.clientX - b.left) / b.width; });
      canvas.addEventListener("pointerleave", () => { hover = null; });
      return {
        resize(w, h) {
          W = w; H = h; const dpr = Math.min(devicePixelRatio || 1, 2); canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const reach = w < 500 ? 34 : 40, want = Math.round(w * h / (reach * reach * 0.42)); p = []; e = [];
          for (let tries = 0; p.length < want && tries < want * 30; tries++) { const q = [R() * W, R() * H]; if (!p.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < reach * 0.42)) p.push(q); }
          nb = p.map(() => []);
          for (let i = 0; i < p.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]) < reach) e.push([i, j]);
          for (let i = e.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [e[i], e[j]] = [e[j], e[i]]; }
          e.forEach(([i, j], k) => { nb[i].push([j, k]); nb[j].push([i, k]); }); shown = -1;
        },
        still() { draw(0.62); },
        frame(dt) { const goal = hover === null ? 0.52 - 0.2 * Math.cos(t += dt * 0.28) : 0.08 + 0.85 * hover; order[0] = (order[0] || goal) + (goal - (order[0] || goal)) * 0.08; draw(order[0]); }
      };
    }
  };

  /* Soft Brownian discs in a periodic box.
     active: each disc propels itself along a slowly turning heading.
     lanes:  two species are pushed in opposite directions. */
  function swarm(canvas, lanes) {
    const R = rng(lanes ? 31 : 8), ctx = canvas.getContext("2d"), probe = { on: false, x: 0, y: 0 }, HUES = 72, DT = 0.02;
    let W, H, D, Lx, Ly, n, x, y, a, fx, fy, crowd, near, sprites, head, next, nx, ny;
    const gauss = () => Math.sqrt(-2 * Math.log(R() + 1e-9)) * Math.cos(TAU * R());
    /* Active discs brighten as neighbours crowd them; driven discs are coloured by species. */
    const stops = lanes ? [[255, 190, 70], [92, 140, 240]] : [[44, 62, 110], [70, 110, 215], [150, 90, 215], [240, 96, 90], [255, 196, 90], [255, 246, 220]];
    const tint = (k) => { const u = k / (HUES - 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(u)); return stops[i].map((v, c) => Math.round(v + (stops[i + 1][c] - v) * (u - i))); };
    function step() {
      head.fill(-1);
      for (let i = 0; i < n; i++) { const c = Math.min(nx - 1, x[i] / Lx * nx | 0) + nx * Math.min(ny - 1, y[i] / Ly * ny | 0); next[i] = head[c]; head[c] = i; fx[i] = fy[i] = near[i] = 0; }
      for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) for (let i = head[cx + nx * cy]; i >= 0; i = next[i])
        for (let k = 0; k < 5; k++) {
          const ox = k === 0 ? 0 : k === 1 ? 1 : k - 3, oy = k < 2 ? 0 : 1;
          for (let j = k === 0 ? next[i] : head[(cx + ox + nx) % nx + nx * ((cy + oy) % ny)]; j >= 0; j = next[j]) {
            let dx = x[j] - x[i], dy = y[j] - y[i]; dx -= Lx * Math.round(dx / Lx); dy -= Ly * Math.round(dy / Ly);
            const d2 = dx * dx + dy * dy; if (d2 >= 1 || d2 === 0) continue;
            const d = Math.sqrt(d2), f = 22 * (1 - d) / d; fx[i] -= f * dx; fy[i] -= f * dy; fx[j] += f * dx; fy[j] += f * dy; near[i]++; near[j]++;
          }
        }
      const turn = Math.sqrt(2 * 0.006 * DT), shake = Math.sqrt(2 * 0.08 * DT);
      for (let i = 0; i < n; i++) {
        if (probe.on) { const dx = x[i] - probe.x, dy = y[i] - probe.y, d = Math.hypot(dx, dy); if (d < 5) { fx[i] += 6 * dx / (d + 0.1); fy[i] += 6 * dy / (d + 0.1); } }
        const u = lanes ? (i & 1 ? 5 : -5) : Math.cos(a[i]), v = lanes ? 0 : Math.sin(a[i]);
        if (lanes) { fx[i] += shake / DT * gauss(); fy[i] += shake / DT * gauss(); } else a[i] += turn * gauss();
        crowd[i] += (near[i] - crowd[i]) * 0.02;
        x[i] = (x[i] + (u + fx[i]) * DT + Lx) % Lx; y[i] = (y[i] + (v + fy[i]) * DT + Ly) % Ly;
      }
    }
    function draw() {
      ctx.clearRect(0, 0, W, H); const w = D * 1.0;
      for (let i = 0; i < n; i++) {
        const k = lanes ? (i & 1 ? 0 : HUES - 1) : Math.min(HUES - 1, crowd[i] / 6 * HUES | 0);
        ctx.drawImage(sprites, k * 32, 0, 32, 32, x[i] * D - w / 2, y[i] * D - w / 2, w, w);
      }
    }
    pressable(canvas, (on, px, py) => { probe.on = on; probe.x = px / D; probe.y = (H - py) / D; });
    return {
      resize(w, h) {
        W = w; H = h; const dpr = Math.min(devicePixelRatio || 1, 2); canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        D = lanes ? 13 : w < 760 ? 11 : 15; Lx = W / D; Ly = H / D; n = Math.min(3600, Math.round((lanes ? 0.55 : 0.72) * Lx * Ly)); nx = Math.max(3, Math.floor(Lx)); ny = Math.max(3, Math.floor(Ly));
        [x, y, a, fx, fy, crowd, near] = [0, 0, 0, 0, 0, 0, 0].map(() => new Float32Array(n)); next = new Int32Array(n); head = new Int32Array(nx * ny);
        for (let i = 0; i < n; i++) { x[i] = R() * Lx; y[i] = R() * Ly; a[i] = R() * TAU; }
        sprites = document.createElement("canvas"); sprites.width = 32 * HUES; sprites.height = 32; const s = sprites.getContext("2d");
        for (let k = 0; k < HUES; k++) { s.beginPath(); s.arc(k * 32 + 16, 16, 14.5, 0, TAU); s.fillStyle = `rgb(${tint(k)})`; s.fill(); }
        const t0 = performance.now(); for (let i = 0; i < 700 && performance.now() - t0 < 260; i++) step(); draw();
      },
      still() { const t0 = performance.now(); while (performance.now() - t0 < 900) step(); draw(); },
      frame() { const t0 = performance.now(); for (let k = 0; k < 7 && performance.now() - t0 < 9; k++) step(); draw(); }
    };
  }

  /* Small-screen menu */
  const menu = document.querySelector(".menu"), nav = $("nav");
  const toggle = (open) => { nav.classList.toggle("open", open); menu.setAttribute("aria-expanded", open); };
  menu.addEventListener("click", () => toggle(!nav.classList.contains("open")));
  nav.addEventListener("click", () => toggle(false));

  document.querySelectorAll("canvas[data-scene]").forEach((c) => play(c, scenes[c.dataset.scene](c)));
})();
