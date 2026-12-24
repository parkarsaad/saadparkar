/* mobile.js — phone-only floating nav bar + task manager (see css/mobile.css).
 * The components are built on every page but only displayed at max-width:767px.
 * The site has no existing task system or backend, so tasks are stored on the
 * visitor's own device (localStorage key "sp-tasks"). Nothing is pre-filled. */
(function () {
  "use strict";
  var doc = document, body = doc.body;
  var BASE = (function () {
    var s = doc.currentScript || doc.querySelector('script[src$="js/mobile.js"]');
    try { return new URL("../", s.src); } catch (e) { return new URL("./", location.href); }
  })();
  function u(p) { return new URL(p, BASE).href; }

  /* ---------- icons (Lucide-style, 24px, 1.75 stroke) ---------- */
  var I = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
    work: '<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    tasks: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.8L16.3 9.5"/>',
    more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
    chev: '<path d="m9 6 6 6-6 6"/>'
  };
  function svg(n) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + I[n] + "</svg>"; }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (e) {} }

  /* ---------- bottom pill nav ---------- */
  var page = location.pathname.split("/").pop() || "index.html";
  if (/\/projects\//.test(location.pathname)) page = "projects.html";
  var TABS = [
    { k: "home", label: "Home", href: "index.html", icon: "home" },
    { k: "projects", label: "Projects", href: "projects.html", icon: "work" },
    { k: "about", label: "About", href: "about.html", icon: "user" },
    { k: "tasks", label: "Tasks", icon: "tasks" },
    { k: "more", label: "More", icon: "more" }
  ];
  var activeIdx = -1;
  TABS.forEach(function (t, i) { if (t.href === page) activeIdx = i; });
  if (page === "journey.html" || page === "contact.html") activeIdx = 4;

  var nav = doc.createElement("nav");
  nav.className = "mnav"; nav.setAttribute("aria-label", "Primary mobile");
  nav.innerHTML = '<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs><filter id="m-goo" x="-10%" y="-40%" width="120%" height="180%" color-interpolation-filters="sRGB"><feGaussianBlur in="SourceGraphic" stdDeviation="3.5" result="b"/><feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8"/></filter></defs></svg><ul class="mnav__list"><span class="mnav__goo" aria-hidden="true"><span class="mnav__ind"></span><span class="mnav__ind2"></span></span>' + TABS.map(function (t) {
    var inner = svg(t.icon) + "<span>" + t.label + "</span>";
    return "<li>" + (t.href
      ? '<a class="mnav__tab" data-k="' + t.k + '" href="' + u(t.href) + '"' + (activeIdx >= 0 && TABS[activeIdx] === t ? ' aria-current="page"' : "") + ">" + inner + "</a>"
      : '<button class="mnav__tab" type="button" data-k="' + t.k + '" aria-pressed="false">' + inner + "</button>") + "</li>";
  }).join("") + "</ul>";
  body.appendChild(nav);
  var ind = nav.querySelector(".mnav__goo"), tabEls = nav.querySelectorAll(".mnav__tab");
  var moveT;
  function setInd(i) {
    if (i < 0) { nav.setAttribute("data-none", ""); return; }
    nav.removeAttribute("data-none"); ind.style.setProperty("--i", i);
    nav.classList.add("is-moving"); clearTimeout(moveT); moveT = setTimeout(function () { nav.classList.remove("is-moving"); }, 800);
  }
  setInd(activeIdx);

  /* ---------- sheets (shared scrim) ---------- */
  var scrim = doc.createElement("div"); scrim.className = "mscrim"; body.appendChild(scrim);
  var openSheet = null;
  function showSheet(el) {
    openSheet = el; scrim.classList.add("is-open"); el.classList.add("is-open"); body.classList.add("m-lock");
  }
  function hideSheet() {
    if (!openSheet) return; var el = openSheet; openSheet = null;
    el.classList.remove("is-open", "is-drag"); el.style.transform = ""; scrim.classList.remove("is-open");
    if (!tasksOpen) body.classList.remove("m-lock");
    if (tabMoreBtn) tabMoreBtn.setAttribute("aria-pressed", "false"), restoreInd();
  }
  scrim.addEventListener("click", hideSheet);
  doc.addEventListener("keydown", function (e) { if (e.key === "Escape") { if (openSheet) hideSheet(); else if (tasksOpen) closeTasks(); } });

  function dragToDismiss(sheet, handles) {
    var y0 = 0, dy = 0, on = false;
    handles.forEach(function (h) {
      h.addEventListener("touchstart", function (e) { on = true; y0 = e.touches[0].clientY; dy = 0; sheet.classList.add("is-drag"); }, { passive: true });
      h.addEventListener("touchmove", function (e) { if (!on) return; dy = Math.max(0, e.touches[0].clientY - y0); sheet.style.transform = "translateY(" + dy + "px)"; }, { passive: true });
      h.addEventListener("touchend", function () { if (!on) return; on = false; sheet.classList.remove("is-drag"); sheet.style.transform = ""; if (dy > 90) hideSheet(); });
    });
  }

  /* ---------- More sheet ---------- */
  var more = doc.createElement("div");
  more.className = "msheet"; more.setAttribute("role", "dialog"); more.setAttribute("aria-label", "More"); more.setAttribute("aria-modal", "true");
  var cfg = window.SITE || {}, soc = cfg.social || {};
  more.innerHTML = '<div class="msheet__grab"></div><div class="msheet__bar"><h2>More</h2><button class="mbtn-text mbtn-text--go" type="button" data-close>Done</button></div><div class="mmore">' +
    '<a href="' + u("journey.html") + '">Journey' + svg("chev") + "</a>" +
    '<a href="' + u("contact.html") + '">Contact' + svg("chev") + "</a>" +
    '<a href="' + u("winter.html") + '">Winter playground' + svg("chev") + "</a>" +
    (soc.github ? '<a href="' + esc(soc.github) + '" target="_blank" rel="noopener noreferrer">GitHub' + svg("chev") + "</a>" : "") +
    (soc.linkedin ? '<a href="' + esc(soc.linkedin) + '" target="_blank" rel="noopener noreferrer">LinkedIn' + svg("chev") + "</a>" : "") + "</div>";
  body.appendChild(more);
  more.querySelector("[data-close]").addEventListener("click", hideSheet);
  dragToDismiss(more, [more.querySelector(".msheet__grab"), more.querySelector(".msheet__bar")]);
  var tabMoreBtn = nav.querySelector('[data-k="more"]');
  function restoreInd() { nav.toggleAttribute("data-tasks", tasksOpen); setInd(tasksOpen ? 3 : activeIdx); tabEls.forEach(function (t) { if (t.dataset.k === "tasks") t.setAttribute("aria-pressed", String(tasksOpen)); }); }
  tabMoreBtn.addEventListener("click", function () {
    buzz(); if (openSheet === more) return hideSheet();
    if (openSheet) hideSheet();
    tabMoreBtn.setAttribute("aria-pressed", "true"); setInd(4); showSheet(more);
  });

  /* ---------- tasks: data ---------- */
  var KEY = "sp-tasks", tasks = [];
  try { tasks = JSON.parse(localStorage.getItem(KEY) || "[]"); if (!Array.isArray(tasks)) tasks = []; } catch (e) { tasks = []; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(tasks)); } catch (e) {} }
  var CATS = ["Study", "Project", "Personal", "Other"];
  var PRIO = { high: 0, med: 1, low: 2 }, PLABEL = { high: "High", med: "Medium", low: "Low" };
  function iso(d) { var m = d.getMonth() + 1, day = d.getDate(); return d.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (day < 10 ? "0" : "") + day; }
  function todayIso() { return iso(new Date()); }
  function dueLabel(due) {
    if (!due) return { t: "No date", late: false };
    var t = todayIso(), tm = new Date(); tm.setDate(tm.getDate() + 1);
    if (due === t) return { t: "Today", late: false };
    if (due === iso(tm)) return { t: "Tomorrow", late: false };
    var d = new Date(due + "T00:00:00"), s = d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
    return due < t ? { t: "Overdue · " + s, late: true } : { t: s, late: false };
  }

  /* ---------- tasks: view ---------- */
  var tview = doc.createElement("section");
  tview.className = "mtasks"; tview.setAttribute("aria-label", "Tasks"); tview.setAttribute("aria-hidden", "true");
  tview.innerHTML = '<div class="mt">' +
    '<div class="mt__head"><h2 class="mt__title">Tasks</h2><button class="mt__add" type="button" aria-label="Add task">' + svg("plus") + "</button></div>" +
    '<div class="mt__card"><svg class="mt__ring" viewBox="0 0 48 48" aria-hidden="true"><circle class="bg" cx="24" cy="24" r="20"/><circle class="fg" cx="24" cy="24" r="20" stroke-dasharray="125.66" stroke-dashoffset="125.66"/></svg><div class="mt__stat"><b data-pct>No tasks yet</b><span data-sub>Add one to get started</span></div></div>' +
    '<label class="mt__search">' + svg("search") + '<input type="search" placeholder="Search tasks" aria-label="Search tasks" enterkeyhint="search"></label>' +
    '<div class="mseg" role="group" aria-label="View">' + [["today", "Today"], ["upcoming", "Upcoming"], ["done", "Completed"], ["all", "All"]].map(function (v, i) { return '<button type="button" data-v="' + v[0] + '" aria-pressed="' + (i === 0) + '">' + v[1] + "</button>"; }).join("") + "</div>" +
    '<div class="mt__chips" role="group" aria-label="Category"><button class="mchip" type="button" data-c="" aria-pressed="true">All</button>' + CATS.map(function (c) { return '<button class="mchip" type="button" data-c="' + c + '" aria-pressed="false">' + c + "</button>"; }).join("") + "</div>" +
    '<div data-out></div></div>';
  body.appendChild(tview);
  var out = tview.querySelector("[data-out]"), searchEl = tview.querySelector("input[type=search]");
  var viewKey = "today", catKey = "", query = "", tasksOpen = false;

  function visible() {
    var t = todayIso(), q = query.trim().toLowerCase();
    return tasks.filter(function (k) {
      if (catKey && k.cat !== catKey) return false;
      if (q && (k.title + " " + (k.desc || "") + " " + k.cat).toLowerCase().indexOf(q) < 0) return false;
      if (viewKey === "today") return !k.done && k.due && k.due <= t;
      if (viewKey === "upcoming") return !k.done && (!k.due || k.due > t);
      if (viewKey === "done") return k.done;
      return true;
    }).sort(function (a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (viewKey === "done") return (b.doneAt || 0) - (a.doneAt || 0);
      var da = a.due || "9999", db = b.due || "9999";
      return da < db ? -1 : da > db ? 1 : PRIO[a.prio] - PRIO[b.prio];
    });
  }
  function rowHtml(k) {
    var d = dueLabel(k.due);
    return '<li class="mrow' + (k.done ? " is-done" : "") + '" data-id="' + k.id + '">' +
      '<button class="mcheck" type="button" role="checkbox" aria-checked="' + k.done + '" aria-label="' + (k.done ? "Mark incomplete: " : "Mark complete: ") + esc(k.title) + '">' + svg("check") + "</button>" +
      '<button class="mrow__main" type="button" aria-label="Edit ' + esc(k.title) + '"><span class="mrow__title">' + esc(k.title) + "</span>" +
      (k.desc ? '<span class="mrow__desc">' + esc(k.desc) + "</span>" : "") +
      '<span class="mrow__meta"><span class="mprio" data-p="' + k.prio + '"><i></i>' + PLABEL[k.prio] + "</span><span>" + esc(k.cat) + '</span><span class="' + (d.late && !k.done ? "late" : "") + '">' + d.t + "</span></span></button></li>";
  }
  function render() {
    var list = visible(), total = tasks.length, done = tasks.filter(function (k) { return k.done; }).length;
    var pct = total ? done / total : 0;
    tview.querySelector(".fg").style.strokeDashoffset = 125.66 * (1 - pct);
    tview.querySelector("[data-pct]").textContent = total ? Math.round(pct * 100) + "% complete" : "No tasks yet";
    tview.querySelector("[data-sub]").textContent = total ? done + " of " + total + " completed" : "Add one to get started";
    if (!list.length) {
      var msg = !total ? ["Nothing here yet", "Tap + to add your first task."] : query || catKey ? ["No matches", "Try a different search or category."] :
        viewKey === "today" ? ["Nothing due today", "Tasks with a date of today or earlier appear here."] :
        viewKey === "upcoming" ? ["Nothing upcoming", "Tasks with a later date or no date appear here."] : viewKey === "done" ? ["Nothing completed yet", "Finished tasks collect here."] : ["Nothing here", ""];
      out.innerHTML = '<div class="mt__list"><div class="mt__empty"><b>' + msg[0] + "</b>" + msg[1] + "</div></div>"; return;
    }
    out.innerHTML = '<ul class="mt__list">' + list.map(rowHtml).join("") + "</ul>";
  }

  out.addEventListener("click", function (e) {
    var row = e.target.closest(".mrow"); if (!row) return;
    var k = tasks.filter(function (x) { return x.id === row.dataset.id; })[0]; if (!k) return;
    if (e.target.closest(".mcheck")) {
      buzz(12); k.done = !k.done; k.doneAt = k.done ? Date.now() : 0; save();
      row.classList.toggle("is-done", k.done); row.querySelector(".mcheck").setAttribute("aria-checked", String(k.done));
      var tot = tasks.length, dn = tasks.filter(function (x) { return x.done; }).length;
      tview.querySelector(".fg").style.strokeDashoffset = 125.66 * (1 - dn / tot);
      tview.querySelector("[data-pct]").textContent = Math.round(dn / tot * 100) + "% complete";
      tview.querySelector("[data-sub]").textContent = dn + " of " + tot + " completed";
      var leaves = (viewKey === "today" || viewKey === "upcoming") && k.done || viewKey === "done" && !k.done;
      setTimeout(function () { if (leaves) { row.classList.add("is-leaving"); setTimeout(render, 420); } else render(); }, 520);
    } else openEditor(k);
  });
  tview.querySelector(".mt__add").addEventListener("click", function () { buzz(); openEditor(null); });
  searchEl.addEventListener("input", function () { query = searchEl.value; render(); });
  tview.querySelector(".mseg").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return; buzz(5); viewKey = b.dataset.v;
    tview.querySelectorAll(".mseg button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); }); render();
  });
  tview.querySelector(".mt__chips").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return; buzz(5); catKey = b.dataset.c;
    tview.querySelectorAll(".mchip").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); }); render();
  });

  function openTasks() {
    if (openSheet) hideSheet(); tasksOpen = true; render();
    tview.classList.add("is-open"); tview.setAttribute("aria-hidden", "false"); body.classList.add("m-lock");
    restoreInd(); tview.scrollTop = 0;
  }
  function closeTasks() {
    tasksOpen = false; tview.classList.remove("is-open"); tview.setAttribute("aria-hidden", "true");
    if (!openSheet) body.classList.remove("m-lock"); restoreInd();
  }
  nav.querySelector('[data-k="tasks"]').addEventListener("click", function () { buzz(); tasksOpen ? closeTasks() : openTasks(); });
  tabEls.forEach(function (t) {
    if (t.tagName === "A") t.addEventListener("click", function (e) {
      buzz(5); if (tasksOpen) { if (t.getAttribute("aria-current") === "page") { e.preventDefault(); closeTasks(); } }
    });
  });

  /* ---------- tasks: add / edit sheet ---------- */
  var ed = doc.createElement("div");
  ed.className = "msheet"; ed.setAttribute("role", "dialog"); ed.setAttribute("aria-modal", "true"); ed.setAttribute("aria-label", "Task");
  ed.innerHTML = '<div class="msheet__grab"></div><div class="msheet__bar"><button class="mbtn-text" type="button" data-cancel>Cancel</button><h2 data-h>New task</h2><span style="width:52px"></span></div>' +
    '<form class="mform" novalidate>' +
    '<div class="mgroup"><input name="title" type="text" placeholder="Title" maxlength="120" autocomplete="off" required aria-label="Title"><textarea name="desc" placeholder="Description" maxlength="400" aria-label="Description"></textarea></div>' +
    '<div class="mgroup"><label class="mfield"><span>Due date</span><input name="due" type="date"></label>' +
    '<div class="mfield"><span>Priority</span><div class="mseg" role="group" aria-label="Priority">' + ["low", "med", "high"].map(function (p) { return '<button type="button" data-p="' + p + '" aria-pressed="false">' + PLABEL[p] + "</button>"; }).join("") + "</div></div>" +
    '<label class="mfield"><span>Category</span><select name="cat" aria-label="Category">' + CATS.map(function (c) { return "<option>" + c + "</option>"; }).join("") + "</select></label></div>" +
    '<button class="msave" type="submit" disabled>Save task</button><button class="mdelete" type="button" data-del hidden>Delete task</button></form>';
  body.appendChild(ed);
  var form = ed.querySelector("form"), editing = null, prio = "med";
  var saveBtn = ed.querySelector(".msave"), delBtn = ed.querySelector("[data-del]");
  function setPrio(p) { prio = p; ed.querySelectorAll("[data-p]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.p === p)); }); }
  function valid() { saveBtn.disabled = !form.title.value.trim(); }
  ed.querySelector(".mseg").addEventListener("click", function (e) { var b = e.target.closest("button"); if (b) { buzz(5); setPrio(b.dataset.p); } });
  form.title.addEventListener("input", valid);
  function openEditor(k) {
    editing = k; ed.querySelector("[data-h]").textContent = k ? "Edit task" : "New task";
    form.title.value = k ? k.title : ""; form.desc.value = k ? k.desc || "" : ""; form.due.value = k ? k.due || "" : (viewKey === "today" ? todayIso() : "");
    form.cat.value = k ? k.cat : (catKey || "Study"); setPrio(k ? k.prio : "med"); delBtn.hidden = !k; valid();
    var prev = openSheet; if (prev) hideSheet(); showSheet(ed);
    setTimeout(function () { if (!k) form.title.focus({ preventScroll: true }); }, 420);
  }
  ed.querySelector("[data-cancel]").addEventListener("click", hideSheet);
  dragToDismiss(ed, [ed.querySelector(".msheet__grab"), ed.querySelector(".msheet__bar")]);
  form.addEventListener("submit", function (e) {
    e.preventDefault(); var title = form.title.value.trim(); if (!title) return;
    var data = { title: title, desc: form.desc.value.trim(), due: form.due.value, prio: prio, cat: form.cat.value };
    if (editing) Object.assign(editing, data);
    else tasks.push(Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), done: false, doneAt: 0, created: Date.now() }, data));
    save(); buzz(14); hideSheet();
    if (!editing && viewKey === "done") { viewKey = "all"; tview.querySelectorAll(".mseg button").forEach(function (x) { x.setAttribute("aria-pressed", String(x.dataset.v === "all")); }); }
    render();
  });
  delBtn.addEventListener("click", function () {
    if (!editing) return; tasks = tasks.filter(function (x) { return x !== editing; }); save(); buzz([10, 40, 10]); hideSheet(); render();
  });
})();
