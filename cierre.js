/* ------------------------------------------------------------------ */
/*  CIERRE HASTA EL ESTRENO: cuenta atrás que tapa la bienvenida y la    */
/*  app hasta la fecha ABRE. Después no hace nada (se puede borrar).     */
/*  Es una cortina para no destripar la sorpresa, no una protección.     */
/*  Entrar antes: tocar 5 veces el logo y escribir la clave. Los móviles  */
/*  con la sesión ya iniciada (solo los de Alex) entran directamente.     */
/* ------------------------------------------------------------------ */
(function () {
  var ABRE = Date.parse("2026-12-30T21:00:00+01:00"); // hora de Madrid
  var TEXTO = "Se abre el miércoles 30 de diciembre a las 21:00";
  var CLAVE = "8be24d2829ca00f80f179ff7ed874a1ea6b2ff3e8a1389cda7bffff347af17ad"; // SHA-256 de la clave
  var DEMO = !/(^|\.)(teambrocoli\.es|alexrumi\.github\.io)$/.test(location.hostname);
  var PASE = "brocoli-pase";
  var get = function (s, k) { try { return window[s].getItem(k); } catch (e) { return null; } };
  var set = function (s, k) { try { window[s].setItem(k, "1"); } catch (e) {} };

  var closed = Date.now() < ABRE && !(DEMO ? get("sessionStorage", PASE) : get("localStorage", PASE) || get("localStorage", "brocoli-session"));
  if (!DEMO && !closed && Date.now() < ABRE) set("localStorage", PASE); // que siga entrando tras el reinicio
  var waiting = [];
  // La bienvenida y la app arrancan con esto: ya, si está abierto, o cuando se abra
  window.brocoliAlAbrir = function (fn) { if (closed) waiting.push(fn); else fn(); };
  if (!closed) return;

  var css = document.createElement("style");
  css.textContent =
    "html.cerrado body>*:not(#cierre){visibility:hidden!important}html.cerrado,html.cerrado body{overflow:hidden}" +
    "#cierre{position:fixed;inset:0;z-index:999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:clamp(10px,2.4vh,22px);padding:24px;text-align:center;overflow:hidden;color:#f2f5ef;" +
    "background:radial-gradient(90% 50% at 50% 28%,rgba(139,211,70,.26),transparent 70%),#0c0d0c;transition:opacity .6s}" +
    "#cierre .lg{width:auto;height:min(38vh,340px);filter:drop-shadow(0 10px 30px rgba(139,211,70,.35));user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:manipulation}" +
    "#cierre h1{font-size:clamp(2.1rem,11vw,3.6rem);text-transform:uppercase;color:#8bd346;text-wrap:balance}" +
    "#cierre p{margin:0;color:#c9d1c5;font-size:1.05rem;text-wrap:balance}" +
    "#cierre .t{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;width:100%;max-width:400px}" +
    "#cierre .t div{padding:12px 0 10px;border-radius:16px;background:rgba(139,211,70,.1);border:1px solid rgba(139,211,70,.35)}" +
    "#cierre .t b{display:block;font:800 clamp(2.3rem,12vw,3.3rem)/1 'Barlow Condensed',sans-serif;font-variant-numeric:tabular-nums}" +
    "#cierre .t span{font-size:.8rem;color:#98a196}" +
    "#cierre.ya .t,#cierre.ya p,#cierre.ya form,#cierre.ya .dm{display:none}" +
    "#cierre form{display:flex;gap:8px;width:100%;max-width:400px}#cierre form[hidden]{display:none}" +
    "#cierre input{flex:1;min-width:0;min-height:48px;padding:0 14px;border-radius:12px;border:1px solid #2a302a;background:#151815;color:inherit;font:inherit;font-size:16px}" +
    "#cierre .dm{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}" +
    "@media(orientation:landscape) and (max-height:520px){#cierre .lg{height:26vh}#cierre h1{font-size:1.9rem}#cierre .t b{font-size:1.9rem}#cierre .t div{padding:6px 0}}";
  document.head.appendChild(css);
  document.documentElement.classList.add("cerrado");

  var box, timer, end = ABRE;
  function open() {
    if (!closed) return;
    closed = false;
    clearInterval(timer);
    document.documentElement.classList.remove("cerrado");
    [].forEach.call(document.body.children, function (e) { e.inert = false; });
    waiting.splice(0).forEach(function (fn) { fn(); });
    box.style.opacity = "0";
    box.style.pointerEvents = "none";
    setTimeout(function () { box.remove(); }, 650);
  }
  function tick() {
    var s = Math.ceil((end - Date.now()) / 1000);
    if (s <= 0) {
      clearInterval(timer);
      if (DEMO) set("sessionStorage", PASE);
      box.classList.add("ya");
      box.querySelector("h1").textContent = "¡A la mesa!";
      setTimeout(open, 1800);
      return;
    }
    var v = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60];
    [].forEach.call(box.querySelectorAll(".t b"), function (b, i) { b.textContent = i ? String(v[i]).padStart(2, "0") : v[i]; });
  }
  function build() {
    box = document.createElement("div");
    box.id = "cierre";
    box.innerHTML = '<img class="lg" src="logo.webp" alt="Team Brócoli" draggable="false"><h1>Algo se está cociendo</h1><p>' + TEXTO + "</p>" +
      '<div class="t" role="timer">' + ["días", "horas", "min", "seg"].map(function (x) { return "<div><b>--</b><span>" + x + "</span></div>"; }).join("") + "</div>" +
      '<form hidden><input type="text" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Clave" aria-label="Clave"><button class="btn primary">Entrar</button></form>' +
      (DEMO ? '<div class="dm"><button type="button" class="btn ghost sm" data-d="10">Ver los últimos 10 segundos</button><button type="button" class="btn ghost sm" data-d="0">Entrar ya (solo demo)</button></div>' : "");
    [].forEach.call(document.body.children, function (e) { e.inert = true; });
    document.body.appendChild(box);
    // La app de Android quita su logo cuando la cuenta atrás ya está dibujada
    if (window.BrocoliApp && window.BrocoliApp.ready) requestAnimationFrame(function () { requestAnimationFrame(function () { window.BrocoliApp.ready(); }); });
    var taps = 0, last = 0, form = box.querySelector("form"), inp = form.querySelector("input");
    box.querySelector(".lg").addEventListener("click", function () {
      var n = Date.now();
      taps = n - last < 900 ? taps + 1 : 1;
      last = n;
      if (taps >= 5) { form.hidden = false; inp.focus(); }
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      crypto.subtle.digest("SHA-256", new TextEncoder().encode(inp.value.toLowerCase().replace(/\s/g, ""))).then(function (h) {
        var hex = [].map.call(new Uint8Array(h), function (x) { return x.toString(16).padStart(2, "0"); }).join("");
        if (hex === CLAVE) { set(DEMO ? "sessionStorage" : "localStorage", PASE); open(); }
        else { inp.value = ""; inp.placeholder = "Esa no es"; }
      });
    });
    box.addEventListener("click", function (e) {
      var d = e.target.getAttribute && e.target.getAttribute("data-d");
      if (d === "0") { set("sessionStorage", PASE); open(); }
      if (d === "10") { end = Date.now() + 10000; tick(); }
    });
    tick();
    timer = setInterval(tick, 250);
    document.addEventListener("visibilitychange", function () { if (closed && !document.hidden && end > Date.now()) tick(); });
  }
  if (document.body) build(); else document.addEventListener("DOMContentLoaded", build);
})();
