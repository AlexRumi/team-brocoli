/* ------------------------------------------------------------------ */
/*  STORIES: fotos que duran 24 h. Salen solas las de fichar y cada uno */
/*  puede subir las que quiera.                                         */
/* ------------------------------------------------------------------ */
import { state, app, DEMO } from "./state.js";
import { $, esc, plural, ago, shortDay, compressImage, toast } from "./util.js";
import { withMates } from "./stats.js";
import { icon } from "./icons.js";
import { canReport, openReport, trialOf } from "./trials.js";
import { avatar, openSheet, closeSheet } from "./ui.js";

const DAY_MS = 86400000;
const SEEN = "brocoli-stories-seen"; // {id: cuándo caduca}
let seen = {};
try { seen = JSON.parse(localStorage.getItem(SEEN) || "{}"); } catch {}

function markSeen(s) {
  if (seen[s.key]) return;
  const now = Date.now();
  for (const k of Object.keys(seen)) if (seen[k] < now) delete seen[k];
  seen[s.key] = Date.parse(s.created_at) + DAY_MS;
  try { localStorage.setItem(SEEN, JSON.stringify(seen)); } catch {}
}

// [{player, list, fresh}]: primero yo, luego quien tenga algo sin ver
function groups() {
  const from = Date.now() - DAY_MS;
  const all = [
    ...state.allCheckins.filter((c) => c.url).map((c) => ({ key: "c" + c.id, id: c.id, checkin: c, player: c.player, url: c.url, created_at: c.created_at })),
    ...(state.stories || []).map((s) => ({ key: "s" + s.id, id: s.id, player: s.player, url: s.url, created_at: s.created_at })),
  ].filter((s) => Date.parse(s.created_at) > from).sort((a, b) => a.created_at.localeCompare(b.created_at));
  return state.players.map((p) => {
    const list = all.filter((s) => s.player === p.name);
    return { player: p.name, list, fresh: list.some((s) => !seen[s.key]) };
  }).filter((g) => g.list.length)
    .sort((a, b) => (b.player === state.me) - (a.player === state.me) || b.fresh - a.fresh || b.list.at(-1).created_at.localeCompare(a.list.at(-1).created_at));
}

export function storiesBar() {
  const gs = groups();
  const mine = gs.find((g) => g.player === state.me);
  const ring = (g) => (g.fresh ? "fresh" : "seen");
  return `<div class="stories-bar" aria-label="Stories">
    <div class="st-item"><button class="st-ring ${mine ? ring(mine) : "none"}" ${mine ? `data-story="${esc(state.me)}"` : "data-story-add"} aria-label="${mine ? "Ver tu story" : "Subir una story"}">${avatar(state.me, 58)}</button>
      <button class="st-plus" data-story-add aria-label="Añadir fotos a tu story">${icon("plus")}</button><span>Tu story</span></div>
    ${gs.filter((g) => g !== mine).map((g) => `<div class="st-item"><button class="st-ring ${ring(g)}" data-story="${esc(g.player)}" aria-label="Ver la story de ${esc(g.player)}">${avatar(g.player, 58)}</button><span>${esc(g.player)}</span></div>`).join("")}
  </div>`;
}

/* ---------------- Subir ---------------- */
let files = [];

export function pickStories() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*"; inp.multiple = true;
  inp.onchange = () => {
    files = [...inp.files];
    if (!files.length) return;
    openSheet(`<h2 class="sheet-title">Tu story</h2>
      <p class="muted small">${plural(files.length, "foto", "fotos")}. El grupo las verá durante 24 horas y luego se borran.</p>
      <div class="st-prev">${files.map((f) => `<img src="${URL.createObjectURL(f)}" alt="">`).join("")}</div>
      <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button type="button" class="btn primary" data-story-send>Publicar</button></div>
      <p class="error" id="storyError"></p>`, "tall");
  };
  inp.click();
}

