/* Contact: show + copy the email only once a real address is set in js/config.js */
(function () {
  "use strict";
  var email = (window.SITE && window.SITE.email || "").trim();
  var valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!valid) return; // keep the honest "to be configured" placeholder

  var block = document.getElementById("email-block");
  var text = document.getElementById("email-text");
  var note = document.getElementById("email-note");
  var btn = document.getElementById("copy-email");
  var status = document.getElementById("copy-status");
  if (!block || !text || !btn) return;

  block.classList.add("is-set");
  var link = document.createElement("a");
  link.href = "mailto:" + email;
  link.textContent = email;
  text.textContent = "";
  text.appendChild(link);
  if (note) note.textContent = "Click to write an email, or copy the address.";
  btn.hidden = false;

  function done(msg) {
    var original = btn.firstChild.textContent;
    btn.firstChild.textContent = msg + " ";
    if (status) status.textContent = msg;
    setTimeout(function () { btn.firstChild.textContent = original; if (status) status.textContent = ""; }, 1800);
  }

  btn.addEventListener("click", function () {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(email).then(function () { done("Copied"); }, function () { done("Press Ctrl+C"); });
    } else {
      var ta = document.createElement("textarea");
      ta.value = email; ta.setAttribute("readonly", "");
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done("Copied"); } catch (e) { done("Press Ctrl+C"); }
      document.body.removeChild(ta);
    }
  });
})();
