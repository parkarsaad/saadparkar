/* scrolltype.js — scroll-controlled typing for headings and paragraphs.
 *
 * One engine, one source of truth: the scroll position.
 *   scroll down  -> characters are typed, in place, one by one
 *   scroll up    -> the same characters are removed again, last to first (backspace)
 *   stop         -> the text freezes on exactly that character
 *
 * How it works
 *  - Every target's text is split into word and character spans (layout never changes:
 *    untyped characters are only visibility:hidden, so line breaks and heights are final from the start).
 *  - Each target gets a scroll window [start, end] in document coordinates. Its progress is
 *    clamp((scrollY - start) / (end - start)); characters shown = round(progress * total).
 *  - One passive scroll listener marks the frame dirty; one requestAnimationFrame applies it.
 *    Nothing runs while the page is still. No timers drive the typing.
 *  - The single exception: text already inside the first screen when the page opens is written
 *    in once (time based, then it hands over to scroll) so the top of the page is never blank.
 *
 * Off switches: reduced motion, ?type=0 (remembered for the tab), data-type="off" on any element,
 * ScrollType.destroy() (restores the original markup). Without JS the text is plain.
 */
(function () {
  "use strict";
  var doc = document, root = doc.documentElement, win = window;
  var reduce = win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)");
  try {
    var m = /[?&]type=(0|1)\b/.exec(location.search);
    if (m) sessionStorage.setItem("sp-type", m[1]);
    if (sessionStorage.getItem("sp-type") === "0") return;
  } catch (e) {}
  if (reduce && reduce.matches) return;

  var cfg = win.SCROLLTYPE_CONFIG || {};
  var SELECTOR = cfg.selector || [
    "main h1", "main h2", "main h3",
    ".hero__intro", ".hero__role-text", ".chapter__t", ".chapter__d",
    "main p", "main li", ".site-footer .footer__name"
  ].join(",");
  // never typed: small UI labels, mono captions, buttons, chips, e-mail, anything marked off
  var SKIP = ".label, .mono, .tag, .btn, .ct__email-v, .ct__email-note, .hero__scroll, .hero__rail, .footer__base, .interests, [data-type='off'], [aria-hidden='true'], nav, button, form";

  var items = [], scrollY = 0, vh = 0, maxScroll = 0, mobile = false;
  var dirty = false, raf = 0, measureT = 0, primeRaf = 0, started = false, io = null, ro = null, mo = null;

  /* ---------- build ---------- */
  function eligible(el) {
    if (el.closest(SKIP)) return false;
    if (el.querySelector("a, button, input, img, svg")) return false;         // keep links and media untouched
    if (el.tagName === "LI") { if (el.children.length) return false; if ((el.textContent || "").trim().length < 24 || el.querySelector("h1,h2,h3,p")) return false; }
    if (!(el.textContent || "").trim()) return false;
    // nested targets: the outer element wins only if no target sits inside it
    return !el.querySelector(SELECTOR);
  }

  function split(el) {
    var plain = [];
    (function flat(n) {
      n.childNodes.forEach(function (c) {
        if (c.nodeType === 3) plain.push(c.data); else if (c.nodeName === "BR") plain.push(" "); else flat(c);
      });
    })(el);
    var full = plain.join("").replace(/\s+/g, " ").trim();

    var chars = [], words = [];
    (function walk(n) {
      Array.prototype.slice.call(n.childNodes).forEach(function (c) {
        if (c.nodeType === 3) {
          var parts = c.data.split(/([ \t\r\n]+)/), frag = doc.createDocumentFragment();
          parts.forEach(function (part) {
            if (!part) return;
            if (/^[ \t\r\n]+$/.test(part)) { frag.appendChild(doc.createTextNode(part)); return; }
            var w = doc.createElement("span"); w.className = "st-w"; w.setAttribute("aria-hidden", "true");
            Array.from(part).forEach(function (ch) {
              var s = doc.createElement("span"); s.className = "st-c"; s.textContent = ch;
              w.appendChild(s); chars.push(s); words.push(w);
            });
            frag.appendChild(w);
          });
          var disp = win.getComputedStyle(n).display;
          if (/flex|grid/.test(disp)) { var run = doc.createElement("span"); run.className = "st-run"; run.appendChild(frag); frag = run; }   // keep a text run a single flex/grid item
          n.replaceChild(frag, c);
        } else if (c.nodeType === 1 && c.nodeName !== "BR") walk(c);
      });
    })(el);

    var sr = doc.createElement("span"); sr.className = "st-sr"; sr.textContent = full;
    el.insertBefore(sr, el.firstChild);
    return { chars: chars, words: words };
  }

  function build() {
    var list = doc.querySelectorAll(SELECTOR);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (!eligible(el)) continue;
      var orig = el.innerHTML, parts = split(el);
      if (!parts.chars.length) { el.innerHTML = orig; continue; }
      el.classList.add("st-free");
      items.push({ el: el, orig: orig, chars: parts.chars, words: parts.words, n: parts.chars.length,
        shown: 0, floor: 0, start: 0, end: 1, prime: false, lastC: null, actW: null });
    }
  }

  /* ---------- measure (document coordinates, ignores transforms) ---------- */
  function docTop(el) { var y = 0; while (el) { y += el.offsetTop; el = el.offsetParent; } return y; }

  function measure() {
    vh = win.innerHeight; mobile = win.innerWidth < 768;
    maxScroll = Math.max(0, root.scrollHeight - vh);
    var k = mobile ? 2.0 : 2.6;
    items.forEach(function (it) {
      var top = docTop(it.el), range = Math.min(0.85 * vh, Math.max(0.22 * vh, it.n * k));
      var start = top - 0.9 * vh, end = start + range;
      if (end > maxScroll) { end = maxScroll; start = Math.min(start, end - Math.min(range, 0.18 * vh)); }   // bottom of the page must finish
      it.start = start; it.end = Math.max(start + 1, end);
      it.prime = start <= 4;                                                   // already on the first screen at load
    });
  }

  /* ---------- apply ---------- */
  function progress(it) { return Math.min(1, Math.max(0, (scrollY - it.start) / (it.end - it.start))); }

  function render(it, target) {
    var from = it.shown, c, i;
    if (target === from) return;
    if (target > from) for (i = from; i < target; i++) it.chars[i].classList.add("on");
    else for (i = from - 1; i >= target; i--) it.chars[i].classList.remove("on");
    it.shown = target;
    if (it.lastC) it.lastC.classList.remove("last");
    if (it.actW) it.actW.classList.remove("st-act");
    it.lastC = it.actW = null;
    if (target > 0 && target < it.n) {                       // caret + active word only while a line is mid-write
      c = it.chars[target - 1]; c.classList.add("last"); it.lastC = c;
      it.actW = it.words[target - 1]; it.actW.classList.add("st-act");
    }
  }

  function update() {
    raf = 0; dirty = false;
    scrollY = win.pageYOffset || root.scrollTop || 0;
    for (var i = 0; i < items.length; i++) {
      var it = items[i], p = Math.max(progress(it), it.floor);
      render(it, Math.round(p * it.n));
    }
  }
  function request() { if (!raf) raf = win.requestAnimationFrame(update); }

  /* ---------- first-screen entrance (the only time-based part) ---------- */
  function primeAll() {
    var t0 = 0, list = items.filter(function (it) { return it.prime && it.floor < 1 && progress(it) < 1; });
    if (!list.length) return;
    list.forEach(function (it, i) { it.pt = i * 170; it.pd = Math.min(1500, Math.max(380, it.n * 22)); });
    function tick(ts) {
      if (!t0) t0 = ts;
      var el = ts - t0, live = false;
      list.forEach(function (it) { var f = Math.min(1, Math.max(0, (el - it.pt) / it.pd)); it.floor = f; if (f < 1) live = true; });
      update();
      primeRaf = live ? win.requestAnimationFrame(tick) : 0;
    }
    primeRaf = win.requestAnimationFrame(tick);
  }

  /* ---------- lifecycle ---------- */
  function onScroll() { dirty = true; request(); }
  function onResize() { clearTimeout(measureT); measureT = setTimeout(function () { measure(); request(); }, 120); }

  function start() {
    if (started) return; started = true;
    build();
    if (!items.length) return;
    measure(); update();
    win.addEventListener("scroll", onScroll, { passive: true });
    win.addEventListener("resize", onResize, { passive: true });
    win.addEventListener("load", onResize);
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(onResize);
    if ("ResizeObserver" in win) { ro = new ResizeObserver(onResize); ro.observe(doc.body); }
    if (!root.classList.contains("intro-pending")) setTimeout(primeAll, 250);
    else {                                                                      // wait for the opening sequence to finish
      mo = new MutationObserver(function () { if (!root.classList.contains("intro-pending")) { mo.disconnect(); mo = null; setTimeout(primeAll, 350); } });
      mo.observe(root, { attributes: true, attributeFilter: ["class"] });
    }
  }

  function destroy() {
    win.removeEventListener("scroll", onScroll); win.removeEventListener("resize", onResize); win.removeEventListener("load", onResize);
    if (ro) ro.disconnect(); if (mo) mo.disconnect();
    if (raf) win.cancelAnimationFrame(raf); if (primeRaf) win.cancelAnimationFrame(primeRaf);
    clearTimeout(measureT);
    items.forEach(function (it) { it.el.innerHTML = it.orig; it.el.classList.remove("st-free"); });
    items = []; started = false;
  }
  if (reduce && reduce.addEventListener) reduce.addEventListener("change", function () { if (reduce.matches) destroy(); });

  win.ScrollType = { destroy: destroy, _items: function () { return items; }, _update: update };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start); else start();
})();
