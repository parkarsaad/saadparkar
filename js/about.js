/* About: highlight the section currently in view in the contents list */
(function () {
  "use strict";
  var links = Array.prototype.slice.call(document.querySelectorAll(".ab-toc a"));
  if (!links.length || !("IntersectionObserver" in window)) return;

  var map = {};
  links.forEach(function (a) { map[a.getAttribute("href").slice(1)] = a; });

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (en.isIntersecting) {
        links.forEach(function (l) { l.classList.remove("is-active"); });
        var a = map[en.target.id];
        if (a) a.classList.add("is-active");
      }
    });
  }, { rootMargin: "-30% 0px -60% 0px" });

  Object.keys(map).forEach(function (id) {
    var s = document.getElementById(id);
    if (s) io.observe(s);
  });
})();