export async function sendStories(btn) {
  if (!files.length) return;
  const total = files.length;
  btn.disabled = true;
  try {
    while (files.length) {
      btn.textContent = total > 1 ? `Subiendo ${total - files.length + 1} de ${total}…` : "Subiendo…";
      await state.backend.addStory(state.me, state.token, await compressImage(files[0], DEMO ? 800 : 1400));
      files.shift(); // si falla una, al reintentar no se repiten las ya subidas
    }
    closeSheet();
    toast("Story publicada", "good");
  } catch (err) {
    if (err.auth) return app.fail(err);
    btn.disabled = false;
    btn.textContent = "Reintentar";
    const el = $("#storyError");
    if (el) el.textContent = err.message;
  }
  await app.refresh().catch(() => {});
}

/* ---------------- Reacciones ---------------- */
const REACTS = ["💪", "🔥", "😂", "😮", "👏", "🥦"];
// {emoji: [quién]}; el 💪 de un fichaje es también el ánimo de siempre
function reactsOf(s) {
  const out = {};
  const add = (e, p) => { (out[e] ||= new Set()).add(p); };
  if (s.checkin) for (const k of state.kudos) if (k.checkin_id === s.id) add("💪", k.player);
  for (const r of state.storyReacts) if (r.story === s.key) add(r.emoji, r.player);
  return out;
}

// Como en Instagram: el emoji sube por toda la pantalla
function flood(emoji) {
  const box = document.createElement("div");
  box.className = "sv-flood";
  box.innerHTML = Array.from({ length: 34 }, () => `<i style="left:${(Math.random() * 100).toFixed(1)}%;font-size:${(1.6 + Math.random() * 2.6).toFixed(1)}rem;animation-delay:${(Math.random() * 0.7).toFixed(2)}s;--x:${Math.round(Math.random() * 90 - 45)}px;--r:${Math.round(Math.random() * 50 - 25)}deg">${emoji}</i>`).join("");
  el.append(box);
  setTimeout(() => box.remove(), 2800);
}

async function react(emoji) {
  const s = v.gs[v.g].list[v.i];
  if (reactsOf(s)[emoji]?.has(state.me)) return;
  flood(emoji);
  el.classList.add("busy");
  try {
    await state.backend.reactStory(state.me, state.token, s.key, emoji);
    state.storyReacts = [...state.storyReacts, { story: s.key, owner: s.player, player: state.me, emoji, created_at: new Date().toISOString() }];
    if (v) foot();
    app.refresh().catch(() => {});
  } catch (err) { app.fail(err); }
  setTimeout(() => el.classList.remove("busy"), 1500); // que se vea la animación antes de pasar
}

/* ---------------- Visor ---------------- */
let v = null; // {gs, g, i}
let el = null;

function build() {
  el = document.createElement("div");
  el.className = "sv";
  el.hidden = true;
  el.innerHTML = `<img class="sv-img" alt=""><div class="sv-top"><div class="sv-bars"></div><div class="sv-head"><div class="sv-who"></div><button class="icon-btn" data-x aria-label="Cerrar">${icon("x")}</button></div></div><div class="sv-foot"></div>`;
  document.body.append(el);
  const img = $(".sv-img", el);
  img.onload = () => el.classList.remove("wait");
  img.onerror = () => v && step(1); // la acaban de borrar
  el.addEventListener("animationend", (e) => { if (e.target.closest(".sv-bars")) step(1); });
  let t0 = 0, x0 = 0;
  el.addEventListener("pointerdown", (e) => { t0 = Date.now(); x0 = e.clientX; if (!e.target.closest("button")) el.classList.add("hold"); });
  for (const ev of ["pointerup", "pointercancel"]) el.addEventListener(ev, () => el.classList.remove("hold"));
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.target.closest("[data-x]")) return closeStories();
    const re = e.target.closest("[data-re]");
    if (re) return react(re.dataset.re);
    if (e.target.closest("[data-rep], [data-trial]")) {
      const { id } = v.gs[v.g].list[v.i], t = trialOf(id);
      closeStories();
      return t ? app.gotoJuicio(t.id) : openReport(id);
    }
    if (e.target.closest("[data-del]")) return del(e.target.closest("[data-del]"));
    const dx = e.clientX - x0;
    if (Math.abs(dx) > 50) return jump(dx < 0 ? 1 : -1); // deslizar: otra persona
    if (Date.now() - t0 > 350) return;                   // mantener pulsado: solo pausa
    step(e.clientX < window.innerWidth * 0.33 ? -1 : 1);
  });
}

