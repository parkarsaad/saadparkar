/* snow.js — interactive snow for the portfolio (Canvas 2D, vanilla JS).
 *
 *  - Falling snow on a transparent, non-interactive full-viewport canvas.
 *  - Snow gradually settles on the upper edges of selected headings. The
 *    resting surface is measured from the real glyph shapes of the existing
 *    text (nothing in the DOM is changed or restyled).
 *  - Cursor / touch loosens the snow; it slides, breaks apart and falls.
 *
 * Self-contained: delete this file, css/snow.css and their two tags to remove it.
 * Disable without deleting:  ?snow=0 in the URL (remembered), Snow.disable() in
 * the console, or window.SNOW_CONFIG = { enabled:false } before this script.
 * Re-enable with ?snow=1 or Snow.enable().
 */
(function () {
  "use strict";

  var cfg = window.SNOW_CONFIG || {};
  var KEY = "sp-snow";
  var doc = document, root = doc.documentElement;

  /* ---------- on / off switches ---------- */
  function store(v) { try { sessionStorage.removeItem(KEY); localStorage[v ? "removeItem" : "setItem"](KEY, "off"); } catch (e) {} }
  var q = /[?&]snow=(0|1|off|on)\b/.exec(location.search);
  if (q) store(q[1] === "1" || q[1] === "on");
  var stored = false; try { stored = localStorage.getItem(KEY) === "off"; } catch (e) {}
  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)");
  var now0 = new Date(), mo0 = now0.getMonth(), dy0 = now0.getDate();
  var inSeason = (mo0 === 11 && dy0 >= 10) || (mo0 === 0 && dy0 <= 6);          // Dec 10 – Jan 6
  var forced = /[?&]snow=(1|on)\b/.test(location.search) || cfg.season === false;
  if (cfg.enabled === false || stored || (reduce && reduce.matches) || (!inSeason && !forced)) {
    window.Snow = { enable: function () { store(true); location.reload(); }, disable: function () {}, running: false };
    return;
  }

  var TARGETS = cfg.targets || "[data-snow], .hero__title, .chapter__t";
  var STEP = 2;                       // px per surface column
  var DEPOSIT = cfg.deposit || 3.2;  // px of snow added per landing flake
  var MAX_DEBRIS = 360;

  var canvas, ctx, W = 0, H = 0, dpr = 1;
  var flakes = [], debris = [], sprites = {};
  var surfaces = [];                  // one per text node inside a target
  var raf = 0, last = 0, now = 0, running = false, started = false;
  var wind = 0, gust = 0, lastScroll = 0;
  var io, ro, mo, rebuildT = 0;
  var pointer = { x: -999, y: -999, t: 0, down: false };

  /* ---------- helpers ---------- */
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* soft sprites, pre-rendered once so each frame is just drawImage */
  function makeSprites() {
    function cv(s) { var c = doc.createElement("canvas"); c.width = c.height = s; return c; }
    var s = 64, c = cv(s), g = c.getContext("2d");
    var gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(243,245,245,1)"); gr.addColorStop(0.45, "rgba(243,245,245,.8)"); gr.addColorStop(1, "rgba(243,245,245,0)");
    g.fillStyle = gr; g.fillRect(0, 0, s, s); sprites.dot = c;

    c = cv(s); g = c.getContext("2d");                       // six-armed crystal
    g.translate(32, 32); g.strokeStyle = "rgba(243,245,245,.95)"; g.lineCap = "round";
    g.lineWidth = 3.2;
    for (var i = 0; i < 6; i++) {
      g.save(); g.rotate(i * Math.PI / 3);
      g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -27); g.stroke();
      g.lineWidth = 2.2; g.beginPath(); g.moveTo(0, -15); g.lineTo(-7, -22); g.moveTo(0, -15); g.lineTo(7, -22); g.stroke();
      g.restore(); g.lineWidth = 3.2;
    }
    g.fillStyle = "rgba(243,245,245,.9)"; g.beginPath(); g.arc(0, 0, 4, 0, 7); g.fill();
    sprites.crystal = c;

    c = cv(s); g = c.getContext("2d"); g.fillStyle = "rgba(243,245,245,.97)";  // irregular chunk
    g.beginPath();
    for (var k = 0; k < 9; k++) {
      var a = k / 9 * Math.PI * 2, r = 20 + Math.sin(k * 2.3 + 1) * 6 + (k % 2) * 4;
      g[k ? "lineTo" : "moveTo"](32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
    }
    g.closePath(); g.fill(); sprites.chunk = c;
  }

  /* ---------- canvas ---------- */
  function setup() {
    canvas = doc.createElement("canvas");
    canvas.className = "snow-canvas";
    canvas.setAttribute("aria-hidden", "true");
    doc.body.appendChild(canvas);
    ctx = canvas.getContext("2d");
    makeSprites();
    resize();
  }

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    var n = Math.round(clamp(W * H / 15000, 34, 128) * (cfg.density || 1));
    while (flakes.length < n) flakes.push(newFlake(true));      // object pool: grow …
    flakes.length = n;                                           // … or shrink
    for (var i = 0; i < flakes.length; i++) if (flakes[i].x > W) flakes[i].x = rnd(0, W);
  }

  function newFlake(anywhere) {
    var z = Math.pow(Math.random(), 0.8);                         // depth 0 (far) … 1 (near)
    var f = { x: 0, y: 0, z: z, r: 0, vy: 0, amp: 0, fq: 0, ph: 0, rot: 0, vr: 0, a: 0, kind: 0 };
    resetFlake(f, anywhere); return f;
  }
  function resetFlake(f, anywhere) {
    var z = f.z = Math.pow(Math.random(), 0.8);
    f.x = rnd(0, W); f.y = anywhere ? rnd(-10, H) : rnd(-30, -4);
    f.r = 0.8 + Math.pow(z, 1.5) * 2.7;                           // size by depth
    f.vy = 20 + z * 52 + rnd(-5, 5);                              // speed by depth
    f.a = 0.22 + z * 0.62 + rnd(-0.05, 0.05);                     // opacity by depth
    f.amp = rnd(8, 26); f.fq = rnd(0.5, 1.5); f.ph = rnd(0, 6.28);
    f.rot = rnd(0, 6.28); f.vr = rnd(-1.1, 1.1);
    f.kind = f.r > 2.4 && Math.random() < 0.55 ? 1 : 0;           // large ones get crystal arms
  }

  /* ---------- text surfaces: measure the real glyph tops ---------- */
  var glyphCache = {};
  var meas = doc.createElement("canvas"), mctx = meas.getContext("2d", { willReadFrequently: true });

  // Row of the first inked pixel for every pixel column of a glyph (cached).
  function glyphProfile(ch, font, size, w, asc) {
    var key = font + "|" + ch + "|" + Math.round(w);
    if (glyphCache[key]) return glyphCache[key];
    var pad = Math.ceil(size * 0.3), m = Math.ceil(size * 0.4);
    var cw = Math.ceil(w) + pad * 2, chh = Math.ceil(size * 1.8) + m;
    meas.width = cw; meas.height = chh;
    mctx.clearRect(0, 0, cw, chh);
    mctx.font = font; mctx.textBaseline = "alphabetic"; mctx.fillStyle = "#000";
    mctx.fillText(ch, pad, m + asc);
    var data = mctx.getImageData(0, 0, cw, chh).data, rows = new Int16Array(cw);
    for (var x = 0; x < cw; x++) {
      rows[x] = -9999;
      for (var y = 0; y < chh; y++) if (data[(y * cw + x) * 4 + 3] > 70) { rows[x] = y - m; break; }
    }
    return (glyphCache[key] = { rows: rows, pad: pad });
  }

  function mkStrip(T, ox, cap) {
    var n = T.length, S = new Float32Array(n), N = new Float32Array(n), F = new Float32Array(n), minT = Infinity, maxT = -Infinity;
    for (var q = 0; q < n; q++) {
      N[q] = Math.random();
      if (T[q] !== Infinity) { minT = Math.min(minT, T[q]); maxT = Math.max(maxT, T[q]); }
      var a0 = T[Math.max(0, q - 2)], a1 = T[Math.min(n - 1, q + 2)];
      var sl = (a0 === Infinity || a1 === Infinity) ? 0.5 : Math.abs(a1 - a0) / (4 * STEP);
      F[q] = clamp(1 - sl / 0.8, 0, 1);
    }
    return { ox: ox, n: n, T: T, S: S, N: N, F: F, minT: minT, maxT: maxT, cap: cap };
  }

  function textNodes(el) {
    var out = [], tw = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) if (/\S/.test(tw.currentNode.data) && !tw.currentNode.parentElement.closest(".st-sr")) out.push(tw.currentNode);
    return out;
  }

  function buildSurface(node, el) {
    var par = node.parentElement, cs = getComputedStyle(par);
    var size = parseFloat(cs.fontSize);
    var font = cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
    mctx.font = font;
    var asc = mctx.measureText("Hg").fontBoundingBoxAscent || size * 0.85;
    var rng = doc.createRange(); rng.selectNodeContents(node);
    var A = rng.getBoundingClientRect();
    var txt = node.data, tt = cs.textTransform, lines = {};
    for (var i = 0; i < txt.length; i++) {
      var ch = txt[i]; if (/\s/.test(ch)) continue;
      var r2 = doc.createRange(); r2.setStart(node, i); r2.setEnd(node, i + 1);
      var rc = r2.getClientRects()[0]; if (!rc || !rc.width) continue;
      if (tt === "uppercase") ch = ch.toUpperCase(); else if (tt === "lowercase") ch = ch.toLowerCase();
      var lk = Math.round(rc.top / 3);
      (lines[lk] = lines[lk] || []).push({ ch: ch, l: rc.left - A.left, t: rc.top - A.top, w: rc.width });
    }
    var strips = [];
    Object.keys(lines).forEach(function (k) {
      var cs2 = lines[k], minL = 1e9, maxR = -1e9, c;
      for (c = 0; c < cs2.length; c++) { minL = Math.min(minL, cs2[c].l); maxR = Math.max(maxR, cs2[c].l + cs2[c].w); }
      var ox = Math.floor(minL) - 6, n = Math.ceil((maxR - ox) / STEP) + 6;
      var T = new Float32Array(n).fill(Infinity), minT = Infinity, maxT = -Infinity;
      for (c = 0; c < cs2.length; c++) {
        var g = glyphProfile(cs2[c].ch, font, size, cs2[c].w, asc), rows = g.rows;
        for (var px = 0; px < rows.length; px++) {
          if (rows[px] === -9999) continue;
          var col = Math.floor((cs2[c].l + (px - g.pad) - ox) / STEP);
          if (col < 0 || col >= n) continue;
          var y = cs2[c].t + rows[px];
          if (y < T[col]) T[col] = y;
        }
      }
      var S = new Float32Array(n), N = new Float32Array(n), F = new Float32Array(n);
      for (var j = 0; j < n; j++) {
        N[j] = Math.random();
        if (T[j] !== Infinity) { minT = Math.min(minT, T[j]); maxT = Math.max(maxT, T[j]); }
      }
      if (minT === Infinity) return;
      // flatness: snow only clings where the glyph top is close to level
      for (var q = 0; q < n; q++) {
        var a0 = T[Math.max(0, q - 2)], a1 = T[Math.min(n - 1, q + 2)];
        var sl = (a0 === Infinity || a1 === Infinity) ? 0.5 : Math.abs(a1 - a0) / (4 * STEP);
        F[q] = clamp(1 - sl / 0.8, 0, 1);
      }
      strips.push({ ox: ox, n: n, T: T, S: S, N: N, F: F, minT: minT, maxT: maxT,
        cap: clamp(size * 0.06, 2.4, 15) });
    });
    return { node: node, el: el, rng: rng, strips: strips, ax: 0, ay: 0, vis: false, since: 0, reveal: node.parentElement.closest(".reveal") };
  }

  function build() {
    surfaces = [];
    var els = doc.querySelectorAll(TARGETS);
    for (var i = 0; i < els.length; i++) {
      var nodes = textNodes(els[i]);
      for (var k = 0; k < nodes.length; k++) { var s = buildSurface(nodes[k], els[i]); if (s.strips.length) surfaces.push(s); }
    }
    observe(els);
  }

  var visibleEls = new Set();
  function observe(els) {
    if (io) io.disconnect();
    if (!("IntersectionObserver" in window)) { for (var i = 0; i < els.length; i++) visibleEls.add(els[i]); return; }
    io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { e.isIntersecting ? visibleEls.add(e.target) : visibleEls.delete(e.target); });
    }, { rootMargin: "80px" });
    for (var j = 0; j < els.length; j++) io.observe(els[j]);
    if (ro) ro.disconnect();
    if ("ResizeObserver" in window) {
      var first = true;
      ro = new ResizeObserver(function () { if (first) { first = false; return; } scheduleRebuild(); });
      for (var m = 0; m < els.length; m++) ro.observe(els[m]);
    }
  }
  function scheduleRebuild() { clearTimeout(rebuildT); rebuildT = setTimeout(build, 250); }

  /* ---------- snow landing / hover physics ---------- */
  function active(s) {
    if (!visibleEls.has(s.el)) return false;
    var chr = s.node && s.node.parentElement && s.node.parentElement.closest(".st-c");   // scroll-typed text: snow only rests on letters already written
    if (chr && !chr.classList.contains("on")) { s.since = 0; return false; }
    if (s.reveal && !s.reveal.classList.contains("is-in") && root.classList.contains("js")) { s.since = 0; return false; }
    if (!s.since) s.since = now;
    return now - s.since > 1100;
  }

  function deposit(st, c, amount) {
    for (var k = -2; k <= 2; k++) {
      var i = c + k; if (i < 0 || i >= st.n || st.T[i] === Infinity) continue;
      var w = k === 0 ? 0.42 : Math.abs(k) === 1 ? 0.22 : 0.07;
      var lim = st.cap * (0.7 + 0.6 * st.N[i]) * st.F[i];
      st.S[i] = Math.min(lim, st.S[i] + amount * w * (0.6 + st.N[i] * 0.8));
    }
  }

  function spawnDebris(x, y, vx, vy, r, chunk) {
    var d = null;
    if (debris.length < MAX_DEBRIS) { d = {}; debris.push(d); }
    else { for (var i = 0; i < debris.length; i++) if (debris[i].life <= 0) { d = debris[i]; break; } }
    if (!d) return;
    d.x = x; d.y = y; d.vx = vx; d.vy = vy; d.r = r; d.chunk = chunk;
    d.rot = rnd(0, 6.28); d.vr = rnd(-4, 4); d.life = rnd(2.2, 3.6); d.max = d.life; d.a = chunk ? 0.95 : 0.85;
  }

  function poke(px, py, vx, vy) {
    var speed = Math.sqrt(vx * vx + vy * vy), R = pointer.touch ? 62 : 44, spawned = 0;
    gust += clamp(vx, -1400, 1400) * 0.0035;
    for (var si = 0; si < surfaces.length; si++) {
      var s = surfaces[si]; if (!s.vis || !s.live) continue;
      for (var t = 0; t < s.strips.length; t++) {
        var st = s.strips[t];
        if (px < s.ax + st.ox - R || px > s.ax + st.ox + st.n * STEP + R) continue;
        if (py < s.ay + st.minT - st.cap - R || py > s.ay + st.maxT + R * 0.7) continue;
        var c0 = Math.max(0, Math.floor((px - R - s.ax - st.ox) / STEP)), c1 = Math.min(st.n - 1, Math.ceil((px + R - s.ax - st.ox) / STEP));
        for (var c = c0; c <= c1; c++) {
          var h = st.S[c]; if (h < 0.15 || st.T[c] === Infinity) continue;
          var cx = s.ax + st.ox + c * STEP + 1, dx = cx - px, d = Math.abs(dx);
          if (d > R) continue;
          var top = s.ay + st.T[c] - h;
          if (py < top - R || py > s.ay + st.T[c] + R * 0.7) continue;
          var fall = 1 - d / R;
          var take = Math.min(h, h * (0.18 + 0.5 * fall * (0.35 + Math.min(speed, 1600) / 1600)));
          if (take < 0.05) continue;
          st.S[c] = h - take;
          var big = h > st.cap * 0.62;
          var count = big ? 2 + (Math.random() * 2 | 0) : (Math.random() < 0.55 ? 1 : 0);
          for (var k = 0; k < count && spawned < 22; k++, spawned++) {
            var dir = dx >= 0 ? 1 : -1;
            spawnDebris(cx + rnd(-2, 2), top + rnd(0, 2),
              dir * rnd(8, 55) * (0.4 + fall) + vx * 0.04 + rnd(-18, 18),
              big ? rnd(-70, 10) : rnd(-18, 8),
              big ? rnd(1.5, 2.9) : rnd(0.7, 1.5), big);
          }
        }
      }
    }
  }

  /* ---------- main loop ---------- */
  function frame(ts) {
    raf = requestAnimationFrame(frame);
    var dt = last ? Math.min((ts - last) / 1000, 0.05) : 0.016; last = ts; now = ts;
    var tsec = ts / 1000, i, f;

    // scroll parallax (depth)
    var sy = window.pageYOffset, dScroll = sy - lastScroll; lastScroll = sy;

    // wind: slow natural variation + cursor gusts
    gust *= Math.exp(-dt * 1.4);
    wind = (Math.sin(tsec * 0.21) * 0.6 + Math.sin(tsec * 0.57 + 2) * 0.4) * 16 + gust;

    // measure visible surfaces once per frame
    for (i = 0; i < surfaces.length; i++) {
      var s = surfaces[i];
      s.vis = visibleEls.has(s.el);
      if (!s.vis) { s.live = false; continue; }
      var A = s.rng.getBoundingClientRect(); s.ax = A.left; s.ay = A.top;
      s.live = active(s);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // snowflakes
    for (i = 0; i < flakes.length; i++) {
      f = flakes[i];
      f.x += (wind * (0.25 + f.z) + Math.sin(tsec * f.fq + f.ph) * f.amp * (0.5 + f.z * 0.6)) * dt;
      f.y += f.vy * dt - dScroll * f.z * 0.18;
      f.rot += f.vr * dt;
      if (f.x < -10) f.x = W + 10; else if (f.x > W + 10) f.x = -10;
      if (f.y > H + 10) { resetFlake(f, false); continue; }
      if (f.y < -40) f.y += H + 50;

      // pointer gently stirs nearby flakes
      var pdx = f.x - pointer.x, pdy = f.y - pointer.y;
      if (pdx * pdx + pdy * pdy < 9000 && now - pointer.t < 120) { f.x += pdx * 0.012; f.y += pdy * 0.006; }

      // settle on text
      if (f.z > 0.25 && settle(f, dt)) { resetFlake(f, false); continue; }

      var size = f.r * (f.kind ? 3.4 : 2.7);
      ctx.globalAlpha = f.a;
      if (f.kind) {
        ctx.setTransform(dpr * Math.cos(f.rot), dpr * Math.sin(f.rot), -dpr * Math.sin(f.rot), dpr * Math.cos(f.rot), f.x * dpr, f.y * dpr);
        ctx.drawImage(sprites.crystal, -size / 2, -size / 2, size, size);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else {
        ctx.drawImage(sprites.dot, f.x - size / 2, f.y - size / 2, size, size);
      }
    }

    // debris (released snow)
    for (i = 0; i < debris.length; i++) {
      var d = debris[i]; if (d.life <= 0) continue;
      d.vy += 560 * dt; d.vx *= 1 - 0.9 * dt; d.vx += wind * 0.2 * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.rot += d.vr * dt; d.life -= dt;
      if (d.y > H + 30) { d.life = 0; continue; }
      var sz = d.r * 2.6, al = d.a * Math.min(1, d.life / 0.7);
      ctx.globalAlpha = al;
      ctx.setTransform(dpr * Math.cos(d.rot), dpr * Math.sin(d.rot), -dpr * Math.sin(d.rot), dpr * Math.cos(d.rot), d.x * dpr, d.y * dpr);
      ctx.drawImage(d.chunk ? sprites.chunk : sprites.dot, -sz / 2, -sz / 2, sz, sz);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.globalAlpha = 1;

    ensureNav();
    drawPiles();
    if (phone.matches && nav && ice.cv) drawIce(dt);
  }

  function settle(f, dt) {
    for (var i = 0; i < surfaces.length; i++) {
      var s = surfaces[i]; if (!s.live) continue;
      for (var t = 0; t < s.strips.length; t++) {
        var st = s.strips[t];
        var rx = f.x - s.ax - st.ox; if (rx < 0 || rx >= st.n * STEP) continue;
        var ry = f.y - s.ay; if (ry < st.minT - st.cap - 3 || ry > st.maxT + 10) continue;
        var c = (rx / STEP) | 0, T = st.T[c]; if (T === Infinity) continue;
        var surf = T - st.S[c];
        if (ry >= surf && ry <= surf + 9 + f.vy * dt) {
          deposit(st, c, DEPOSIT * (0.6 + f.r * 0.25));
          return true;
        }
      }
    }
    return false;
  }

  function drawPiles() {
    ctx.fillStyle = "rgba(243,245,245,.96)";
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1; ctx.lineJoin = "round"; ctx.lineCap = "round";
    for (var i = 0; i < surfaces.length; i++) {
      var s = surfaces[i]; if (!s.vis || !s.live) continue;
      if (s.ay > H + 40 || s.ay < -600) continue;
      for (var t = 0; t < s.strips.length; t++) {
        var st = s.strips[t], c = 0, n = st.n, S = st.S, T = st.T;
        while (c < n) {
          while (c < n && !(S[c] > 0.12 && T[c] !== Infinity)) c++;
          if (c >= n) break;
          var a = c; while (c < n && S[c] > 0.12 && T[c] !== Infinity) c++;
          var b = c - 1, xs = [], ys = [], yb = [], k;
          var from = Math.max(0, a - 1), to = Math.min(n - 1, b + 1);
          for (k = from; k <= to; k++) {
            var h = (k > 0 ? S[k - 1] : 0) * 0.25 + S[k] * 0.5 + (k < n - 1 ? S[k + 1] : 0) * 0.25;
            if (k === from || k === to) h *= 0.35;
            var Tk = T[k] === Infinity ? (T[k < a ? a : b]) : T[k];
            xs.push(s.ax + st.ox + k * STEP + 1);
            ys.push(s.ay + Tk - h);
            yb.push(s.ay + Tk + 1.5);
          }
          if (xs.length < 2) continue;
          ctx.beginPath(); ctx.moveTo(xs[0], yb[0]); ctx.lineTo(xs[0], ys[0]);
          for (k = 1; k < xs.length - 1; k++) ctx.quadraticCurveTo(xs[k], ys[k], (xs[k] + xs[k + 1]) / 2, (ys[k] + ys[k + 1]) / 2);
          ctx.lineTo(xs[xs.length - 1], ys[ys.length - 1]);
          ctx.lineTo(xs[xs.length - 1], yb[yb.length - 1]);
          for (k = xs.length - 2; k >= 0; k--) ctx.lineTo(xs[k], yb[k]);
          ctx.closePath(); ctx.fill();
          // soft cool shade where the snow meets the letter, so it reads on light text too
          ctx.save(); ctx.strokeStyle = "rgba(150,175,195,.4)"; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(xs[0], yb[0] - 0.5);
          for (k = 1; k < xs.length; k++) ctx.lineTo(xs[k], yb[k] - 0.5);
          ctx.stroke(); ctx.restore();
          // faint highlight along the crest
          ctx.beginPath(); ctx.moveTo(xs[0], ys[0] - 0.3);
          for (k = 1; k < xs.length - 1; k++) ctx.quadraticCurveTo(xs[k], ys[k] - 0.3, (xs[k] + xs[k + 1]) / 2, (ys[k] + ys[k + 1]) / 2 - 0.3);
          ctx.stroke();
        }
      }
    }
  }

  /* ---------- input (never blocks the page; all listeners passive) ---------- */
  function onMove(x, y, touch) {
    var t = performance.now(), dt = Math.max(1, t - pointer.t) / 1000;
    var vx = (x - pointer.x) / dt, vy = (y - pointer.y) / dt;
    if (now - pointer.t > 200) { vx = 0; vy = 0; }
    pointer.x = x; pointer.y = y; pointer.t = t; pointer.touch = !!touch;
    if (running) poke(x, y, vx, vy);
  }
  function bindInput() {
    window.addEventListener("pointermove", function (e) { onMove(e.clientX, e.clientY, e.pointerType === "touch"); }, { passive: true });
    window.addEventListener("touchstart", function (e) { var p = e.touches[0]; if (p) onMove(p.clientX, p.clientY, true); }, { passive: true });
    window.addEventListener("touchmove", function (e) { var p = e.touches[0]; if (p) onMove(p.clientX, p.clientY, true); }, { passive: true });
  }

  /* ---------- phone tab bar: snow settles on top, the bar slowly freezes, a tap cracks the ice ---------- */
  var phone = window.matchMedia("(max-width: 767px)");
  var nav = null, navSurf = null, navW = 0;
  var ice = { cv: null, cx: null, f: 0, t0: 0, brk: -1, bx: 0, by: 0, cracks: [], shards: [], seeds: null, dots: null, dirty: true, H: 220 };
  var FREEZE_MS = cfg.freezeMs || 34000;

  function rand(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  function buildNavSurface() {
    var R = nav.getBoundingClientRect(); navW = R.width;
    var n = Math.ceil(R.width / STEP), T = new Float32Array(n), rad = R.height / 2;
    for (var i = 0; i < n; i++) {
      var x = i * STEP + 1, e = Math.min(x, R.width - x);
      T[i] = e >= rad ? 0 : rad - Math.sqrt(Math.max(0, rad * rad - (rad - e) * (rad - e)));
    }
    var old = navSurf;
    navSurf = { node: null, el: nav, rng: { getBoundingClientRect: function () { return nav.getBoundingClientRect(); } },
      strips: [mkStrip(T, 0, 6.5)], ax: R.left, ay: R.top, vis: true, live: false, since: 0, reveal: null, isNav: true };
    surfaces = surfaces.filter(function (x) { return !x.isNav; }); surfaces.push(navSurf);
    visibleEls.add(nav);
  }

  function ensureNav() {
    if (!phone.matches) { if (navSurf) { surfaces = surfaces.filter(function (x) { return !x.isNav; }); navSurf = null; } if (ice.cv) ice.cv.style.display = "none"; return; }
    if (!nav) { nav = doc.querySelector(".mnav"); if (!nav) return; }
    if (!navSurf || Math.abs(nav.getBoundingClientRect().width - navW) > 1) buildNavSurface();
    else if (surfaces.indexOf(navSurf) < 0) surfaces.push(navSurf);   // text rebuilds reset the list
    if (!ice.cv) {
      ice.cv = doc.createElement("canvas"); ice.cv.className = "snow-ice"; ice.cv.setAttribute("aria-hidden", "true");
      doc.body.appendChild(ice.cv); ice.cx = ice.cv.getContext("2d"); ice.t0 = now; ice.dirty = true;
      nav.addEventListener("pointerdown", function (e) { iceBreak(e.clientX, e.clientY); }, { passive: true });
    }
    ice.cv.style.display = "";
    var w = W * dpr | 0, h = ice.H * dpr | 0;
    if (ice.cv.width !== w || ice.cv.height !== h) { ice.cv.width = w; ice.cv.height = h; ice.seeds = null; ice.dirty = true; }
  }

  function pillPoint(P, x0, y0, w, h, s) {      // point + inward normal at arc-length s of the pill outline
    var r = h / 2, L = w - 2 * r, arc = Math.PI * r;
    s = ((s % P) + P) % P;
    if (s < L) return { x: x0 + r + s, y: y0, nx: 0, ny: 1 };
    s -= L; if (s < arc) { var a = -Math.PI / 2 + s / r; return { x: x0 + w - r + Math.cos(a) * r, y: y0 + r + Math.sin(a) * r, nx: -Math.cos(a), ny: -Math.sin(a) }; }
    s -= arc; if (s < L) return { x: x0 + w - r - s, y: y0 + h, nx: 0, ny: -1 };
    s -= L; var b = Math.PI / 2 + s / r; return { x: x0 + r + Math.cos(b) * r, y: y0 + r + Math.sin(b) * r, nx: -Math.cos(b), ny: -Math.sin(b) };
  }
  function pillPath(c, x0, y0, w, h) { var r = h / 2; c.beginPath(); c.moveTo(x0 + r, y0); c.arcTo(x0 + w, y0, x0 + w, y0 + h, r); c.arcTo(x0 + w, y0 + h, x0, y0 + h, r); c.arcTo(x0, y0 + h, x0, y0, r); c.arcTo(x0, y0, x0 + w, y0, r); c.closePath(); }

  function seedFrost(w, h) {
    var rg = rand(11), P = 2 * (w - h) + Math.PI * h, seeds = [], dots = [], i;
    for (i = 0; i < 120; i++) seeds.push({ s: i / 120 * P + rg() * 6, thr: rg() * 0.92, len: 7 + rg() * 19, ang: (rg() - 0.5) * 0.9, b1: rg() * 0.6 + 0.3, side: rg() < 0.5 ? -1 : 1 });
    for (i = 0; i < 260; i++) { var a = rg() * w, b = rg() * h; dots.push({ x: a, y: b, thr: rg(), r: 0.5 + rg() * 1.3 }); }
    ice.seeds = seeds; ice.dots = dots; ice.P = P;
  }

  function iceBreak(x, y) {
    if (ice.f < 0.22 || ice.brk >= 0) return;
    var R = nav.getBoundingClientRect(), oy = H - ice.H, rg = Math.random;
    ice.brk = 0; ice.bx = x; ice.by = y - oy; ice.cracks = []; ice.shards = [];
    var n = 8 + (rg() * 3 | 0);
    for (var i = 0; i < n; i++) {                       // jagged crack rays from the tap
      var a = i / n * Math.PI * 2 + rg() * 0.5, len = 50 + rg() * 120 * ice.f, pts = [[0, 0]], d = 0, ang = a;
      while (d < len) { d += 8 + rg() * 12; ang += (rg() - 0.5) * 0.9; pts.push([Math.cos(ang) * d, Math.sin(ang) * d]); }
      ice.cracks.push(pts);
    }
    for (var k = 0; k < 20; k++) {                      // ice shards
      var sa = rg() * Math.PI * 2, sp = 90 + rg() * 260, sz = 5 + rg() * 12 * (0.6 + ice.f);
      ice.shards.push({ x: x + (rg() - 0.5) * 90, y: ice.by + (rg() - 0.5) * 36, vx: Math.cos(sa) * sp * 0.8, vy: Math.sin(sa) * sp * 0.4 - 80, r: sz, rot: rg() * 6.28, vr: (rg() - 0.5) * 9, a: 0.92, v: [rg(), rg(), rg()] });
    }
    try { if (navigator.vibrate) navigator.vibrate([14, 28, 9]); } catch (e) {}
    // loosen the snow sitting on the bar too
    poke(x, R.top + 2, 900, 0);
  }

  function drawIce(dt) {
    var c = ice.cx; if (!c) return;
    if (ice.brk >= 0) { ice.brk += dt; ice.dirty = true; if (ice.brk > 1.6) { ice.brk = -1; ice.f = 0; ice.t0 = now; ice.shards = []; } }
    else {
      var f2 = clamp((now - ice.t0) / FREEZE_MS, 0, 1); if (f2 !== ice.f) { ice.f = f2; ice.dirty = ice.dirty || (Math.abs(f2 - (ice._lf || -1)) > 0.004); }
    }
    var R = nav.getBoundingClientRect(), oy = H - ice.H;
    if (!ice.dirty && !ice.shards.length && Math.abs(R.top - (ice._lt || 0)) < 0.5) return;
    ice._lt = R.top; ice._lf = ice.f; ice.dirty = false;
    var x0 = R.left, y0 = R.top - oy, w = R.width, h = R.height;
    if (!ice.seeds || ice._w !== w) { seedFrost(w, h); ice._w = w; }
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, ice.H);
    var f = ice.f, shat = ice.brk >= 0 ? clamp(ice.brk / 0.55, 0, 1) : 0, k = 1 - shat * shat, fa = f * k, i;
    if (fa > 0.01) {
      c.save(); pillPath(c, x0, y0, w, h); c.clip();
      var g = c.createLinearGradient(x0, y0, x0 + w * 0.6, y0 + h * 1.6);          // pale frosted coat + soft sheen
      g.addColorStop(0, "rgba(205,230,247," + (0.09 * fa) + ")"); g.addColorStop(0.5, "rgba(235,246,252," + (0.04 * fa) + ")"); g.addColorStop(1, "rgba(190,222,242," + (0.09 * fa) + ")");
      c.fillStyle = g; c.fillRect(x0, y0, w, h);
      c.lineJoin = "round"; c.strokeStyle = "rgba(210,234,248," + (0.11 * fa) + ")"; c.lineWidth = 16; pillPath(c, x0, y0, w, h); c.stroke();
      c.strokeStyle = "rgba(235,247,253," + (0.14 * fa) + ")"; c.lineWidth = 7; pillPath(c, x0, y0, w, h); c.stroke();
      for (i = 0; i < ice.dots.length; i++) { var d = ice.dots[i]; if (f > d.thr * 0.9) { c.fillStyle = "rgba(235,246,252," + (0.32 * fa * Math.min(1, (f - d.thr * 0.9) * 5)) + ")"; c.beginPath(); c.arc(x0 + d.x, y0 + d.y, d.r, 0, 6.3); c.fill(); } }
      c.lineCap = "round";
      for (i = 0; i < ice.seeds.length; i++) {                                      // crystals growing in from the rim
        var sd = ice.seeds[i]; if (f <= sd.thr) continue;
        var gr = Math.min(1, (f - sd.thr) / 0.3), pt = pillPoint(ice.P, x0, y0, w, h, sd.s), len = sd.len * gr;
        var ca = Math.cos(sd.ang), sa2 = Math.sin(sd.ang), dx = pt.nx * ca - pt.ny * sa2, dy = pt.nx * sa2 + pt.ny * ca;
        c.strokeStyle = "rgba(236,248,255," + (0.42 * k) + ")"; c.lineWidth = 0.9;
        c.beginPath(); c.moveTo(pt.x, pt.y); c.lineTo(pt.x + dx * len, pt.y + dy * len);
        var bx = pt.x + dx * len * sd.b1, by = pt.y + dy * len * sd.b1, bl = len * 0.45;
        c.moveTo(bx, by); c.lineTo(bx + (dx * 0.6 - dy * 0.8 * sd.side) * bl, by + (dy * 0.6 + dx * 0.8 * sd.side) * bl);
        c.moveTo(bx, by); c.lineTo(bx + (dx * 0.6 + dy * 0.8 * sd.side) * bl, by + (dy * 0.6 - dx * 0.8 * sd.side) * bl);
        c.stroke();
      }
      c.restore();
      c.strokeStyle = "rgba(232,246,255," + (0.5 * fa) + ")"; c.lineWidth = 1.2; pillPath(c, x0, y0, w, h); c.stroke();
    }
    if (ice.brk >= 0) {                                                             // cracks, then falling shards
      var cp = clamp(ice.brk / 0.18, 0, 1), cf = 1 - clamp((ice.brk - 0.3) / 0.5, 0, 1);
      c.save(); pillPath(c, x0, y0, w, h); c.clip(); c.lineCap = "round"; c.lineJoin = "round";
      for (i = 0; i < ice.cracks.length; i++) {
        var pts = ice.cracks[i], m = Math.max(1, Math.round((pts.length - 1) * cp));
        c.beginPath(); c.moveTo(ice.bx, ice.by); for (var j = 1; j <= m; j++) c.lineTo(ice.bx + pts[j][0], ice.by + pts[j][1]);
        c.strokeStyle = "rgba(20,40,60," + (0.5 * cf) + ")"; c.lineWidth = 2.4; c.stroke();
        c.strokeStyle = "rgba(240,250,255," + (0.95 * cf) + ")"; c.lineWidth = 1.1; c.stroke();
      }
      c.restore();
      for (i = 0; i < ice.shards.length; i++) {
        var sh = ice.shards[i]; sh.vy += 980 * dt; sh.x += sh.vx * dt; sh.y += sh.vy * dt; sh.rot += sh.vr * dt; sh.a = Math.max(0, sh.a - dt * 0.75);
        if (sh.a <= 0) continue;
        c.save(); c.translate(sh.x, sh.y); c.rotate(sh.rot); c.globalAlpha = sh.a;
        c.beginPath(); c.moveTo(sh.r * (0.6 + sh.v[0]), 0); c.lineTo(-sh.r * (0.3 + sh.v[1]), sh.r * 0.8); c.lineTo(-sh.r * 0.4, -sh.r * (0.5 + sh.v[2] * 0.6)); c.closePath();
        c.fillStyle = "rgba(214,238,252,.6)"; c.fill(); c.strokeStyle = "rgba(255,255,255,.95)"; c.lineWidth = 1; c.stroke(); c.restore();
      }
      ice.dirty = true;
    }
  }

  /* ---------- lifecycle ---------- */
  function run() { if (running) return; running = true; last = 0; lastScroll = window.pageYOffset; raf = requestAnimationFrame(frame); }
  function pause() { running = false; cancelAnimationFrame(raf); }

  function start() {
    if (started) return; started = true;
    setup(); build(); bindInput();
    window.addEventListener("resize", function () { resize(); scheduleRebuild(); });
    doc.addEventListener("visibilitychange", function () { doc.hidden ? pause() : run(); });
    if (reduce && reduce.addEventListener) reduce.addEventListener("change", function () { if (reduce.matches) disable(); });
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(scheduleRebuild);
    run();
    requestAnimationFrame(function () { canvas.classList.add("is-on"); });
  }

  function disable() {
    store(false); pause(); started = false;
    if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    if (io) io.disconnect(); if (ro) ro.disconnect();
    if (ice.cv && ice.cv.parentNode) ice.cv.parentNode.removeChild(ice.cv);
  }

  // Wait for the opening sequence (if it is playing) before the first flake.
  function boot() {
    if (!root.classList.contains("intro-pending")) return start();
    mo = new MutationObserver(function () {
      if (!root.classList.contains("intro-pending")) { mo.disconnect(); setTimeout(start, 350); }
    });
    mo.observe(root, { attributes: true, attributeFilter: ["class"] });
  }

  window.Snow = {
    get running() { return running; },
    enable: function () { store(true); location.reload(); },
    disable: disable,
    _surfaces: function () { return surfaces; },
    _poke: poke,
    _ice: function () { return ice; }
  };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot); else boot();
})();
