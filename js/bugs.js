/* ------------------------------------------------------------------ */
/*  REPORTAR UN FALLO y PROPONER UNA NOVEDAD (Configuración)            */
/*  Cada uno cuenta qué ha pasado, con captura si quiere. El móvil, la  */
/*  versión y los últimos errores se añaden solos. El administrador ve  */
/*  los de todos y los marca como arreglados; el resto, solo los suyos. */
/*  La lista se pide al entrar en Configuración, no en cada apertura.   */
/* ------------------------------------------------------------------ */
import { state, app, DEMO } from "./state.js";
import { $, esc, toast, compressImage, ago } from "./util.js";
import { icon } from "./icons.js";
import { avatar, openSheet, closeSheet } from "./ui.js";

const PLACES = ["Inicio", "Subir entreno", "Stories", "Ranking", "Chat", "Juicios", "Apuestas", "Logros o estadísticas", "Notificaciones", "Entrar o instalar", "Otra cosa"];
const isAdmin = () => !!state.players.find((p) => p.name === state.me)?.admin;

/* ---------------- Últimos errores de este móvil ---------------- */
const errors = [];
export function noteError(err) {
  const msg = String(err?.message || err || "").slice(0, 160);
  if (!msg || errors.at(-1)?.msg === msg) return;
  errors.push({ at: new Date().toTimeString().slice(0, 5), msg });
  if (errors.length > 5) errors.shift();
}
addEventListener("error", (e) => e.message && noteError(`${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno})`));
addEventListener("unhandledrejection", (e) => noteError(e.reason));

async function deviceInfo() {
  const ua = navigator.userAgent, out = [];
  const hi = await navigator.userAgentData?.getHighEntropyValues?.(["model", "platformVersion", "fullVersionList"]).catch(() => null);
  if (hi?.platform) {
    const b = (hi.fullVersionList || []).find((x) => /Chrome|Edge|Opera|Samsung/.test(x.brand));
    out.push([hi.model, hi.platform, hi.platformVersion?.split(".")[0]].filter(Boolean).join(" "), b ? `${b.brand} ${b.version.split(".")[0]}` : "");
  } else {
    const ios = ua.match(/(iPhone|iPad).*? OS ([\d_]+)/);
    out.push(ios ? `${ios[1]} iOS ${ios[2].replace(/_/g, ".")}` : ua.slice(0, 140));
  }
  const cache = (await globalThis.caches?.keys().catch(() => []))?.filter((k) => k.startsWith("team-brocoli-")).at(-1);
  out.push(globalThis.BrocoliApp ? `app de Android ${BrocoliApp.version()}` : matchMedia("(display-mode: standalone)").matches || navigator.standalone ? "app instalada" : "en el navegador",
    `pantalla ${innerWidth}×${innerHeight}`, `versión ${cache ? cache.replace("team-brocoli-", "") : "sin guardar"}`,
    `avisos ${globalThis.BrocoliApp ? (BrocoliApp.notifGranted() ? "granted" : "denied") : globalThis.Notification?.permission || "no disponibles"}`);
  if (errors.length) out.push("errores: " + errors.map((e) => `${e.at} ${e.msg}`).join(" | "));
  return out.filter(Boolean).join(" · ").slice(0, 1500);
}

