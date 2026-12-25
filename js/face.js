/* ------------------------------------------------------------------ */
/*  TU FOTO: encuadrar la cara a mano (mover y ampliar) y guardarla     */
/*  Se usa al entrar por primera vez, antes del sobre, y en «Cambiar    */
/*  avatar». El resultado es un cuadrado de 400 px.                     */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, app, DEMO } from "./state.js";
import { errText, todayStr } from "./util.js";
import { icon } from "./icons.js";
import { avatar } from "./ui.js";
import { photoButtons, askFrom } from "./photo.js";

const OUT = 400, MAX = 4;
let el = null, done = null, first = false, img = null, url = null, box = 0, v = null, pts = new Map(), busy = false;
const $f = (s) => el.querySelector(s);

export const faceOpen = () => !!el;
function finish(saved) {
  if (!el) return;
  el.remove(); el = null; busy = false; pts.clear();
  if (url) URL.revokeObjectURL(url);
  url = img = null;
  document.body.classList.remove("noscroll");
  const f = done; done = null;
  f?.(saved);
}
// Botón atrás: de encuadrar se vuelve a elegir; desde ahí, se sale
export function closeFace() { if (!el || busy) return; first && img ? choose() : finish(false); }

function mount() {
  el = document.createElement("div");
  el.className = "face";
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Tu foto");
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    const q = (s) => e.target.closest(s); let b;
    if ((b = q("[data-pk]"))) askFrom(b, (files) => frame(files[0]), true);
    else if (q("[data-face-skip]")) finish(false);
    else if (q("[data-face-other]") && !busy) first ? choose() : finish(false);
    else if (q("[data-face-save]")) save();
  });
  document.body.append(el);
  document.body.classList.add("noscroll");
}
function choose() {
  if (url) URL.revokeObjectURL(url);
  url = img = null;
  el.innerHTML = `<div class="fc-in"><div class="fc-prev">${avatar(state.me, 168)}</div>
    <h2>Pon tu foto</h2><p>PIN guardado, ya estás dentro. Falta tu cara: sale ${todayStr() < CONFIG.SEASON_START || DEMO ? "en tu carta de estreno, que verás ahora, y " : ""}en toda la app.</p>
    ${photoButtons()}<p class="error" id="faceError"></p>
    <button type="button" class="btn ghost wide" data-face-skip>Ahora no</button></div>`;
}
function say(t) { const e = el && $f("#faceError"); if (e) e.textContent = t; }

async function frame(file) {
  const u = URL.createObjectURL(file), im = new Image();
  im.src = u;
  try { await im.decode(); if (!im.naturalWidth) throw 0; }
  catch { URL.revokeObjectURL(u); if (first) return say("No se ha podido abrir esa foto. Prueba con otra."); finish(false); return app.fail(new Error("no se ha podido abrir esa foto. Prueba con otra")); }
  if (!el) return URL.revokeObjectURL(u); // se ha cerrado mientras cargaba
  if (url) URL.revokeObjectURL(url);
  url = u; img = im; im.draggable = false; im.alt = "";
  el.innerHTML = `<div class="fc-in"><h2>Encuadra tu cara</h2><p>Mueve la foto con el dedo y amplíala con dos o con la barra.</p>
    <div class="fc-box"></div>
    <input type="range" id="faceZoom" min="0" max="100" value="0" aria-label="Ampliar la foto">
    <p class="error" id="faceError"></p>
    <button type="button" class="btn primary wide" data-face-save>${icon("check")} Guardar foto</button>
    <button type="button" class="btn ghost wide" data-face-other>${first ? "Elegir otra" : "Cancelar"}</button></div>`;
  const b = $f(".fc-box");
  b.append(im);
  box = b.clientWidth;
  v = { min: box / Math.min(im.naturalWidth, im.naturalHeight), z: 1, x: 0, y: 0 };
  // En las fotos de cuerpo la cara suele estar arriba
  if (im.naturalHeight > im.naturalWidth) v.y = (im.naturalHeight * v.min - box) * 0.2;
  draw();
  $f("#faceZoom").addEventListener("input", (e) => zoom(MAX ** (e.target.value / 100), box / 2, box / 2));
  b.addEventListener("pointerdown", (e) => { b.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); });
  const up = (e) => pts.delete(e.pointerId);
  b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up);
  b.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId) || busy) return;
    const mid = () => { const p = [...pts.values()].slice(0, 2), n = p.length, r = b.getBoundingClientRect(); return { x: p.reduce((a, q) => a + q[0], 0) / n - r.left, y: p.reduce((a, q) => a + q[1], 0) / n - r.top, d: n > 1 ? Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) : 0 }; };
    const a = mid(); pts.set(e.pointerId, [e.clientX, e.clientY]); const c = mid();
    v.x += c.x - a.x; v.y += c.y - a.y;
    if (a.d && c.d) zoom((v.z * c.d) / a.d, c.x, c.y); else draw();
  });
  b.addEventListener("wheel", (e) => { e.preventDefault(); const r = b.getBoundingClientRect(); zoom(v.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
}
// Ampliar sin que se mueva el punto que hay bajo los dedos
function zoom(z, cx, cy) {
  z = Math.max(1, Math.min(MAX, z));
  const k = z / v.z;
  v.x = cx - (cx - v.x) * k; v.y = cy - (cy - v.y) * k; v.z = z;
  draw();
}
function draw() {
  const s = v.min * v.z, w = img.naturalWidth * s, h = img.naturalHeight * s;
  v.x = Math.min(0, Math.max(box - w, v.x)); v.y = Math.min(0, Math.max(box - h, v.y)); // nunca quedan huecos
  img.style.cssText = `width:${w}px;height:${h}px;transform:translate(${v.x}px,${v.y}px)`;
  $f("#faceZoom").value = Math.round((100 * Math.log(v.z)) / Math.log(MAX));
}
async function save() {
  if (busy) return;
  busy = true;
  const btn = $f("[data-face-save]"), html = btn.innerHTML;
  btn.disabled = true; btn.textContent = "Guardando…"; say("");
  try {
    const s = v.min * v.z, c = document.createElement("canvas"), side = box / s;
    c.width = c.height = OUT;
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high";
    g.drawImage(img, -v.x / s, -v.y / s, side, side, 0, 0, OUT, OUT);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    if (!blob) throw new Error("No se ha podido preparar la foto. Prueba con otra");
    await state.backend.setAvatar(state.me, state.token, blob);
    state.players = await state.backend.players();
    app.renderAll();
    finish(true);
  } catch (err) {
    busy = false;
    if (err?.auth) { finish(false); return app.fail(err); }
    btn.disabled = false; btn.innerHTML = html;
    say(errText(err));
  }
}
// Con archivo: va directo a encuadrar. Sin él: la pantalla de la primera vez. Resuelve a true si se guarda
export function askFace(file = null) {
  if (el) return Promise.resolve(false);
  first = !file;
  mount();
  first ? choose() : frame(file);
  return new Promise((r) => (done = r));
}