export function openStories(player) {
  const gs = groups();
  const g = gs.findIndex((x) => x.player === player);
  if (g < 0) return;
  if (!el) build();
  v = { gs, g, i: firstUnseen(gs[g]) };
  el.hidden = false;
  document.body.classList.add("noscroll");
  show();
}

export const storiesOpen = () => !!v;
export function closeStories() {
  if (!v) return;
  v = null;
  el.hidden = true;
  document.body.classList.remove("noscroll");
  app.renderAll();
}

const firstUnseen = (g) => Math.max(0, g.list.findIndex((s) => !seen[s.key]));

export function step(d) {
  const i = v.i + d;
  if (i >= 0 && i < v.gs[v.g].list.length) { v.i = i; return show(); }
  jump(d);
}

function jump(d) {
  const g = v.g + d;
  if (g >= v.gs.length) return closeStories();
  if (g >= 0) { v.g = g; v.i = firstUnseen(v.gs[g]); }
  show();
}

function show() {
  const { list } = v.gs[v.g];
  const s = list[v.i];
  el.classList.add("wait");
  el.classList.remove("busy");
  $(".sv-bars", el).innerHTML = list.map((_, k) => `<i class="${k < v.i ? "done" : k === v.i ? "on" : ""}"><b></b></i>`).join("");
  const c = s.checkin;
  const old = c?.photo_day && c.photo_day !== c.day;
  $(".sv-who", el).innerHTML = `${avatar(s.player, 36)}<div><b>${esc(s.player)}</b><span>${esc(ago(s.created_at))}${c ? ` · entreno del ${esc(shortDay(c.day))}` : ""}</span>${c?.mates?.length ? `<span>🤝${esc(withMates(c))}</span>` : ""}${old ? `<span class="sv-old">Foto del ${esc(shortDay(c.photo_day))}</span>` : ""}</div>`;
  foot();
  $(".sv-img", el).src = s.url;
  markSeen(s);
  if (list[v.i + 1]) new Image().src = list[v.i + 1].url;
}

function foot() {
  const s = v.gs[v.g].list[v.i], rs = reactsOf(s), own = s.player === state.me;
  const who = REACTS.filter((e) => rs[e]).map((e) => `<span>${e} ${esc([...rs[e]].join(", "))}</span>`).join("");
  $(".sv-foot", el).innerHTML = `${who ? `<p class="sv-who-re">${who}</p>` : ""}
    ${own ? (s.checkin && trialOf(s.id) ? "" : `<button class="btn ghost" data-del>${s.checkin ? "Borrar entreno" : "Borrar foto"}</button>`)
      : `<div class="sv-re">${REACTS.map((e) => `<button data-re="${e}" class="${rs[e]?.has(state.me) ? "on" : ""}" aria-label="Reaccionar con ${e}">${e}</button>`).join("")}</div>`}
    ${s.checkin && trialOf(s.id) ? '<button class="sv-link" data-trial>' + icon("gavel") + 'Ver juicio</button>' : s.checkin && canReport(s.checkin) ? '<button class="sv-link" data-rep>' + icon("gavel") + 'Denunciar entreno</button>' : ""}`;
}

// La historia se queda parada mientras se guarda algo
async function act(fn) {
  el.classList.add("busy");
  try { await fn(); } catch (err) { app.fail(err); }
  el.classList.remove("busy");
}

function del(btn) {
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1";
    btn.textContent = "¿Seguro? Toca otra vez";
    el.classList.add("busy");
    return;
  }
  btn.disabled = true;
  return act(async () => {
    const s = v.gs[v.g].list[v.i];
    await (s.checkin ? state.backend.deleteCheckin : state.backend.deleteStory).call(state.backend, state.me, state.token, s.id);
    closeStories();
    await app.refresh();
    toast(s.checkin ? "Entreno borrado" : "Foto borrada");
  });
}
