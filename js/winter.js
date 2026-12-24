/* winter.js — SXN Winter Playground. Standalone: no dependencies, no shared state with the portfolio.
   Systems: logo (particle formation) · snow field (heightfield + shading) · displacement (push / build / relax)
            · snowfall · debris & explosions (pooled) · snowballs · input · UI.  Canvas 2D, one rAF loop. */
(function () {
  "use strict";

  var root = document.documentElement;
  var cv = document.getElementById("sxn");
  var ui = document.getElementById("ui");
  var hint = document.getElementById("hint");
  var fb = document.getElementById("fallback");
  var ctx = cv && cv.getContext ? cv.getContext("2d", { alpha: false }) : null;
  if (!ctx) { root.classList.add("no-canvas"); if (fb) fb.hidden = false; return; }

  var reduce = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var coarse = window.matchMedia && matchMedia("(pointer: coarse)").matches;
  root.classList.add("is-intro");

  /* ───────── helpers ───────── */
  var M = Math, rnd = M.random, sqrt = M.sqrt, PI = M.PI;
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function easeOut3(p) { return 1 - M.pow(1 - p, 3); }
  function easeIO(p) { return p < 0.5 ? 4 * p * p * p : 1 - M.pow(-2 * p + 2, 3) / 2; }

  /* ───────── state ───────── */
  var W = 0, H = 0, S = 1;
  var phase = "boot";             // boot → logo → iris → play
  var mode = "build";             // push | build | throw
  var snowfallOn = !reduce;
  var raf = 0, last = 0, alive = true;
  var perfEMA = 16, perfT = 0, quality = 1;

  /* ───────── snow field ───────── */
  var CELL = 4, GW = 0, GH = 0, HP = 5, KS = 0.625;
  var MAXH = 5.5, MINH = 0.15, TS = 16, TX = 0, TY = 0;
  var h, h0, grainN, tileDirty, rx, rxN;
  var snowC, snowX, imgData, upload = null;
  var LX = -0.5, LY = -0.5, LZ = 0.7, TE = 0.7;
  var TI = new Int32Array(8000), TWT = new Float32Array(8000);

  function vnoise(w, hh, scale, amp) {
    var gw = M.ceil(w / scale) + 2, gh = M.ceil(hh / scale) + 2, g = new Float32Array(gw * gh), out = new Float32Array(w * hh), i, x, y;
    for (i = 0; i < g.length; i++) g[i] = rnd();
    for (y = 0; y < hh; y++) {
      var fy = y / scale, iy = fy | 0, ty = fy - iy; ty = ty * ty * (3 - 2 * ty);
      for (x = 0; x < w; x++) {
        var fx = x / scale, ix = fx | 0, tx = fx - ix; tx = tx * tx * (3 - 2 * tx);
        var a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
        out[y * w + x] = ((a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty - 0.5) * amp;
      }
    }
    return out;
  }

  function genBase() {
    var n1 = vnoise(GW, GH, 9, 0.2), n2 = vnoise(GW, GH, 3.5, 0.08), i;
    grainN = new Uint8Array(GW * GH);
    for (i = 0; i < GW * GH; i++) { h0[i] = 1 + n1[i] + n2[i] + (rnd() - 0.5) * 0.02; grainN[i] = (rnd() * 255) | 0; }
  }

  function allocGrid(keep) {
    var cap = coarse || W * H < 500000 ? 45000 : 90000;
    var cell = M.max(4, M.ceil(sqrt(W * H / cap)));
    var ngw = M.ceil(W / cell), ngh = M.ceil(H / cell);
    if (keep && cell === CELL && ngw === GW && ngh === GH) return;
    var oh = h, oh0 = h0, og = grainN, ogw = GW, ogh = GH;
    CELL = cell; GW = ngw; GH = ngh; HP = CELL * 1.25; KS = HP / (2 * CELL);
    h = new Float32Array(GW * GH); h0 = new Float32Array(GW * GH);
    TX = M.ceil(GW / TS); TY = M.ceil(GH / TS);
    tileDirty = new Uint8Array(TX * TY); rx = new Uint8Array(TX * TY); rxN = new Uint8Array(TX * TY);
    if (keep && oh) {
      grainN = new Uint8Array(GW * GH);
      for (var y = 0; y < GH; y++) for (var x = 0; x < GW; x++) {
        var sx = M.min(ogw - 1, (x * ogw / GW) | 0), sy = M.min(ogh - 1, (y * ogh / GH) | 0), j = sy * ogw + sx, i = y * GW + x;
        h[i] = oh[j]; h0[i] = oh0[j]; grainN[i] = og[j];
      }
    } else { genBase(); h.set(h0); }
    snowC = document.createElement("canvas"); snowC.width = GW; snowC.height = GH;
    snowX = snowC.getContext("2d");
    imgData = snowX.createImageData(GW, GH);
    var d = imgData.data; for (var k = 3; k < d.length; k += 4) d[k] = 255;
    tileDirty.fill(1);
  }

  function dirtyRect(x0, y0, x1, y1) {
    var a = M.max(0, ((x0 - 8) / TS) | 0), b = M.min(TX - 1, ((x1 + 8) / TS) | 0);
    var c = M.max(0, ((y0 - 8) / TS) | 0), e = M.min(TY - 1, ((y1 + 8) / TS) | 0);
    for (var y = c; y <= e; y++) for (var x = a; x <= b; x++) tileDirty[y * TX + x] = 1;
  }
  function relaxRect(x0, y0, x1, y1) {
    var a = M.max(0, (x0 / TS) | 0), b = M.min(TX - 1, (x1 / TS) | 0), c = M.max(0, (y0 / TS) | 0), e = M.min(TY - 1, (y1 / TS) | 0);
    for (var y = c; y <= e; y++) for (var x = a; x <= b; x++) rx[y * TX + x] = 1;
  }

  function shadeRegion(x0, y0, x1, y1) {
    var d = imgData.data;
    for (var y = y0; y < y1; y++) {
      var ym = y > 0 ? y - 1 : 0, yp = y < GH - 1 ? y + 1 : GH - 1;
      for (var x = x0; x < x1; x++) {
        var i = y * GW + x, xm = x > 0 ? x - 1 : 0, xp = x < GW - 1 ? x + 1 : GW - 1;
        var hc = h[i];
        var gx = (h[y * GW + xp] - h[y * GW + xm]) * KS, gy = (h[yp * GW + x] - h[ym * GW + x]) * KS;
        var nd = (-gx * LX - gy * LY + LZ) / sqrt(gx * gx + gy * gy + 1);
        var lum = 0.978 + (nd - LZ) * 0.55; if (lum > 1) lum = 1;
        var sh = 0;
        for (var k = 1; k <= 7; k++) {
          var qx = x - k, qy = y - k; if (qx < 0 || qy < 0) break;
          var dd = (h[qy * GW + qx] - hc) * HP - k * CELL * 1.414 * TE;
          if (dd > 0) { var s = dd / (CELL * 2); if (s > sh) sh = s; if (s >= 1) break; }
        }
        if (sh > 1) sh = 1;
        var ao = hc < h0[i] ? (h0[i] - hc) * 0.09 : 0; if (ao > 0.2) ao = 0.2;
        var t = sh * 0.17 + ao * 0.8 + (0.978 - lum > 0 ? 0.978 - lum : 0);
        var g = (grainN[i] - 128) * 0.03;
        var o = i * 4;
        d[o] = 255 * (1 - t * 0.9) + g; d[o + 1] = 255 * (1 - t * 0.72) + g; d[o + 2] = 255 * (1 - t * 0.5) + g;
      }
    }
  }

  function shadeDirty() {
    var ux0 = 1e9, uy0 = 1e9, ux1 = -1, uy1 = -1, any = false;
    for (var ty = 0; ty < TY; ty++) for (var tx = 0; tx < TX; tx++) {
      if (!tileDirty[ty * TX + tx]) continue;
      tileDirty[ty * TX + tx] = 0; any = true;
      var x0 = tx * TS, y0 = ty * TS, x1 = M.min(GW, x0 + TS), y1 = M.min(GH, y0 + TS);
      shadeRegion(x0, y0, x1, y1);
      if (x0 < ux0) ux0 = x0; if (y0 < uy0) uy0 = y0; if (x1 > ux1) ux1 = x1; if (y1 > uy1) uy1 = y1;
    }
    if (any) snowX.putImageData(imgData, 0, 0, ux0, uy0, ux1 - ux0, uy1 - uy0);
  }

  /* ───────── displacement ───────── */
  // push snow out of a disc, leaving a trench and a berm on the sides / ahead. Returns removed volume.
  function dig(cx, cy, rc, dx, dy, depth, k, soft) {
    var x0 = M.max(0, M.floor(cx - rc * 2)), x1 = M.min(GW - 1, M.ceil(cx + rc * 2));
    var y0 = M.max(0, M.floor(cy - rc * 2)), y1 = M.min(GH - 1, M.ceil(cy + rc * 2));
    var removed = 0, n = 0, wsum = 0, rc2 = rc * rc, ro2 = 4 * rc2;
    for (var y = y0; y <= y1; y++) {
      var ddy = y + 0.5 - cy;
      for (var x = x0; x <= x1; x++) {
        var ddx = x + 0.5 - cx, d2 = ddx * ddx + ddy * ddy; if (d2 >= ro2) continue;
        var i = y * GW + x;
        if (d2 < rc2) {
          if (soft && h[i] > h0[i] + 0.3) continue;
          var w = 1 - d2 / rc2; w = w * w * (3 - 2 * w);
          var target = h0[i] - depth; if (target < MINH) target = MINH;
          if (h[i] > target) { var dl = (h[i] - target) * w * k; h[i] -= dl; removed += dl; }
        } else {
          var dd = sqrt(d2), rw = 1 - M.abs(dd - 1.4 * rc) / (0.7 * rc); if (rw <= 0) continue;
          var dot = (ddx * dx + ddy * dy) / dd, perp = sqrt(M.max(0, 1 - dot * dot));
          rw *= 0.35 + 0.5 * perp + 0.5 * M.max(0, dot);
          if (n < 8000) { TI[n] = i; TWT[n] = rw; n++; wsum += rw; }
        }
      }
    }
    if (wsum > 0 && removed > 0) {
      var f = removed * 0.9 / wsum;
      for (var j = 0; j < n; j++) { var q = TI[j], v = h[q] + f * TWT[j]; h[q] = v > MAXH - 1 ? MAXH - 1 : v; }
    }
    if (removed > 0) { dirtyRect(x0, y0, x1, y1); relaxRect(x0, y0, x1, y1); }
    return removed;
  }

  // raise a soft-edged ridge; part of the material is borrowed from the surroundings
  function build(cx, cy, rc, amt) {
    var x0 = M.max(0, M.floor(cx - rc * 2.2)), x1 = M.min(GW - 1, M.ceil(cx + rc * 2.2));
    var y0 = M.max(0, M.floor(cy - rc * 2.2)), y1 = M.min(GH - 1, M.ceil(cy + rc * 2.2));
    var added = 0, n = 0, wsum = 0, rc2 = rc * rc, a1 = rc * 1.1, a2 = rc * 2.2;
    for (var y = y0; y <= y1; y++) {
      var ddy = y + 0.5 - cy;
      for (var x = x0; x <= x1; x++) {
        var ddx = x + 0.5 - cx, d2 = ddx * ddx + ddy * ddy, i = y * GW + x;
        if (d2 < rc2) {
          var w = 1 - d2 / rc2; w = w * w * (3 - 2 * w);
          var inc = amt * w, room = MAXH - h[i]; if (inc > room) inc = room;
          if (inc > 0) { h[i] += inc; added += inc; }
        } else {
          var dd = sqrt(d2); if (dd > a2) continue;
          var rw = 1 - (dd - a1) / (a2 - a1); if (dd < a1) rw = 1; if (rw <= 0) continue;
          if (n < 8000) { TI[n] = i; TWT[n] = rw; n++; wsum += rw; }
        }
      }
    }
    if (wsum > 0 && added > 0) {
      var take = added * 0.45;
      for (var j = 0; j < n; j++) {
        var q = TI[j], avail = h[q] - (h0[q] - 0.5); if (avail <= 0) continue;
        var rm = take * TWT[j] / wsum; h[q] -= rm > avail ? avail : rm;
      }
    }
    dirtyRect(x0, y0, x1, y1); relaxRect(x0, y0, x1, y1);
  }

  // thermal relaxation: steep slopes slump, so walls keep soft edges but stand until disturbed
  function relax() {
    var T = 1.4, any = false;
    for (var ty = 0; ty < TY; ty++) for (var tx = 0; tx < TX; tx++) {
      var t = ty * TX + tx; if (!rx[t]) continue;
      var x0 = tx * TS, y0 = ty * TS, x1 = M.min(GW, x0 + TS), y1 = M.min(GH, y0 + TS), moved = 0;
      for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) {
        var i = y * GW + x, j, d, m;
        if (x + 1 < GW) { j = i + 1; d = h[i] - h[j]; if (d > T) { m = (d - T) * 0.3; h[i] -= m; h[j] += m; moved += m; } else if (d < -T) { m = (-d - T) * 0.3; h[i] += m; h[j] -= m; moved += m; } }
        if (y + 1 < GH) { j = i + GW; d = h[i] - h[j]; if (d > T) { m = (d - T) * 0.3; h[i] -= m; h[j] += m; moved += m; } else if (d < -T) { m = (-d - T) * 0.3; h[i] += m; h[j] -= m; moved += m; } }
      }
      if (moved > 0.002) {
        any = true; tileDirty[t] = 1;
        for (var yy = M.max(0, ty - 1); yy <= M.min(TY - 1, ty + 1); yy++) for (var xx = M.max(0, tx - 1); xx <= M.min(TX - 1, tx + 1); xx++) { rxN[yy * TX + xx] = 1; tileDirty[yy * TX + xx] = 1; }
      }
    }
    rx.set(rxN); rxN.fill(0);
    return any;
  }

  function resetSnow() {
    h.set(h0); tileDirty.fill(1); rx.fill(0);
    pn = 0; balls.length = 0; rings.length = 0; puffs.length = 0; held = null;
  }

  /* ───────── debris pool ───────── */
  var MAXP = coarse ? 900 : 1800, pn = 0;
  var pX = new Float32Array(MAXP), pY = new Float32Array(MAXP), pZ = new Float32Array(MAXP);
  var pVX = new Float32Array(MAXP), pVY = new Float32Array(MAXP), pVZ = new Float32Array(MAXP), pS = new Float32Array(MAXP);
  var GRAV = 900;
  function spawn(x, y, z, vx, vy, vz, s) {
    if (pn >= MAXP * quality) return;
    pX[pn] = x; pY[pn] = y; pZ[pn] = z; pVX[pn] = vx; pVY[pn] = vy; pVZ[pn] = vz; pS[pn] = s; pn++;
  }
  function updateDebris(dt) {
    var damp = M.exp(-1.1 * dt);
    for (var i = 0; i < pn; i++) {
      pVZ[i] -= GRAV * dt; pVX[i] *= damp; pVY[i] *= damp;
      pX[i] += pVX[i] * dt; pY[i] += pVY[i] * dt; pZ[i] += pVZ[i] * dt;
      if (pZ[i] <= 0 || pX[i] < -50 || pX[i] > W + 50 || pY[i] < -50 || pY[i] > H + 50) {
        if (pZ[i] <= 0) {
          var cx = pX[i] / CELL | 0, cy = pY[i] / CELL | 0;
          if (cx >= 0 && cy >= 0 && cx < GW && cy < GH) {
            var q = cy * GW + cx, v = h[q] + 0.07 * pS[i]; h[q] = v > MAXH - 1 ? MAXH - 1 : v;
            tileDirty[((cy / TS) | 0) * TX + ((cx / TS) | 0)] = 1;
          }
        }
        pn--; pX[i] = pX[pn]; pY[i] = pY[pn]; pZ[i] = pZ[pn]; pVX[i] = pVX[pn]; pVY[i] = pVY[pn]; pVZ[i] = pVZ[pn]; pS[i] = pS[pn]; i--;
      }
    }
  }

  /* ───────── snowfall ───────── */
  var flakes = [], baseFlakes = 200;
  function mkFlake(f, top) {
    var d = 0.3 + rnd() * 0.7;
    f.x = rnd() * W; f.y = top ? -rnd() * 30 : rnd() * H; f.d = d; f.s = 0.7 + d * 1.7;
    f.vy = 26 + d * 52; f.ph = rnd() * 6.28; f.sw = 6 + rnd() * 16; f.ly = f.y + rnd() * H * 0.8 + 20; f.vx = (rnd() - 0.4) * 8;
  }
  function setFlakes(n) {
    n = M.round(n);
    while (flakes.length < n) { var f = {}; mkFlake(f, false); flakes.push(f); }
    if (flakes.length > n) flakes.length = n;
  }
  function updateFlakes(dt, t) {
    if (!snowfallOn) return;
    setFlakes(baseFlakes * quality);
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.y += f.vy * dt; f.x += (f.vx + M.sin(t * 0.9 + f.ph) * f.sw) * dt;
      if (f.y >= f.ly || f.y > H + 10) {
        var cx = f.x / CELL | 0, cy = M.min(f.y, H - 1) / CELL | 0;
        if (cx >= 0 && cx < GW && cy >= 0 && cy < GH && f.y < H) {
          // settle: a soft lump of fresh snow fills hollows
          for (var yy = cy - 1; yy <= cy + 1; yy++) for (var xx = cx - 1; xx <= cx + 1; xx++) {
            if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
            var q = yy * GW + xx; if (h[q] < h0[q]) { h[q] += 0.22; if (h[q] > h0[q]) h[q] = h0[q]; }
          }
          dirtyRect(cx - 1, cy - 1, cx + 1, cy + 1);
        }
        mkFlake(f, true); f.x = rnd() * W;
      }
      if (f.x < -10) f.x += W + 20; else if (f.x > W + 10) f.x -= W + 20;
    }
  }

  /* ───────── snowballs, explosions ───────── */
  var held = null, balls = [], rings = [], puffs = [];
  var RMAX = 34;

  function explode(x, y, r, speed, dx, dy, wall) {
    var rc = clamp((r * 1.05 + speed * 0.012) / CELL, 2.5, 15) * (wall ? 1.3 : 1);
    var removed = dig(x / CELL, y / CELL, rc, dx, dy, wall ? 1.2 : 0.75, 0.92, false);
    var n = M.round(clamp(26 + r * 2.6 + speed * 0.03 + removed * 1.2, 28, 170) * quality);
    for (var i = 0; i < n; i++) {
      var a = rnd() * 6.283, fwd = rnd() < 0.45;
      if (fwd && (dx || dy)) a = M.atan2(dy, dx) + (rnd() - 0.5) * 1.5;
      var sp = (50 + rnd() * rnd() * 380) * (0.7 + r / 38) * (wall ? 1.1 : 1);
      spawn(x + (rnd() - 0.5) * r, y + (rnd() - 0.5) * r, r * 0.4 + rnd() * 6, M.cos(a) * sp, M.sin(a) * sp, 110 + rnd() * 460, 0.9 + rnd() * 1.9);
    }
    rings.push({ x: x, y: y, r: r * 0.6, m: r * 3.2 + 40 + speed * 0.04, t: 0 });
    for (var k = 0; k < 4; k++) puffs.push({ x: x + (rnd() - 0.5) * r, y: y + (rnd() - 0.5) * r, r: r * (0.5 + rnd() * 0.5), m: r * (1.6 + rnd()), t: 0, vx: (rnd() - 0.5) * 30, vy: (rnd() - 0.5) * 30 });
    if (rings.length > 14) rings.shift(); if (puffs.length > 40) puffs.splice(0, puffs.length - 40);
  }

  function ballMaxR() { return clamp(M.min(W, H) * 0.07, 26, 40); }

  function launch(b, vx, vy) {
    var sp = sqrt(vx * vx + vy * vy);
    var g = clamp(sp * 0.3, 260, 800);
    b.vx = vx / sp * g; b.vy = vy / sp * g;
    auBurst("bandpass", 500, 2200, 0.38, 0.26, 1.2); b.z = b.r * 0.6 + 14; b.vz = 240 + g * 0.14; b.fly = true; b.t = 0;
    balls.push(b);
  }

  function updateBalls(dt) {
    for (var i = balls.length - 1; i >= 0; i--) {
      var b = balls[i];
      var steps = M.max(1, M.ceil(sqrt(b.vx * b.vx + b.vy * b.vy) * dt / 8)), sdt = dt / steps, hit = 0;
      for (var s = 0; s < steps && !hit; s++) {
        b.x += b.vx * sdt; b.y += b.vy * sdt; b.z += b.vz * sdt; b.vz -= GRAV * sdt; b.t += sdt; b.roll += 0;
        var cx = b.x / CELL | 0, cy = b.y / CELL | 0;
        var ground = 0, hv = 1;
        if (cx >= 0 && cy >= 0 && cx < GW && cy < GH) { hv = h[cy * GW + cx]; ground = (hv - h0[cy * GW + cx]) * HP; }
        if (ground > 3 && b.z - b.r * 0.5 <= ground + 1) hit = 2;           // wall
        else if (b.z <= b.r * 0.6) hit = 1;                                  // ground
      }
      if (hit) {
        var sp = sqrt(b.vx * b.vx + b.vy * b.vy) + M.abs(b.vz) * 0.5, ux = b.vx / (sqrt(b.vx * b.vx + b.vy * b.vy) || 1), uy = b.vy / (sqrt(b.vx * b.vx + b.vy * b.vy) || 1);
        explode(b.x, b.y, b.r, sp, ux, uy, hit === 2); auThud(b.r, hit === 2);
        stats.hits++; if (hit === 2) stats.wallHits++;
        balls.splice(i, 1);
      } else if (b.x < -120 || b.x > W + 120 || b.y < -160 || b.y > H + 120) balls.splice(i, 1);
    }
  }

  function updateHeld(dt) {
    var b = held; if (!b) return;
    var k = 1 - M.exp(-dt * 22 / (1 + b.r / 24));
    var tx = ptr.x, ty = ptr.y, ox = b.x, oy = b.y;
    b.x += (tx - b.x) * k; b.y += (ty - b.y) * k;
    var mx = b.x - ox, my = b.y - oy, dist = sqrt(mx * mx + my * my);
    if (dist > 0.3) {
      var ux = mx / dist, uy = my / dist, step = M.max(2, b.r * 0.4), n = M.ceil(dist / step), mr = ballMaxR();
      for (var i = 1; i <= n; i++) {
        var px = ox + mx * i / n, py = oy + my * i / n;
        if (b.r < mr) {
          var rem = dig(px / CELL, py / CELL, b.r * 0.9 / CELL, ux, uy, 0.85, 0.7, false);
          b.V += rem * 0.6;
          b.r = M.min(mr, 6 + 1.15 * sqrt(b.V));
        } else dig(px / CELL, py / CELL, b.r * 0.9 / CELL, ux, uy, 0.85, 0.7, false);
      }
      b.roll += dist / b.r;
    }
  }

  /* ───────── drawing ───────── */
  var grain = null;
  function makeGrain() {
    var c = document.createElement("canvas"); c.width = c.height = 128;
    var g = c.getContext("2d"), id = g.createImageData(128, 128), d = id.data;
    for (var i = 0; i < d.length; i += 4) { d[i] = 120; d[i + 1] = 140; d[i + 2] = 170; d[i + 3] = rnd() < 0.5 ? 0 : (rnd() * 30) | 0; }
    g.putImageData(id, 0, 0);
    grain = ctx.createPattern(c, "repeat");
  }

  function drawDots(arrX, arrY, arrZ, arrS, n, shadowOnly) {
    // halo (cool grey) then white core, each in one batched path
    var i, x, y, s;
    ctx.beginPath();
    for (i = 0; i < n; i++) { s = arrS[i]; x = arrX[i]; y = arrY[i] - (arrZ ? arrZ[i] : 0); ctx.moveTo(x + s + 0.4, y); ctx.arc(x, y, s + 0.4, 0, 6.283); }
    ctx.fillStyle = "rgba(140,160,190,0.5)"; ctx.fill();
    ctx.beginPath();
    for (i = 0; i < n; i++) { s = arrS[i]; x = arrX[i]; y = arrY[i] - (arrZ ? arrZ[i] : 0); ctx.moveTo(x + s * 0.55, y - s * 0.15); ctx.arc(x, y - s * 0.15, s * 0.55, 0, 6.283); }
    ctx.fillStyle = "#fff"; ctx.fill();
  }

  var fX = new Float32Array(600), fY = new Float32Array(600), fS = new Float32Array(600);
  function drawFlakes() {
    var n = M.min(flakes.length, 600);
    for (var i = 0; i < n; i++) { fX[i] = flakes[i].x; fY[i] = flakes[i].y; fS[i] = flakes[i].s; }
    if (n) drawDots(fX, fY, null, fS, n);
  }

  function drawBall(b, held_) {
    var r = b.r, z = b.fly ? M.max(0, b.z) : 0, sx = b.x, sy = b.y - z;
    var sa = 0.30 / (1 + z / 90);
    ctx.fillStyle = "rgba(92,118,156," + sa.toFixed(3) + ")";
    ctx.beginPath(); ctx.ellipse(b.x + r * 0.28 + z * 0.12, b.y + r * 0.28 + z * 0.06, r * (1 - M.min(0.25, z / 400)), r * 0.82, 0, 0, 6.283); ctx.fill();
    var g = ctx.createRadialGradient(sx - r * 0.38, sy - r * 0.38, r * 0.08, sx, sy, r * 1.08);
    g.addColorStop(0, "#ffffff"); g.addColorStop(0.55, "#f3f7fc"); g.addColorStop(1, "#aebfd4");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, r, 0, 6.283); ctx.fill();
    ctx.strokeStyle = "rgba(110,134,168,0.5)"; ctx.lineWidth = 1; ctx.stroke();
    // rolling speckles
    ctx.fillStyle = "rgba(120,142,172,0.45)";
    for (var i = 0; i < 6; i++) {
      var u = (i * 1.7 + b.roll) % 6.283, c = M.cos(u); if (c <= 0.1) continue;
      var px = sx + M.sin(u) * r * 0.78, py = sy + M.sin(i * 2.3) * r * 0.6;
      if ((px - sx) * (px - sx) + (py - sy) * (py - sy) > r * r * 0.8) continue;
      ctx.beginPath(); ctx.arc(px, py, r * 0.07 * c + 0.4, 0, 6.283); ctx.fill();
    }
    if (held_) {
      var f = clamp((r - 6) / (ballMaxR() - 6), 0, 1);
      ctx.strokeStyle = "rgba(60,84,120,0.28)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sx, sy, r + 7, -PI / 2, -PI / 2 + 6.283 * M.max(0.03, f)); ctx.stroke();
    }
  }

  function drawFx(dt) {
    var i;
    for (i = puffs.length - 1; i >= 0; i--) {
      var p = puffs[i]; p.t += dt * 1.6; if (p.t >= 1) { puffs.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      ctx.fillStyle = "rgba(208,220,236," + (0.32 * (1 - p.t)).toFixed(3) + ")";
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r + (p.m - p.r) * easeOut3(p.t), 0, 6.283); ctx.fill();
    }
    for (i = rings.length - 1; i >= 0; i--) {
      var q = rings[i]; q.t += dt * 2.1; if (q.t >= 1) { rings.splice(i, 1); continue; }
      var rr = q.r + (q.m - q.r) * easeOut3(q.t), a = 1 - q.t;
      ctx.strokeStyle = "rgba(110,134,168," + (0.38 * a).toFixed(3) + ")"; ctx.lineWidth = 2.4 * a + 0.4;
      ctx.beginPath(); ctx.arc(q.x, q.y, rr, 0, 6.283); ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255," + (0.9 * a).toFixed(3) + ")"; ctx.lineWidth = 1.2 * a;
      ctx.beginPath(); ctx.arc(q.x, q.y, rr - 1.5, 0, 6.283); ctx.stroke();
    }
  }

  function drawWorld(dt) {
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "low";
    ctx.drawImage(snowC, 0, 0, GW, GH, 0, 0, GW * CELL, GH * CELL);
    if (grain && !coarse) { ctx.globalAlpha = 0.5; ctx.fillStyle = grain; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    // ground shadows of airborne debris
    if (pn) {
      ctx.fillStyle = "rgba(96,122,160,0.16)"; ctx.beginPath();
      for (var i = 0; i < pn; i++) { var s = pS[i] * (1 - M.min(0.5, pZ[i] / 300)); ctx.moveTo(pX[i] + s + 1, pY[i] + 1); ctx.arc(pX[i] + 1, pY[i] + 1, s, 0, 6.283); }
      ctx.fill();
    }
    drawFx(dt);
    for (var k = 0; k < balls.length; k++) drawBall(balls[k], false);
    if (held) drawBall(held, true);
    if (pn) drawDots(pX, pY, pZ, pS, pn);
    if (snowfallOn || flakes.length) drawFlakes();
    // pointer ring (mouse only): the only on-canvas chrome
    if (ptr.inside && ptr.type === "mouse" && !held && phase === "play") {
      ctx.strokeStyle = "rgba(70,92,128,0.22)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(ptr.x, ptr.y, (ptr.down && ptr.action === "build" ? BR : PR), 0, 6.283); ctx.stroke();
    }
  }

  /* ───────── logo ───────── */
  var L = { n: 0, sx: null, sy: null, tx: null, ty: null, dl: null, du: null, cu: null, ph: null, sz: null, vx: null, vy: null, end: 0, t: 0, disp: 0, dT: 0 };

  function buildLogo() {
    var off = document.createElement("canvas"); off.width = W; off.height = H;
    var g = off.getContext("2d", { willReadFrequently: true });
    var fs = M.min(W * 0.2, H * 0.2, 170), R = fs * 0.62, gap = fs * 0.34, capH = fs * 0.72, track = fs * 0.16;
    var total = 2 * R + gap + capH, top = (H - total) / 2, cxm = W / 2;
    g.fillStyle = "#fff"; g.strokeStyle = "#fff"; g.lineCap = "round"; g.lineJoin = "round";
    g.font = "800 " + fs + 'px "SXN Mont", "Montserrat", "Segoe UI", Arial, sans-serif';
    var letters = ["S", "X", "N"], ws = [], tw = 0, i;
    for (i = 0; i < 3; i++) { ws[i] = g.measureText(letters[i]).width; tw += ws[i]; }
    tw += track * 2;
    var x = cxm - tw / 2, by = top + 2 * R + gap + capH;
    for (i = 0; i < 3; i++) { g.fillText(letters[i], x, by); x += ws[i] + track; }
    // six-arm snowflake mark
    var cy = top + R; g.lineWidth = M.max(2.2, R * 0.085);
    for (i = 0; i < 6; i++) {
      var a = i * PI / 3 - PI / 2, ca = M.cos(a), sa = M.sin(a);
      g.beginPath(); g.moveTo(cxm + ca * R * 0.16, cy + sa * R * 0.16); g.lineTo(cxm + ca * R, cy + sa * R); g.stroke();
      [[0.5, 0.3], [0.76, 0.2]].forEach(function (br) {
        var bx = cxm + ca * R * br[0], byy = cy + sa * R * br[0];
        [-1, 1].forEach(function (sg) {
          var b = a + sg * PI / 3.2;
          g.beginPath(); g.moveTo(bx, byy); g.lineTo(bx + M.cos(b) * R * br[1], byy + M.sin(b) * R * br[1]); g.stroke();
        });
      });
    }
    g.beginPath(); g.arc(cxm, cy, R * 0.11, 0, 6.283); g.fill();

    var data = g.getImageData(0, 0, W, H).data, area = 0, p;
    for (p = 3; p < data.length; p += 4) if (data[p] > 128) area++;
    var target = coarse ? 1500 : 2800, step = M.max(1.5, sqrt(area / target)), pts = [], yy, xx;
    for (yy = 0; yy < H; yy += step) for (xx = 0; xx < W; xx += step) {
      var jx = xx + rnd() * step, jy = yy + rnd() * step; if (jx >= W || jy >= H) continue;
      if (data[((jy | 0) * W + (jx | 0)) * 4 + 3] > 128) pts.push(jx, jy);
    }
    var n = pts.length / 2, order = [];
    for (i = 0; i < n; i++) order.push(i);
    for (i = n - 1; i > 0; i--) { var j = (rnd() * (i + 1)) | 0, t = order[i]; order[i] = order[j]; order[j] = t; }
    L.n = n; L.sx = new Float32Array(n); L.sy = new Float32Array(n); L.tx = new Float32Array(n); L.ty = new Float32Array(n);
    L.dl = new Float32Array(n); L.du = new Float32Array(n); L.cu = new Float32Array(n); L.ph = new Float32Array(n); L.sz = new Float32Array(n);
    L.vx = new Float32Array(n); L.vy = new Float32Array(n);
    var tscale = reduce ? 0.3 : 1; L.end = 0;
    for (i = 0; i < n; i++) {
      var o = order[i]; L.tx[i] = pts[o * 2]; L.ty[i] = pts[o * 2 + 1];
      var z = (rnd() * 6) | 0, sx, sy;
      if (z === 0) { sx = -40 - rnd() * 120; sy = rnd() * H; }
      else if (z === 1) { sx = W + 40 + rnd() * 120; sy = rnd() * H; }
      else if (z === 2) { sx = rnd() * W; sy = -40 - rnd() * 120; }
      else if (z === 3) { sx = rnd() * W; sy = H + 40 + rnd() * 120; }
      else if (z === 4) { sx = rnd() * W; sy = rnd() * H; }
      else { sx = rnd() < 0.5 ? rnd() * W * 0.2 : W - rnd() * W * 0.2; sy = rnd() < 0.5 ? rnd() * H * 0.2 : H - rnd() * H * 0.2; }
      L.sx[i] = sx; L.sy[i] = sy;
      L.dl[i] = (0.15 + M.pow(rnd(), 1.4) * 1.9) * tscale;
      L.du[i] = (1.2 + rnd() * 1.5) * tscale;
      L.cu[i] = (rnd() - 0.5) * 0.7; L.ph[i] = rnd() * 6.283; L.sz[i] = 1.1 + rnd() * 1.1;
      if (L.dl[i] + L.du[i] > L.end) L.end = L.dl[i] + L.du[i];
    }
  }

  var irisT = 0, IRIS = reduce ? 0.5 : 1.7;
  function startIris() {
    if (phase !== "logo") return;
    phase = "iris"; irisT = 0; L.disp = 1; L.dT = 0;
    for (var i = 0; i < L.n; i++) {
      var p = clamp((L.t - L.dl[i]) / L.du[i], 0, 1), e = easeOut3(p);
      var dx = L.tx[i] - L.sx[i], dy = L.ty[i] - L.sy[i], len = sqrt(dx * dx + dy * dy) || 1;
      var cur = M.sin(PI * p) * (1 - p) * L.cu[i] * len;
      L.sx[i] = L.sx[i] + dx * e - dy / len * cur; L.sy[i] = L.sy[i] + dy * e + dx / len * cur;
      var ox = L.sx[i] - W / 2, oy = L.sy[i] - H / 2, ol = sqrt(ox * ox + oy * oy) || 1;
      L.vx[i] = ox / ol * (20 + rnd() * 90) + (rnd() - 0.5) * 40; L.vy[i] = oy / ol * (20 + rnd() * 60) - 30 - rnd() * 60;
    }
  }

  function drawLogo(dt) {
    L.t += dt;
    ctx.fillStyle = reduce ? "#060406" : "rgba(6,4,6,0.2)";
    ctx.fillRect(0, 0, W, H);
    var settled = L.t > L.end, i, a, sz, px, py;
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    for (i = 0; i < L.n; i++) {
      var p = (L.t - L.dl[i]) / L.du[i]; if (p <= 0.02) continue; if (p > 1) p = 1;
      var e = easeOut3(p);
      var dx = L.tx[i] - L.sx[i], dy = L.ty[i] - L.sy[i], len = sqrt(dx * dx + dy * dy) || 1;
      var cur = M.sin(PI * p) * (1 - p) * L.cu[i] * len;
      px = L.sx[i] + dx * e - dy / len * cur; py = L.sy[i] + dy * e + dx / len * cur;
      sz = L.sz[i];
      if (p >= 1) { px += M.sin(L.t * 3 + L.ph[i]) * 0.35; py += M.cos(L.t * 2.6 + L.ph[i]) * 0.35; if (settled) sz *= 0.85 + 0.25 * M.sin(L.t * 4 + L.ph[i]); }
      ctx.fillRect(px - sz / 2, py - sz / 2, sz, sz);
    }
    if (L.t > L.end + 1.1 && L.t > 0.4) startIris();
  }

  function drawDisperse(dt) {
    L.dT += dt; var f = 1 - L.dT / 1.6; if (f <= 0) { L.disp = 0; return; }
    var i;
    ctx.beginPath();
    for (i = 0; i < L.n; i++) {
      L.vy[i] += 160 * dt; L.sx[i] += L.vx[i] * dt; L.sy[i] += L.vy[i] * dt;
      ctx.moveTo(L.sx[i] + L.sz[i] + 0.7, L.sy[i]); ctx.arc(L.sx[i], L.sy[i], L.sz[i] + 0.7, 0, 6.283);
    }
    ctx.fillStyle = "rgba(118,140,172," + (0.5 * f).toFixed(3) + ")"; ctx.fill();
    ctx.beginPath();
    for (i = 0; i < L.n; i++) { ctx.moveTo(L.sx[i] + L.sz[i], L.sy[i]); ctx.arc(L.sx[i], L.sy[i], L.sz[i], 0, 6.283); }
    ctx.fillStyle = "rgba(255,255,255," + f.toFixed(3) + ")"; ctx.fill();
  }


  /* ───────── sound (synthesised, Web Audio; starts on first gesture, toggle in the bar) ───────── */
  var AU = { ctx: null, on: true, master: null, nb: null, swG: null, swF: null, rlG: null, rlF: null };
  try { AU.on = localStorage.getItem("sxn-sound") !== "0"; } catch (_) {}
  function auInit() {
    if (AU.ctx || !AU.on) { if (AU.ctx && AU.ctx.state === "suspended" && AU.on) AU.ctx.resume(); return; }
    var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    var c = AU.ctx = new AC(), n = c.sampleRate * 2, buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0), b0 = 0;
    for (var i = 0; i < n; i++) { b0 = 0.985 * b0 + (rnd() * 2 - 1) * 0.15; d[i] = b0 * 3; }   // soft (pink-ish) noise
    AU.nb = buf; AU.master = c.createGain(); AU.master.gain.value = 0.9; AU.master.connect(c.destination);
    function loop(type, f, q, gain) {
      var src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      var fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      var g = c.createGain(); g.gain.value = gain; src.connect(fl); fl.connect(g); g.connect(AU.master); src.start();
      return { g: g, f: fl };
    }
    var wind = loop("bandpass", 420, 0.5, 0.05), lfo = c.createOscillator(), lg = c.createGain();
    lfo.frequency.value = 0.11; lg.gain.value = 0.02; lfo.connect(lg); lg.connect(wind.g.gain); lfo.start();
    var sw = loop("bandpass", 1800, 0.8, 0), rl = loop("lowpass", 500, 0.7, 0);
    AU.swG = sw.g; AU.swF = sw.f; AU.rlG = rl.g; AU.rlF = rl.f;
  }
  function auBurst(type, f0, f1, dur, vol, q) {
    if (!AU.ctx || !AU.on) return; var c = AU.ctx, t = c.currentTime;
    var src = c.createBufferSource(); src.buffer = AU.nb; src.loop = true;
    var fl = c.createBiquadFilter(); fl.type = type; fl.Q.value = q || 0.8; fl.frequency.setValueAtTime(f0, t); fl.frequency.exponentialRampToValueAtTime(f1, t + dur);
    var g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.03, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl); fl.connect(g); g.connect(AU.master); src.start(t, rnd()); src.stop(t + dur + 0.05);
  }
  function auThud(size, wall) {
    if (!AU.ctx || !AU.on) return; var c = AU.ctx, t = c.currentTime, v = clamp(size / 36, 0.3, 1);
    var o = c.createOscillator(), g = c.createGain(); o.type = "sine"; o.frequency.setValueAtTime(130 - size, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.22);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55 * v, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    o.connect(g); g.connect(AU.master); o.start(t); o.stop(t + 0.3);
    auBurst("lowpass", 1800, 300, 0.25, 0.45 * v, 0.5);                     // body of the burst
    for (var i = 0; i < (wall ? 6 : 3); i++) setTimeout(function () { auBurst("highpass", 2400 + rnd() * 2500, 1500, 0.06 + rnd() * 0.05, 0.1 + rnd() * 0.08, 1); }, 40 + i * (30 + rnd() * 40));  // crunch
  }
  function auUpdate(dt) {
    if (!AU.ctx) return;
    var c = AU.ctx, t = c.currentTime, active = AU.on && phase === "play";
    var moving = active && ptr.inside ? clamp(ptr.speed / 2600, 0, 1) : 0;
    var rolling = active && held ? clamp(ptr.speed / 900, 0, 1) * (0.4 + held.r / 60) : 0;
    AU.swG.gain.setTargetAtTime(moving * (ptr.down && ptr.action === "throw" ? 0.02 : 0.11), t, 0.06);
    AU.swF.frequency.setTargetAtTime(1100 + moving * 3200, t, 0.08);
    AU.rlG.gain.setTargetAtTime(rolling * 0.38, t, 0.07);
    AU.rlF.frequency.setTargetAtTime(280 + rolling * 500, t, 0.1);
  }
  function setSound(on) {
    AU.on = on; try { localStorage.setItem("sxn-sound", on ? "1" : "0"); } catch (_) {}
    var b = document.querySelector('[data-act="sound"]'); if (b) b.setAttribute("aria-pressed", on ? "true" : "false");
    if (!AU.ctx) { if (on) auInit(); return; }
    if (on) AU.ctx.resume(); else AU.ctx.suspend();
  }

  /* ───────── input ───────── */
  var ptr = { x: -100, y: -100, t: 0, down: false, id: -1, type: "mouse", speed: 0, inside: false, hist: [], action: "push", first: true };
  var PR = 13, BR = 14, stats = { hits: 0, wallHits: 0, throws: 0, walls: 0, pushes: 0 };

  function hideHint() { if (hint) hint.classList.add("is-off"); }

  function pushSeg(x0, y0, x1, y1, light) {
    var dx = x1 - x0, dy = y1 - y0, dist = sqrt(dx * dx + dy * dy); if (dist < 0.4) return;
    var ux = dx / dist, uy = dy / dist, sp = ptr.speed, step = M.max(2, PR * 0.45), n = M.ceil(dist / step), tot = 0;
    var depth = clamp(0.32 + sp / 1800, 0.32, 0.85) * (light ? 0.7 : 1);
    for (var i = 1; i <= n; i++) tot += dig((x0 + dx * i / n) / CELL, (y0 + dy * i / n) / CELL, PR / CELL, ux, uy, depth, light ? 0.5 : 0.62, light);
    stats.pushes++;
    // powder thrown up by fast strokes
    var cnt = M.min(7, (tot * (0.8 + sp / 500) * 0.8 + rnd()) | 0);
    for (var k = 0; k < cnt; k++) {
      var sidea = (rnd() - 0.5) * 1.6, c = M.cos(sidea), s = M.sin(sidea), v = 40 + rnd() * 60 + sp * 0.12;
      spawn(x1 + (rnd() - 0.5) * PR, y1 + (rnd() - 0.5) * PR, 3, (ux * c - uy * s) * v, (ux * s + uy * c) * v, 70 + rnd() * 150 + sp * 0.04, 0.8 + rnd() * 1.1);
    }
  }
  function buildSeg(x0, y0, x1, y1) {
    var dx = x1 - x0, dy = y1 - y0, dist = sqrt(dx * dx + dy * dy); if (dist < 0.4) return;
    var step = M.max(2, BR * 0.4), n = M.ceil(dist / step), amt = 0.62 / (1 + ptr.speed / 900);
    for (var i = 1; i <= n; i++) build((x0 + dx * i / n) / CELL, (y0 + dy * i / n) / CELL, BR / CELL, amt);
    stats.walls++;
  }

  function stroke(x, y, t) {
    if (ptr.first) { ptr.x = x; ptr.y = y; ptr.t = t; ptr.first = false; }
    var dx = x - ptr.x, dy = y - ptr.y, dist = sqrt(dx * dx + dy * dy), dt = M.max(0.004, (t - ptr.t) / 1000);
    ptr.speed += (dist / dt - ptr.speed) * 0.35; ptr.t = t;
    ptr.hist.push(x, y, t); if (ptr.hist.length > 30) ptr.hist.splice(0, 3);
    if (phase === "play") {
      if (ptr.down) {
        if (ptr.action === "push") pushSeg(ptr.x, ptr.y, x, y, false);
        else if (ptr.action === "build") buildSeg(ptr.x, ptr.y, x, y);
      } else if (ptr.type === "mouse") pushSeg(ptr.x, ptr.y, x, y, true);
    }
    ptr.x = x; ptr.y = y;
  }

  function flickVel() {
    var hs = ptr.hist, n = hs.length / 3, now = hs[hs.length - 1]; if (n < 2) return [0, 0];
    var i = n - 1; while (i > 0 && now - hs[i * 3 - 1] < 110) i--;
    var dt = (now - hs[i * 3 + 2]) / 1000; if (dt < 0.01) return [0, 0];
    return [(hs[(n - 1) * 3] - hs[i * 3]) / dt, (hs[(n - 1) * 3 + 1] - hs[i * 3 + 1]) / dt];
  }

  function onDown(e) {
    auInit();
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (phase === "logo" && L.t > 0.8) { startIris(); return; }
    if (phase !== "play" && phase !== "iris") return;
    if (phase === "iris") return;
    if (e.target !== cv) return;
    e.preventDefault();
    try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    ptr.type = e.pointerType || "mouse"; ptr.id = e.pointerId; ptr.down = true; ptr.inside = true; ptr.first = true; ptr.hist.length = 0; ptr.speed = 0;
    ptr.action = e.shiftKey && ptr.type === "mouse" ? "throw" : mode;
    stroke(e.clientX, e.clientY, e.timeStamp);
    hideHint();
    if (ptr.action === "throw") { held = { x: e.clientX, y: e.clientY, r: 6, V: 0, roll: 0, fly: false, z: 0, vx: 0, vy: 0, vz: 0, t: 0 }; }
  }
  function onMove(e) {
    if (ptr.down && e.pointerId !== ptr.id) return;
    ptr.type = e.pointerType || "mouse"; ptr.inside = true;
    var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    if (!evs || !evs.length) evs = [e];
    for (var i = 0; i < evs.length; i++) stroke(evs[i].clientX, evs[i].clientY, evs[i].timeStamp || e.timeStamp);
  }
  function onUp(e) {
    if (!ptr.down || e.pointerId !== ptr.id) return;
    ptr.down = false;
    try { cv.releasePointerCapture(e.pointerId); } catch (_) {}
    if (held) {
      var v = flickVel(), sp = sqrt(v[0] * v[0] + v[1] * v[1]), b = held; held = null;
      if (e.type === "pointercancel" || sp < 230) {
        // set the snowball down: its snow goes back as a soft mound
        if (b.V > 2) build(b.x / CELL, b.y / CELL, M.max(1.5, b.r * 0.7 / CELL), b.V * 0.05);
      } else { stats.throws++; launch(b, v[0], v[1]); }
    }
    if (e.pointerType !== "mouse") ptr.inside = false;
  }

  function setMode(m) {
    mode = m;
    var bs = document.querySelectorAll("[data-mode]");
    for (var i = 0; i < bs.length; i++) bs[i].setAttribute("aria-pressed", bs[i].getAttribute("data-mode") === m ? "true" : "false");
  }
  function toggleSnow() {
    snowfallOn = !snowfallOn;
    var b = document.querySelector('[data-act="snowfall"]'); if (b) b.setAttribute("aria-pressed", snowfallOn ? "true" : "false");
    if (!snowfallOn) flakes.length = 0;
  }
  function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement; }
  function toggleFs() {
    var d = document.documentElement;
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (d.requestFullscreen || d.webkitRequestFullscreen).call(d);
  }
  function exitTo() { location.href = "index.html"; }

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    auInit();
    if (phase === "logo" && L.t > 0.8 && e.key !== "Escape") { startIris(); return; }
    var k = e.key.toLowerCase();
    if (k === "escape") { if (fsEl()) return; exitTo(); }
    else if (phase !== "play") return;
    else if (k === "r") resetSnow();
    else if (k === "s") toggleSnow();
    else if (k === "f") { if (document.fullscreenEnabled || document.webkitFullscreenEnabled) toggleFs(); }
    else if (k === "a") setSound(!AU.on);
    else if (k === "m") setMode(mode === "push" ? "build" : mode === "build" ? "throw" : "push");
    else if (k === "1") setMode("push"); else if (k === "2") setMode("build"); else if (k === "3") setMode("throw");
  }

  function onUiClick(e) {
    var t = e.target.closest ? e.target.closest("[data-mode],[data-act]") : null; if (!t) return;
    var m = t.getAttribute("data-mode"), a = t.getAttribute("data-act");
    if (m) setMode(m);
    else if (a === "reset") resetSnow();
    else if (a === "snowfall") toggleSnow();
    else if (a === "fullscreen") toggleFs();
    else if (a === "sound") setSound(!AU.on);
    hideHint();
  }

  /* ───────── sizing ───────── */
  var rzT = 0;
  function resize() {
    var nw = M.max(1, window.innerWidth), nh = M.max(1, window.innerHeight);
    W = nw; H = nh;
    S = M.min(window.devicePixelRatio || 1, 2); S = M.min(S, sqrt(3200000 / (W * H))); S = M.max(S, 0.75);
    cv.width = M.round(W * S); cv.height = M.round(H * S);
    ctx.setTransform(S, 0, 0, S, 0, 0);
    PR = coarse ? 17 : 13; BR = coarse ? 16 : 14;
    baseFlakes = clamp(W * H / 5200, 100, 320) * (coarse ? 0.8 : 1);
    allocGrid(phase !== "boot");
    if (phase === "logo") { var t = L.t; buildLogo(); L.t = t; }
    ctx.fillStyle = "#060406"; ctx.fillRect(0, 0, W, H);
    if (phase === "iris" || phase === "play") tileDirty.fill(1);
  }
  function onResize() { clearTimeout(rzT); rzT = setTimeout(resize, 120); }

  /* ───────── main loop ───────── */
  function frame(ts) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    var now = ts / 1000, dt = last ? M.min(0.05, now - last) : 0.016; last = now; if (dt <= 0) dt = 0.016;

    // adaptive quality from a frame-time average
    perfEMA += (dt * 1000 - perfEMA) * 0.05; perfT += dt;
    if (perfT > 1.2) {
      perfT = 0;
      if (perfEMA > 25 && quality > 0.35) quality = M.max(0.35, quality - 0.15);
      else if (perfEMA < 17.5 && quality < 1) quality = M.min(1, quality + 0.05);
    }

    if (phase === "logo") { drawLogo(dt); return; }

    ptr.speed *= M.exp(-dt * 5); auUpdate(dt);
    var t = now;
    if (phase === "play") { updateHeld(dt); updateBalls(dt); }
    updateDebris(dt); updateFlakes(dt, t); relax(); shadeDirty();
    if (phase === "iris") {
      irisT += dt; var p = clamp(irisT / IRIS, 0, 1);
      ctx.fillStyle = "#060406"; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.beginPath(); ctx.arc(W / 2, H / 2, easeIO(p) * sqrt(W * W + H * H) / 2 * 1.02 + 0.5, 0, 6.283); ctx.clip();
      drawWorld(dt); ctx.restore();
      if (L.disp) drawDisperse(dt);
      if (p >= 1) enterPlay();
    } else {
      drawWorld(dt);
      if (L.disp) drawDisperse(dt);
    }
  }

  function enterPlay() {
    phase = "play"; root.classList.remove("is-intro");
    ui.hidden = false; void ui.offsetWidth; ui.classList.add("is-on");
    setTimeout(function () { if (alive) hideHint(); }, 8000);
  }

  /* ───────── boot / teardown ───────── */
  function onVis() { last = 0; }
  function destroy() {
    alive = false; cancelAnimationFrame(raf);
    window.removeEventListener("resize", onResize); window.removeEventListener("keydown", onKey);
    window.removeEventListener("pagehide", destroy); document.removeEventListener("visibilitychange", onVis);
    cv.removeEventListener("pointerdown", onDown); cv.removeEventListener("pointermove", onMove);
    cv.removeEventListener("pointerup", onUp); cv.removeEventListener("pointercancel", onUp);
    cv.removeEventListener("pointerleave", onLeave); ui.removeEventListener("click", onUiClick);
    flakes.length = 0; pn = 0; balls.length = 0;
    if (AU.ctx) { try { AU.ctx.close(); } catch (_) {} }
  }
  function onLeave(e) { if (!ptr.down) ptr.inside = false; }

  function start() {
    if (!alive) return;
    resize(); makeGrain(); buildLogo(); shadeDirty();
    if (snowfallOn) setFlakes(baseFlakes);
    phase = "logo"; L.t = 0;
    if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) { /* keep fullscreen button hidden */ }
    else { var fbtn = document.querySelector('[data-act="fullscreen"]'); if (fbtn) fbtn.hidden = false; }
    var so = document.querySelector('[data-act="sound"]'); if (so) so.setAttribute("aria-pressed", AU.on ? "true" : "false");
    var sb = document.querySelector('[data-act="snowfall"]'); if (sb) sb.setAttribute("aria-pressed", snowfallOn ? "true" : "false");
    raf = requestAnimationFrame(frame);
  }

  window.addEventListener("resize", onResize);
  window.addEventListener("keydown", onKey);
  window.addEventListener("pagehide", destroy);
  document.addEventListener("visibilitychange", onVis);
  cv.addEventListener("pointerdown", onDown);
  cv.addEventListener("pointermove", onMove);
  cv.addEventListener("pointerup", onUp);
  cv.addEventListener("pointercancel", onUp);
  cv.addEventListener("pointerleave", onLeave);
  ui.addEventListener("click", onUiClick);
  cv.addEventListener("contextmenu", function (e) { e.preventDefault(); });

  W = window.innerWidth; H = window.innerHeight;
  var fontP = document.fonts && document.fonts.load ? Promise.race([document.fonts.load('800 100px "SXN Mont"', "SXN"), new Promise(function (r) { setTimeout(r, 1500); })]) : Promise.resolve();
  fontP.then(start, start);

  // test / debug surface
  window.SXN = {
    get phase() { return phase; }, get mode() { return mode; }, get quality() { return quality; }, stats: stats,
    counts: function () { return { debris: pn, flakes: flakes.length, balls: balls.length, held: !!held, rings: rings.length, logo: L.n, GW: GW, GH: GH, CELL: CELL }; },
    heightAt: function (x, y) { return h[(y / CELL | 0) * GW + (x / CELL | 0)]; },
    baseAt: function (x, y) { return h0[(y / CELL | 0) * GW + (x / CELL | 0)]; },
    skip: function () { if (phase === "logo") startIris(); }, destroy: destroy
  };
})();
