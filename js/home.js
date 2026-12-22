/* Home: keep "Saad" / "Parkar" each on a single line (scales the title down only when needed) */
(function () {
  "use strict";
  var title = document.querySelector(".hero__title"), main = document.querySelector(".hero__main");
  if (!title || !main) return;
  function fit() {
    title.style.fontSize = "";
    var avail = main.clientWidth, need = 0;
    title.querySelectorAll(".hero__line").forEach(function (l) {
      var cs = getComputedStyle(l), w = l.getBoundingClientRect().width + parseFloat(cs.marginLeft || 0);
      if (w > need) need = w;
    });
    if (need > avail && avail > 0) {
      var size = parseFloat(getComputedStyle(title).fontSize);
      title.style.fontSize = Math.floor(size * (avail / need) * 0.985) + "px";
    }
  }
  fit();
  window.addEventListener("resize", fit);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
})();

/* Home: soft pointer-following light (skipped for reduced motion / touch) */
(function () {
  "use strict";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!window.matchMedia("(hover: hover)").matches) return;

  var light = document.createElement("div");
  light.setAttribute("aria-hidden", "true");
  light.style.cssText =
    "position:fixed;left:0;top:0;width:520px;height:520px;margin:-260px 0 0 -260px;border-radius:50%;" +
    "pointer-events:none;z-index:-1;opacity:0;transition:opacity .6s;" +
    "background:radial-gradient(circle,rgba(205,31,10,.16),rgba(14,78,123,.08) 45%,transparent 70%);will-change:transform;";
  document.body.appendChild(light);

  var x = 0, y = 0, tx = 0, ty = 0, raf = null;
  function tick() {
    x += (tx - x) * 0.08; y += (ty - y) * 0.08;
    light.style.transform = "translate(" + x + "px," + y + "px)";
    raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.5 ? requestAnimationFrame(tick) : null;
  }
  window.addEventListener("pointermove", function (e) {
    tx = e.clientX; ty = e.clientY;
    light.style.opacity = "1";
    if (!raf) raf = requestAnimationFrame(tick);
  }, { passive: true });
  document.addEventListener("pointerleave", function () { light.style.opacity = "0"; });
})();
