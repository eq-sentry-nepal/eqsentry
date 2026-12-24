/* Store only non-contact preferences on installations without a delivery service. */
(function () {
  "use strict";
  var form = document.getElementById("alertForm");
  if (!form) return;
  var fields = form.elements;
  var submit = form.querySelector("button[type=submit]");
  var key = "eqsentry_alert_preferences";
  var errBox = document.getElementById("formError");
  var okBox = document.getElementById("formSuccess");
  function message(el, id) {
    el.setAttribute("data-i18n", id);
    el.textContent = window.EQ.t(id);
  }
  function error(id) {
    message(document.getElementById("formErrorMsg"), id);
    errBox.style.display = "flex";
    okBox.classList.remove("show");
  }
  function finish(id) {
    message(okBox, id);
    okBox.classList.add("show");
    okBox.scrollIntoView({ block: "center" });
  }
  if (!window.EQ_API) {
    ["name", "mobile", "email", "consent"].forEach(function (name) {
      var field = fields.namedItem(name);
      field.disabled = true;
      field.closest(".form-grid, .field").classList.add("hidden");
    });
    fields.mobile.closest(".form-grid").classList.add("hidden");
    message(document.querySelector('[data-i18n="al.form.t"]'), "al.device");
    message(submit, "al.save");
    var note = document.createElement("p");
    message(note, "al.offline");
    form.prepend(note);
    try {
      var saved = JSON.parse(localStorage.getItem(key));
      if (saved) {
        fields.district.value = saved.district || "";
        fields.lang.value = saved.lang;
        fields.threshold.value = saved.threshold;
      }
    } catch (_) {}
  }
  form.addEventListener("input", function () {
    okBox.classList.remove("show");
    errBox.style.display = "none";
  });
  form.addEventListener("submit", async function (e) {
    e.preventDefault();
    errBox.style.display = "none";
    var entry = {
      district: fields.district.value.trim(), lang: fields.lang.value,
      threshold: fields.threshold.value, at: new Date().toISOString()
    };
    if (!entry.district) return error("al.err.district");
    if (!window.EQ_API) {
      try { localStorage.setItem(key, JSON.stringify(entry)); }
      catch (_) { return error("al.storage"); }
      return finish("al.localonly");
    }
    entry.name = fields.namedItem("name").value.trim();
    entry.mobile = fields.mobile.value.trim();
    entry.email = fields.email.value.trim();
    entry.consent = fields.consent.checked;
    if (!entry.name) return error("al.err.name");
    if ((!entry.mobile && !entry.email) || !fields.email.validity.valid) return error("al.err.contact");
    if (!entry.consent) return error("al.err.consent");
    submit.disabled = true;
    try {
      var r = await fetch(String(window.EQ_API).replace(/\/+$/, "") + "/api/subscribe", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry)
      });
      if (!r.ok) throw new Error("Registration failed");
      await r.json();
      finish("al.pending");
      form.reset();
    } catch (_) { error("al.failed"); }
    finally { submit.disabled = false; }
  });
})();

/* ---------- live subscriber counter (shows once the backend is deployed) ---------- */
(function subCount() {
  var el = document.getElementById("subCount"); if (!el) return;
  var a = (window.EQ_API || (window.EQ_CONFIG && window.EQ_CONFIG.api) || "").replace(/\/$/, "");
  if (!a) return;
  fetch(a + "/api/stats").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (!j || !j.subscribers || j.subscribers < 3) return;   // no lonely numbers
    function paint() {
      var dg = (window.EQ && window.EQ.dg) ? window.EQ.dg : String;
      var t = (window.EQ && window.EQ.t) ? window.EQ.t : function (k) { return k; };
      el.textContent = t("al.subs").replace("{n}", dg(j.subscribers));
      el.hidden = false;
    }
    paint();
    document.addEventListener("eq:langchange", paint);
  }).catch(function () {});
})();
