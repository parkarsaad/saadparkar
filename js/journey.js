/* Journey: spine fills as the reader scrolls through the timeline */
(function () {
  "use strict";
  var tl = document.querySelector(".timeline");
  if (!tl) return;

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var ticking = false;

  function update() {
    ticking = false;
    var r = tl.getBoundingClientRect();
    var vh = window.innerHeight;
    var p = (vh * 0.6 - r.top) / r.height;
    p = Math.max(0, Math.min(1, p));
    tl.style.setProperty("--progress", reduce ? 1 : p.toFixed(4));
  }
  function request() {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }
  update();
  window.addEventListener("scroll", request, { passive: true });
  window.addEventListener("resize", request);
})();