/* ---------------- Formulario ---------------- */
let shot = null;
export function openBug() {
  shot = null;
  openSheet(`<form id="bugForm"><h2 class="sheet-title">🐞 Reportar un fallo</h2>
    <p class="muted small">Cuéntalo como se lo contarías a un colega. Cuanto más detalle, antes se arregla.</p>
    <label class="field">¿Dónde pasa?<select id="bugPlace">${PLACES.map((p) => `<option>${esc(p)}</option>`).join("")}</select></label>
    <label class="field">¿Qué ha pasado?<textarea id="bugBody" rows="4" maxlength="1000" placeholder="Ej.: le doy a subir el entreno y se queda pensando, como yo en la última repetición"></textarea></label>
    <div class="bug-shot"><img id="bugImg" alt="Captura elegida" hidden><button type="button" class="btn ghost sm" data-bug-shot>${icon("image")} <span id="bugShotT">Añadir captura</span></button></div>
    <p class="muted xs">Se envía también tu modelo de móvil, la versión de la app y los últimos errores. Nada más: ni tu PIN ni tus chats.</p>
    <p class="error" id="bugError"></p>
    <div class="row-btns"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary" id="bugSend">Enviar</button></div></form>`);
}
export async function onBugShot(file) {
  try {
    shot = await compressImage(file, DEMO ? 700 : 1200);
    if (!$("#bugImg")) return;
    const url = URL.createObjectURL(shot);
    $("#bugImg").onload = () => URL.revokeObjectURL(url);
    $("#bugImg").src = url;
    $("#bugImg").hidden = false;
    $("#bugShotT").textContent = "Cambiar captura";
  } catch (err) { if ($("#bugError")) $("#bugError").textContent = "No se ha podido leer esa imagen. Prueba con otra."; }
}
export async function submitBug(e) {
  e.preventDefault();
  const btn = $("#bugSend"), body = $("#bugBody").value.trim();
  if (body.length < 5) return ($("#bugError").textContent = "Cuenta un poco más qué ha pasado.");
  btn.disabled = true;
  btn.textContent = "Enviando…";
  $("#bugError").textContent = "";
  try {
    await state.backend.reportBug(state.me, state.token, { place: $("#bugPlace").value, body, info: await deviceInfo(), blob: shot });
    shot = null;
    closeSheet();
    toast("🐞 ¡Cazado! Gracias por avisar", "good");
    await loadBugs(true);
  } catch (err) {
    if (err.auth) return app.fail(err);
    noteError(err);
    if (!$("#bugError")) return app.fail(err);
    $("#bugError").textContent = /Failed to fetch|NetworkError|Load failed/i.test(err.message) ? "Sin conexión. No se ha perdido lo que has escrito: prueba en un momento." : err.message;
    btn.disabled = false;
    btn.textContent = "Enviar";
  }
}

/* ---------------- Lista en Configuración ---------------- */
let loadedAt = 0, autoOpened = false;
export async function loadBugs(force = false) {
  if (!state.me || (!force && Date.now() - loadedAt < 30000)) return;
  loadedAt = Date.now();
  const who = state.me;
  try {
    const list = await state.backend.bugs(state.me, state.token);
    if (state.me !== who) return;
    state.bugs = list;
  } catch (err) { loadedAt = 0; return console.warn("fallos", err); }
  const card = $("#setBugs");
  if (card) card.outerHTML = bugsCard();
  if (state.view === "more") app.renderAll();
}
// El administrador ve en el engranaje cuántos quedan por revisar (fallos e ideas)
export const loadBugsAdmin = () => { if (isAdmin()) return loadBugs(true); };
export function clearBugs() { state.bugs = undefined; loadedAt = 0; autoOpened = false; }
const ofKind = (kind) => (state.bugs || []).filter((b) => (b.kind || "fallo") === kind);
const pending = (kind) => (isAdmin() ? ofKind(kind).filter((b) => !b.done_at).length : 0);
export const openBugs = () => pending("fallo") + pending("idea");

export function bugsCard() {
  if (state.bugs === null) return ""; // sin la migración v18
  const n = pending("fallo"), open = n > 0 && !autoOpened;
  if (n > 0) autoOpened = true;
  return `<div id="setBugs">${kindCard("fallo", n, open)}${kindCard("idea", pending("idea"), false)}</div>`;
}
function kindCard(kind, n, open) {
  const admin = isAdmin(), list = ofKind(kind), idea = kind === "idea", id = idea ? "setIdeas" : "setFallos";
  const ok = idea ? "Hecha" : "Arreglado";
  const row = (b) => {
    const place = idea ? (admin ? "" : "Tu idea") : b.place;
    return `<div class="bug ${b.done_at ? "done" : ""}">
      <div class="bug-h">${admin ? avatar(b.player, 26) : ""}<b>${admin ? esc(b.player) : esc(place)}</b><span class="muted xs">${admin && place ? esc(place) + " · " : ""}${esc(ago(b.created_at))}</span><span class="bug-st ${b.done_at ? "ok" : ""}">${b.done_at ? ok : "Pendiente"}</span></div>
      <p>${esc(b.body)}</p>
      ${b.url ? `<button type="button" class="bug-img" data-bug-img="${esc(b.url)}" aria-label="Ver captura"><img src="${esc(b.url)}" alt="Captura del fallo" loading="lazy"></button>` : ""}
      ${admin && b.info ? `<p class="muted xs bug-info">${esc(b.info)}</p>` : ""}
      ${admin ? `<div class="bug-btns"><button class="btn ${b.done_at ? "ghost" : "primary"} sm" data-bug-done="${esc(b.id)}" data-on="${b.done_at ? "" : "1"}">${b.done_at ? "Volver a abrir" : ok}</button><button class="btn ghost sm" data-bug-copy="${esc(b.id)}">Copiar</button><button class="link danger" data-bug-del="${esc(b.id)}">Borrar</button></div>` : ""}</div>`;
  };
  const title = idea ? "Proponer una novedad" : "Reportar un fallo";
  const intro = idea ? `¿Qué le falta a la app? Suéltalo y ${admin ? "quedará apuntado aquí" : "le llegará al responsable. Prometer, no promete nada"}.`
    : `¿Algo no va o se ve raro? Cuéntalo y ${admin ? "quedará apuntado aquí" : "le llegará al responsable de este desastre"}.`;
  return `<details class="card fold" id="${id}" ${$("#" + id)?.open || open ? "open" : ""}><summary><h2>${icon(idea ? "bulb" : "bug", "green")} ${title}${n ? ` <span class="bug-n ${idea ? "idea" : ""}">${n}</span>` : ""}</h2>${icon("chevron")}</summary>
    <p class="muted small">${intro}</p>
    <button class="btn primary wide" ${idea ? "data-idea-new" : "data-bug-new"}>${icon(idea ? "bulb" : "bug")} ${title}</button>
    ${list.length ? `<h3 class="sec-h">${admin ? (idea ? "Las de todos" : "Los de todos") : idea ? "Las tuyas" : "Los tuyos"}</h3>${list.map(row).join("")}` : admin && state.bugs ? `<p class="muted small center bug-none">${idea ? "Ninguna idea. Ni una neurona libre." : "Ningún fallo. Sospechoso."}</p>` : ""}</details>`;
}

