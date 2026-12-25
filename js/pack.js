/* ------------------------------------------------------------------ */
/*  SOBRE: la apertura de un cromo                                      */
/*  1) toque: el sobre se gira y se rasga de arriba abajo               */
/*  2) sale la carta boca abajo · 3) otro toque: se le da la vuelta     */
/* ------------------------------------------------------------------ */
let el = null, timers = [], phase = 0, opts = {};
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
const at = (ms, f) => timers.push(setTimeout(f, ms));
const $p = (s) => el.querySelector(s);

// El logo pesa: se deja listo antes de enseñar el sobre, para que no aparezca a trozos
let logo = null;
export const preparePack = () => { if (!logo) { logo = new Image(); logo.src = "logo.webp"; } return logo.decode().catch(() => {}); };
export const cardBack = (glow = "#8bd346") => `<div class="cr-back" style="--glow:${glow}"><img src="logo.webp" alt=""></div>`;
export const packOpen = () => !!el;
export function closePack() {
  if (!el) return;
  clearTimers();
  const f = phase === 5 ? opts.onClose : null; // solo si se ha llegado a ver la carta
  el.remove(); el = null; phase = 0;
  document.body.classList.remove("noscroll");
  f?.();
}
function setPhase(n) {
  phase = n; el.className = `pack p${n}`;
  const hint = ["Toca el sobre para abrirlo", "", "", "", "Toca la carta para darle la vuelta", opts.label][n];
  $p(".pk-hint").textContent = hint;
  $p(".pk-hit").setAttribute("aria-label", n === 0 ? "Abrir el sobre" : n === 4 ? "Dar la vuelta a la carta" : "Saltar la animación");
  $p(".pk-hit").hidden = n === 5; $p(".pk-end").hidden = n !== 5;
  if (n === 5) $p(".pk-end button").focus({ preventScroll: true });
}
function tap() {
  if (phase === 0) { setPhase(1); at(750, () => setPhase(2)); at(2050, () => setPhase(3)); at(2850, () => setPhase(4)); }
  else if (phase < 4) { clearTimers(); setPhase(4); } // con prisa: directo a la carta
  else if (phase === 4) { setPhase(5); opts.onReveal?.(); }
}
// front: HTML de la carta · label: qué cromo es · glow: color del resplandor · sad: sin confeti
export function openPack(o) {
  closePack();
  opts = o;
  el = document.createElement("div");
  el.style.setProperty("--glow", o.glow);
  const cols = [o.glow, "#8bd346", "#ffffff", "#f5c542"];
  el.innerHTML = `${o.sad ? "" : Array.from({ length: 34 }, (_, i) => `<i class="pk-bit" style="background:${cols[i % 4]};--x:${Math.round(Math.cos(i * 2.4) * (60 + i * 5))}px;--y:${Math.round(Math.sin(i * 2.4) * 130 - 90)}px;--r:${400 + i * 40}deg"></i>`).join("")}
    <div class="pk-stage"><div class="pk-card"><div class="pk-bk">${cardBack(o.glow)}</div><div class="pk-ft">${o.front}</div></div>
      <div class="pk-env"><div class="pk-l"></div><div class="pk-r"></div><b class="pk-spark"></b><div class="pk-f"><img src="logo.webp" alt=""><span>1 cromo</span></div></div></div>
    <div class="pk-flash"></div>
    <button class="pk-hit"></button>
    <div class="pk-foot"><span class="pk-hint" aria-live="polite"></span><div class="pk-end" hidden>${o.again ? '<button class="btn ghost" data-pk-again>Repetir</button>' : ""}<button class="btn primary" data-pk-x>${o.done || "Cerrar"}</button></div></div>`;
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Abrir un cromo");
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target.closest("[data-pk-x]")) closePack();
    else if (e.target.closest("[data-pk-again]")) openPack(o);
    else if (e.target.closest(".pk-hit")) tap();
  });
  const mine = el;
  mine.style.visibility = "hidden";
  Promise.race([Promise.all([preparePack(), ...[...el.querySelectorAll("img")].map((i) => i.decode().catch(() => {}))]), new Promise((r) => setTimeout(r, 1500))]).then(() => { mine.style.visibility = ""; if (el === mine) $p(".pk-hit").focus({ preventScroll: true }); });
  el.querySelectorAll("img").forEach((i) => (i.loading = "eager"));
  document.body.append(el);
  document.body.classList.add("noscroll");
  setPhase(0);
}
