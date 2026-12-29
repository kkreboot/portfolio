(function () {
  "use strict";
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const BIG = "#3570b2", SMALL = "#e09a3e", INK = "#10203a", TAU = Math.PI * 2;

  /* Draw one simulated pile. View: scale in px per grain, origin at (ox, oy). */
  function drawPile(ctx, sim, scale, ox, oy, forces) {
    const X = (x) => ox + x * scale, Y = (y) => oy - y * scale;
    const discs = (test, colour) => {
      ctx.beginPath();
      for (let i = 0; i < sim.n; i++) if (test(i)) {
        const r = Math.max(0.5, sim.r[i] * scale - 0.35), x = X(sim.x[i]), y = Y(sim.y[i]);
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
      }
      ctx.fillStyle = colour; ctx.fill();
    };
    ctx.globalAlpha = forces ? 0.28 : 1;
    discs((i) => i >= sim.fixed && sim.r[i] > 0.4, BIG);
    discs((i) => i >= sim.fixed && sim.r[i] <= 0.4, SMALL);
    ctx.globalAlpha = 1;
    discs((i) => i < sim.fixed, INK);
    if (!forces) return;
    let sum = 0, k = 0;
    for (const f of sim.fn) if (f > 0) { sum += f; k++; }
    ctx.strokeStyle = INK; ctx.lineCap = "round";
    for (let c = 0; c < sim.fn.length; c++) {
      const f = sim.fn[c] * k / sum, i = sim.pi[c], j = sim.pj[c];
      if (!(f > 0.05)) continue;
      ctx.lineWidth = Math.min(f, 5) * scale * 0.085;
      ctx.beginPath(); ctx.moveTo(X(sim.x[i]), Y(sim.y[i])); ctx.lineTo(X(sim.x[j]), Y(sim.y[j])); ctx.stroke();
    }
  }

  function fit(canvas) {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = canvas.clientWidth, h = canvas.clientHeight, ctx = canvas.getContext("2d");
    canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  /* ---------- Opening pile ---------- */
  (function hero() {
    const canvas = document.getElementById("pile"), slider = document.getElementById("mu"), out = document.getElementById("mu-out");
    let ctx, W, H, scale, half, sim, seed = Math.floor(Math.random() * 1e6), funnel = 4.6, forces = false, visible = true, idle = false, last = 0;

    function layout() {
      const w = canvas.clientWidth;
      if (w === W) return false;
      W = w; half = w < 760 ? 24 : Math.max(36, w / 44); scale = W / (2 * half);
      H = Math.round((w < 760 ? 14 : 17.4) * scale); canvas.style.height = H + "px";
      ctx = fit(canvas).ctx;
      return true;
    }
    function start() {
      sim = new PileSim({ mu: +slider.value, grains: W < 760 ? 280 : 620, halfWidth: half, rate: 6, seed: ++seed });
      funnel = 4.6; idle = false;
      if (calm) settle(sim);
    }
    /* Reduced motion: compute the finished pile in short chunks, then draw it once. */
    function settle(job) {
      if (job !== sim) return;
      const t0 = performance.now();
      while (!job.settled && job.time < job.target / 6 + 90 && performance.now() - t0 < 30) job.step();
      if (job.settled || job.time >= job.target / 6 + 90) { idle = true; draw(); } else setTimeout(settle, 0, job);
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      drawPile(ctx, sim, scale, W / 2, H, forces);
      ctx.fillStyle = INK; ctx.fillRect(0, H - 0.12 * scale, W, scale);
      if (sim.poured < sim.target) {
        const y = H - funnel * scale, s = scale;
        ctx.beginPath(); ctx.moveTo(W / 2 - 4.4 * s, y - 2 * s); ctx.lineTo(W / 2 - 2.1 * s, y); ctx.moveTo(W / 2 + 4.4 * s, y - 2 * s); ctx.lineTo(W / 2 + 2.1 * s, y);
        ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.stroke();
      }
    }
    function frame(now) {
      requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (calm || idle || !visible || document.hidden) return;
      const steps = Math.ceil(14 * dt / PileSim.DT), t0 = performance.now();
      for (let k = 0; k < steps && !sim.settled; k++) { sim.step(); if (k % 16 === 15 && performance.now() - t0 > 9) break; }
      funnel += (Math.max(4.6, sim.peak + 4.6) - funnel) * 0.08;
      if (sim.settled || sim.time > sim.target / 6 + 90) idle = true;
      draw();
    }
    let timer;
    slider.addEventListener("input", () => { out.textContent = (+slider.value).toFixed(2); clearTimeout(timer); timer = setTimeout(start, 250); });
    document.getElementById("again").addEventListener("click", start);
    document.getElementById("forces").addEventListener("click", (e) => { forces = !forces; e.currentTarget.setAttribute("aria-pressed", forces); draw(); });
    new IntersectionObserver((e) => { visible = e[0].isIntersecting; }).observe(canvas);
    addEventListener("resize", () => { if (layout()) start(); });
    layout(); start();
    if (!calm) {
      while (sim.time < 20) sim.step(); // open on a pile that is already growing
      funnel = sim.peak + 4.6; draw(); requestAnimationFrame(frame);
    }
    window.__pile = { get sim() { return sim; }, get idle() { return idle; } };
  })();

  /* ---------- Research drawings ---------- */
  function rng(a) { return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }

  const figures = {
    granular(canvas) {
      const sim = new PileSim({ mu: 0.5, grains: 330, halfWidth: 22, rate: 8, seed: 11 });
      while (!sim.settled && sim.time < 110) sim.step();
      return () => {
        const { ctx, w, h } = fit(canvas), s = Math.max(w / 24, h / 7.2);
        drawPile(ctx, sim, s, w / 2, h - 2, true);
      };
    },
    network(canvas) {
      const R = rng(5), n = 190, p = Array.from({ length: n }, () => [R() * 1.5, R()]), root = p.map((_, i) => i), edges = [];
      const find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]) < 0.106) { edges.push([i, j]); root[find(i)] = find(j); }
      const size = {}; p.forEach((_, i) => { const r = find(i); size[r] = (size[r] || 0) + 1; });
      const giant = +Object.keys(size).reduce((a, b) => (size[a] > size[b] ? a : b));
      return () => {
        const { ctx, w, h } = fit(canvas), X = (q) => q[0] / 1.5 * w, Y = (q) => q[1] * h;
        for (const [i, j] of edges) {
          const g = find(i) === giant; ctx.strokeStyle = g ? INK : "#a3b1c4"; ctx.lineWidth = g ? 1.8 : 1.2;
          ctx.beginPath(); ctx.moveTo(X(p[i]), Y(p[i])); ctx.lineTo(X(p[j]), Y(p[j])); ctx.stroke();
        }
        p.forEach((q, i) => { ctx.beginPath(); ctx.arc(X(q), Y(q), w / 95, 0, TAU); ctx.fillStyle = find(i) === giant ? BIG : SMALL; ctx.fill(); });
      };
    },
    driven(canvas) {
      const R = rng(21), walks = Array.from({ length: 9 }, (_, k) => {
        let x = 0.04, y = 0.14 + k * 0.09; const q = [[x, y]];
        for (let i = 0; i < 260; i++) { x += 0.0033 + (R() - 0.5) * 0.021; y += (R() - 0.5) * 0.03; q.push([x, y]); }
        return q;
      });
      return () => {
        const { ctx, w, h } = fit(canvas);
        walks.forEach((q, k) => {
          const c = k % 3 === 1 ? SMALL : BIG;
          ctx.beginPath(); q.forEach((a, i) => ctx[i ? "lineTo" : "moveTo"](a[0] * w, a[1] * h));
          ctx.strokeStyle = c; ctx.globalAlpha = 0.75; ctx.lineWidth = 1.3; ctx.lineJoin = "round"; ctx.stroke(); ctx.globalAlpha = 1;
          const e = q[q.length - 1]; ctx.beginPath(); ctx.arc(e[0] * w, e[1] * h, w / 75, 0, TAU); ctx.fillStyle = c; ctx.fill();
        });
      };
    },
    /* Vicsek model: each particle steers toward the mean heading of its neighbours, plus noise. */
    active(canvas) {
      const R = rng(9), n = 170, L = 15, H = 10, p = Array.from({ length: n }, () => ({ x: R() * L, y: R() * H, a: R() * TAU }));
      const wrap = (d, l) => d - l * Math.round(d / l);
      const step = () => {
        const next = p.map((q) => {
          let s = 0, c = 0;
          for (const o of p) { const dx = wrap(o.x - q.x, L), dy = wrap(o.y - q.y, H); if (dx * dx + dy * dy < 1.2) { s += Math.sin(o.a); c += Math.cos(o.a); } }
          return Math.atan2(s, c) + (R() - 0.5) * 0.9;
        });
        p.forEach((q, i) => { q.a = next[i]; q.x = (q.x + 0.045 * Math.cos(q.a) + L) % L; q.y = (q.y + 0.045 * Math.sin(q.a) + H) % H; });
      };
      for (let i = 0; i < 150; i++) step();
      let view = null;
      const draw = () => {
        const { ctx, w, h } = view, s = w / L; ctx.clearRect(0, 0, w, h);
        p.forEach((q, i) => {
          const x = q.x * s, y = q.y * s, c = Math.cos(q.a) * s * 0.3, d = Math.sin(q.a) * s * 0.3;
          ctx.beginPath(); ctx.moveTo(x + c * 1.4, y + d * 1.4); ctx.lineTo(x - c - d * 0.6, y - d + c * 0.6); ctx.lineTo(x - c + d * 0.6, y - d - c * 0.6); ctx.closePath();
          ctx.fillStyle = i % 4 ? BIG : SMALL; ctx.fill();
        });
      };
      if (!calm) {
        let on = false, skip = 0;
        new IntersectionObserver((e) => { on = e[0].isIntersecting; }).observe(canvas);
        const loop = () => { requestAnimationFrame(loop); if (on && !document.hidden && (skip ^= 1)) { step(); draw(); } };
        requestAnimationFrame(loop);
      }
      return () => { view = fit(canvas); draw(); };
    }
  };

  const ready = [];
  const watch = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) {
      watch.unobserve(e.target);
      const paint = figures[e.target.dataset.figure](e.target); ready.push(paint); paint();
    }
  }, { rootMargin: "300px" });
  document.querySelectorAll("canvas[data-figure]").forEach((c) => watch.observe(c));
  let wide = innerWidth;
  addEventListener("resize", () => { if (innerWidth !== wide) { wide = innerWidth; ready.forEach((f) => f()); } });
})();
