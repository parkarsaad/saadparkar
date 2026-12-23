/* INTRO — editorial split-screen opening.
   Runs only when the inline <head> script marked <html class="intro-pending">
   (first visit this session, motion allowed, or ?intro=1). One rAF clock drives the cues;
   CSS handles easing. Optional sound is synthesised with WebAudio and only starts after
   the visitor presses the Sound button. Any failure falls back to the plain homepage. */
(function () {
  "use strict";
  var root = document.documentElement;
  if (!root.classList.contains("intro-pending")) return;
  if (window.__spIntroFailsafe) clearTimeout(window.__spIntroFailsafe);
  try { sessionStorage.setItem("sp-intro-seen", "1"); } catch (e) {}
  try { localStorage.setItem("sp-intro-last", String(Date.now())); } catch (e) {}

  var T_SPLIT = 4.5, T_END = 6.9;
  var overlay, stages = [], raf = 0, start = 0, done = false, skipped = false, revealed = false;
  var events = [], watchdog, soundBtn;

  var GREET = [
    { t: "Hello.", lang: "en" },
    { t: "नमस्ते", lang: "hi", word: true },   // conjuncts must stay shaped → animate as one unit
    { t: "Hola", lang: "es" },
    { t: "Bonjour", lang: "fr" },
    { t: "こんにちは", lang: "ja" }
  ];

  /* ---------- markup ---------- */
  function units(text, word, off) {
    if (word) return '<span class="c" style="--i:0">' + text + "</span>";
    var out = "", i = off || 0;
    Array.prototype.forEach.call(text, function (ch) {
      out += '<span class="c" style="--i:' + i++ + '">' + (ch === " " ? "&nbsp;" : ch) + "</span>";
    });
    return out;
  }
  function stageHTML(side) {
    var h = '<div class="stage stage--' + side + '" aria-hidden="true"><div class="stage__rule"></div>';
    if (side === "l") {
      h += '<div class="stage__id"><p class="stage__name">Saad Parkar</p><p class="stage__sub">Engineering student <i>✦</i> Developer</p></div>';
    } else {
      h += '<p class="stage__index"><span data-count>01</span> / 05</p>';
    }
    GREET.forEach(function (g, i) {
      h += '<div class="greet greet--' + g.lang + '" data-g="' + i + '" lang="' + g.lang + '"><span class="line">' + units(g.t, g.word) + "</span></div>";
    });
    h += '<p class="caption" data-cap><span class="line">' + units("My name is") + "</span></p>";
    h += '<div class="nameplate" data-name><span class="line">' + units("Saad") + '</span><span class="line">' + units("Parkar.", false, 3) + "</span></div></div>";
    return h;
  }

  function build() {
    overlay = document.createElement("div");
    overlay.className = "intro";
    overlay.setAttribute("role", "region");
    overlay.setAttribute("aria-label", "Opening animation");
    overlay.innerHTML =
      '<div class="intro__panel intro__panel--l">' + stageHTML("l") + "</div>" +
      '<div class="intro__panel intro__panel--r">' + stageHTML("r") + "</div>" +
      '<div class="intro__ui">' +
        '<button class="intro__btn" type="button" data-sound aria-pressed="false"><span class="intro__dot" aria-hidden="true"></span><span data-sound-label>Sound off</span></button>' +
        '<button class="intro__btn" type="button" data-skip>Skip intro <span aria-hidden="true">→</span></button>' +
      "</div>";
    document.body.appendChild(overlay);
    stages = Array.prototype.slice.call(overlay.querySelectorAll(".stage"));
    overlay.querySelector("[data-skip]").addEventListener("click", skip);
    soundBtn = overlay.querySelector("[data-sound]");
    soundBtn.addEventListener("click", toggleSound);
    document.addEventListener("keydown", onKey);
  }
  function onKey(e) { if (e.key === "Escape") skip(); }

  function each(sel, fn) { stages.forEach(function (s) { var el = s.querySelector(sel); if (el) fn(el); }); }
  function show(sel) { each(sel, function (el) { el.classList.remove("is-out"); el.classList.add("is-in"); }); }
  function hide(sel) { each(sel, function (el) { el.classList.remove("is-in"); el.classList.add("is-out"); }); }
  function count(n) { each("[data-count]", function (el) { el.textContent = "0" + n; }); }

  /* ---------- timeline ---------- */
  function at(t, fn) { events.push({ t: t, fn: fn, fired: false }); }
  function setup() {
    at(0.1, function () { overlay.classList.add("draw"); });
    at(0.3, function () { overlay.classList.add("show-id"); });
    at(0.5, function () { overlay.classList.add("show-index"); });
    at(1.0, function () { show('[data-g="0"]'); });
    at(1.6, function () { show("[data-cap]"); });
    at(2.4, function () { hide('[data-g="0"]'); hide("[data-cap]"); });
    var t0 = 2.5, step = 0.36;
    for (var i = 1; i < GREET.length; i++) (function (i) {
      at(t0 + (i - 1) * step, function () { if (i > 1) hide('[data-g="' + (i - 1) + '"]'); show('[data-g="' + i + '"]'); count(i + 1); });
    })(i);
    at(3.94, function () { hide('[data-g="4"]'); show("[data-name]"); });
    at(T_SPLIT, split);
    at(T_END, finish);
  }

  function reveal(quick) {
    if (revealed) return;
    revealed = true;
    if (quick) root.classList.add("intro-quick");
    root.classList.remove("intro-pending");        // also releases the scroll lock
    root.classList.add("intro-reveal");
    setTimeout(function () { root.classList.remove("intro-reveal", "intro-quick"); }, 4200);
  }
  function split() { overlay.classList.add("is-split"); reveal(false); }

  /* ---------- loop ---------- */
  function tick(now) {
    if (done) return;
    if (!start) start = now;
    var t = (now - start) / 1000;
    audioTime = t;
    try {
      for (var i = 0; i < events.length; i++) {
        var e = events[i];
        if (!e.fired && t >= e.t) { e.fired = true; e.fn(); if (done) return; }
      }
    } catch (err) { return fail(); }
    raf = requestAnimationFrame(tick);
  }

  function skip() {
    if (done || skipped) return;
    skipped = true;
    stopAudio(true);
    overlay.classList.add("is-skipping");
    reveal(true);
    setTimeout(finish, 450);
  }

  function finish() {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    clearTimeout(watchdog);
    document.removeEventListener("keydown", onKey);
    reveal(false);                                  // safety: never leave the page hidden
    stopAudio(false);
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null; stages = [];
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }
  function fail() {
    done = true;
    cancelAnimationFrame(raf); clearTimeout(watchdog);
    root.classList.remove("intro-pending");
    document.removeEventListener("keydown", onKey);
    stopAudio(false);
    var o = document.querySelector(".intro"); if (o && o.parentNode) o.parentNode.removeChild(o);
  }

  /* ---------- sound: original, synthesised, opt-in ---------- */
  var actx = null, master = null, noiseBuf = null, soundOn = false, audioTime = 0, scheduled = {};

  function ensureAudio() {
    if (actx) return actx.state !== "closed";
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    actx = new AC();
    master = actx.createGain(); master.gain.value = 0; master.connect(actx.destination);
    var len = actx.sampleRate * 2, buf = actx.createBuffer(1, len, actx.sampleRate), d = buf.getChannelData(0), b0 = 0, b1 = 0, b2 = 0;
    for (var i = 0; i < len; i++) {                       // pink-ish noise, soft and un-harsh
      var w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
    }
    noiseBuf = buf;
    return true;
  }
  function noiseSrc(when, dur) {
    var s = actx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    s.start(when, Math.random() * 1.5); s.stop(when + dur); return s;
  }
  function env(g, when, peak, a, dur) {
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(peak, when + a);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  }
  var CUES = [
    { id: "texture", t: 0, fn: function (w, off) {          // soft cinematic opening texture
      var dur = Math.max(0.6, 3.4 - off), n = noiseSrc(w, dur), lp = actx.createBiquadFilter(), g = actx.createGain();
      lp.type = "lowpass"; lp.frequency.value = 520; n.connect(lp); lp.connect(g); g.connect(master);
      env(g, w, 0.5, Math.min(1.1, dur * 0.4), dur);
      [92, 138.6].forEach(function (f, i) {
        var o = actx.createOscillator(), og = actx.createGain(); o.type = "sine"; o.frequency.value = f;
        o.connect(og); og.connect(master); env(og, w, 0.05 - i * 0.02, Math.min(1.4, dur * 0.5), dur); o.start(w); o.stop(w + dur);
      });
    } },
    { id: "whoosh", t: 4.1, fn: function (w) {              // subtle transition whoosh
      var n = noiseSrc(w, 1.2), bp = actx.createBiquadFilter(), g = actx.createGain();
      bp.type = "bandpass"; bp.Q.value = 0.9;
      bp.frequency.setValueAtTime(260, w); bp.frequency.exponentialRampToValueAtTime(3200, w + 0.95);
      n.connect(bp); bp.connect(g); g.connect(master); env(g, w, 0.55, 0.5, 1.1);
    } },
    { id: "impact", t: 4.5, fn: function (w) {               // delicate impact on the split
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(118, w); o.frequency.exponentialRampToValueAtTime(42, w + 0.5);
      o.connect(g); g.connect(master); env(g, w, 0.7, 0.012, 0.6); o.start(w); o.stop(w + 0.65);
      var n = noiseSrc(w, 0.12), hp = actx.createBiquadFilter(), ng = actx.createGain();
      hp.type = "highpass"; hp.frequency.value = 3500; n.connect(hp); hp.connect(ng); ng.connect(master); env(ng, w, 0.25, 0.004, 0.09);
      var c = actx.createOscillator(), cg = actx.createGain();
      c.type = "sine"; c.frequency.value = 1318.5; c.connect(cg); cg.connect(master); env(cg, w + 0.01, 0.06, 0.01, 0.9); c.start(w); c.stop(w + 1);
    } }
  ];

  function scheduleCues() {
    var now = actx.currentTime;
    CUES.forEach(function (c) {
      if (scheduled[c.id]) return;
      var ok = c.id === "texture" ? audioTime < 3.0 : c.t > audioTime + 0.02;
      if (ok) {
        scheduled[c.id] = true;
        c.fn(now + Math.max(0, c.t - audioTime), Math.max(0, audioTime - c.t));
      }
    });
  }
  function toggleSound() {
    if (done) return;
    soundOn = !soundOn;
    var label = soundBtn.querySelector("[data-sound-label]");
    soundBtn.setAttribute("aria-pressed", String(soundOn));
    label.textContent = soundOn ? "Sound on" : "Sound off";
    if (soundOn) {
      if (!ensureAudio()) { soundOn = false; soundBtn.setAttribute("aria-pressed", "false"); label.textContent = "Sound off"; return; }
      var go = function () { master.gain.setTargetAtTime(0.7, actx.currentTime, 0.04); scheduleCues(); };
      if (actx.state === "suspended") actx.resume().then(go, function () {}); else go();   // created inside the click → allowed
    } else if (actx) {
      master.gain.setTargetAtTime(0, actx.currentTime, 0.04);
    }
  }
  function stopAudio(fast) {
    if (!actx) return;
    var c = actx;
    try { master.gain.setTargetAtTime(0, c.currentTime, fast ? 0.03 : 0.08); } catch (e) {}
    setTimeout(function () { try { c.close(); } catch (e) {} }, fast ? 250 : 600);
    actx = null;
  }

  /* ---------- go ---------- */
  try {
    build();
    setup();
    watchdog = setTimeout(finish, (T_END + 3) * 1000);   // never trap the visitor
    var fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
    Promise.race([fontsReady, new Promise(function (r) { setTimeout(r, 700); })]).then(function () {
      if (!done) raf = requestAnimationFrame(tick);
    });
  } catch (err) { fail(); }
})();