/* ---------------- Proponer una novedad ---------------- */
function openIdea() {
  shot = null;
  openSheet(`<form id="ideaForm"><h2 class="sheet-title">💡 Proponer una novedad</h2>
    <p class="muted small">Un premio, un reto, un botón, una maldad… Cuanto más concreta, más fácil que salga.</p>
    <label class="field">¿Qué añadirías?<textarea id="ideaBody" rows="4" maxlength="1000" placeholder="Ej.: que suene una sirena cuando alguien lleve una semana sin ir"></textarea></label>
    <p class="error" id="ideaError"></p>
    <div class="row-btns"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary" id="ideaSend">Enviar</button></div></form>`);
}
export async function submitIdea(e) {
  e.preventDefault();
  const btn = $("#ideaSend"), body = $("#ideaBody").value.trim();
  if (body.length < 5) return ($("#ideaError").textContent = "Cuenta un poco más tu idea.");
  btn.disabled = true;
  $("#ideaError").textContent = "";
  try {
    await state.backend.reportBug(state.me, state.token, { kind: "idea", place: "", body, info: "", blob: null });
    closeSheet();
    toast("💡 ¡Apuntada! Gracias por la idea", "good");
    await loadBugs(true);
  } catch (err) {
    if (err.auth) return app.fail(err);
    noteError(err);
    if (!$("#ideaError")) return app.fail(err);
    $("#ideaError").textContent = /Failed to fetch|NetworkError|Load failed/i.test(err.message) ? "Sin conexión. No se ha perdido lo que has escrito: prueba en un momento." : err.message;
    btn.disabled = false;
  }
}

export async function onBugClick(q) {
  let b;
  if (q("[data-bug-new]")) return openBug();
  if (q("[data-idea-new]")) return openIdea();
  if ((b = q("[data-bug-copy]"))) {
    const x = (state.bugs || []).find((r) => r.id === b.dataset.bugCopy);
    const when = new Date(x.created_at).toLocaleString("es-ES");
    const text = x.kind === "idea" ? `Idea para Team Brócoli (${x.player}, ${when})\n${x.body}` : `Fallo en Team Brócoli (${x.player}, ${when})\nDónde: ${x.place}\nQué pasa: ${x.body}\nDatos: ${x.info}`;
    try { await navigator.clipboard.writeText(text); toast("Copiado: pégaselo a Claude"); } catch { toast("No se ha podido copiar", "bad"); }
    return;
  }
  const done = q("[data-bug-done]"), del = q("[data-bug-del]");
  if (del && del.dataset.armed !== "1") { del.dataset.armed = "1"; del.textContent = "¿Seguro?"; return; }
  b = done || del;
  b.disabled = true;
  try {
    if (done) await state.backend.setBugDone(state.me, state.token, done.dataset.bugDone, !!done.dataset.on);
    else await state.backend.deleteBug(state.me, state.token, del.dataset.bugDel);
    await loadBugs(true);
  } catch (err) { b.disabled = false; app.fail(err); }
}
