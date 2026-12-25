/* ------------------------------------------------------------------ */
/*  LA TIENDA: brocoins a cambio de maldades y aspectos para el cromo.   */
/*  Los precios y las reglas los aplica la base de datos (v29).          */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, app, DEMO, effectOn, retoOn, retoState, HEN } from "./state.js";
import { $, BC, esc, errText, toast, shortDay, addDays, mondayOf, firstOpenDay, dayOfTs, todayStr, timeFmt, monthName } from "./util.js";
import { icon } from "./icons.js";
import { avatar, avatarPreview, openSheet, closeSheet, AV_COLORS, EMOJI_SETS } from "./ui.js";
import { vhead } from "./ranking.js";
import { loadBets, moteOf } from "./bets.js";
import { tryOn } from "./cards.js";
import { refreshChat } from "./chat.js";
import { SKINS, TARA, skinName, onSale } from "./skins.js";

const n = (x) => Number(x).toLocaleString("es-ES", { useGrouping: "always" });
// to: hay que elegir a quién · max y ph: hay que escribir algo
const ITEMS = {
  avatar: { ic: "userpen", t: "Cambiarle el avatar", d: "24 horas con la cara que tú digas.", p: 300, to: true },
  mote: { ic: "smile", t: "Ponerle un mote", d: "3 días al lado de su nombre.", p: 250, to: true, min: 2, max: 20, f: "Mote", ph: "El Sofá Humano" },
  cromo: { ic: "idcard", t: "Cambiarle el cromo", d: "Una semana con el que tú elijas.", p: 200, to: true },
  reto: { ic: "zap", t: "Mandarle un reto", d: "3 días para cumplirlo. O cobra él o es un Gallina.", p: 200, to: true, min: 5, max: 100, f: "Reto", ph: "10 burpees grabados para la story" },
  titular: { ic: "newspaper", t: "Titular en la portada", d: "Sale el lunes. Hasta entonces no se entera nadie.", p: 200, to: true, min: 5, max: 70, f: "Titular", ph: "Visto en el gym. No era él" },
  devolver: { ic: "undo", t: "Devolver la última", d: "La maldad que llevas pasa a quien te la hizo.", p: 350, me: true },
  escudo: { ic: "shield", t: "Escudo", d: "Una semana sin que te hagan nada nuevo.", p: 150, me: true },
  corona: { ic: "crown", t: "Corona de pega", d: "24 horas con corona en el ranking.", p: 200, me: true },
  fijar: { ic: "pin", t: "Fijar tu mensaje", d: "24 horas en lo alto del chat. No lo quita nadie.", p: 150, me: true, min: 2, max: 140, f: "Mensaje", ph: "Hoy invito yo. Es broma" },
};
const SLOT = ["avatar", "mote", "cromo"];
let tab = "mal", draft = {};

const S = () => state.shop;
const demoClosed = () => { try { return DEMO && localStorage.getItem("brocoli-demo-tienda") === "x"; } catch { return false; } };
export const isOpen = () => !!S()?.open && !demoClosed();
export const opening = () => { const d = demoClosed() ? "2027-01-04" : CONFIG.SEASON_START; return `${Number(d.slice(8))} de ${monthName(d.slice(0, 7))}`; };
const until = (ts) => { const d = dayOfTs(ts), t = todayStr(); return `${d === t ? "hoy" : d === addDays(t, 1) ? "mañana" : "el " + shortDay(d)} a las ${timeFmt.format(new Date(ts))}`; };
const live = (o) => (o.kind === "reto" ? ["open", "gallina"].includes(retoState(o)) : !!o.ends_at && Date.parse(o.ends_at) > Date.now());
const henEnd = (o) => new Date(Date.parse(o.ends_at) + HEN).toISOString();
const mine = (k) => S().skins.find((s) => s.player === state.me && s.skin === k);
const slotOf = (name) => SLOT.map((k) => effectOn(name, k)).find(Boolean) || retoOn(name);

export function setShop(s) {
  state.shop = s;
  const row = s && state.bets?.table.find((t) => t.player === state.me);
  if (row) row.balance = s.balance;
}

/* ---------------- La última que me han hecho ---------------- */
const outOn = (o) => addDays(o.week, 7); // día en que se publica un titular
function lastPrank() {
  const d0 = firstOpenDay(), when = (o) => (o.kind === "titular" ? outOn(o) : o.created_at);
  return (S()?.orders || []).filter((o) => o.target === state.me && (o.kind === "titular" ? outOn(o) <= d0 && addDays(o.week, 14) > d0 : (o.kind === "reto" ? ["open", "gallina", "back"].includes(retoState(o)) : SLOT.includes(o.kind)) && Date.now() - Date.parse(o.created_at) < 7 * 86400000))
    .sort((a, b) => when(b).localeCompare(when(a)))[0] || null;
}
const canReturn = (o) => o && !o.back_of && (o.kind !== "reto" || retoState(o) === "open") && !S().orders.some((x) => x.back_of === o.id);
const what = (o) => ({ avatar: "te ha cambiado el avatar", mote: `te ha puesto un mote: «${esc(o.body)}»`, cromo: `te ha cambiado el cromo por «${esc(skinName(o.body))}»`, reto: `te ha retado: «${esc(o.body)}»`, titular: `te ha dedicado un titular: «${esc(o.body)}»` })[o.kind];

// En Inicio: lo que llevo encima, hasta que lo cierro
const SEEN = "brocoli-maldades-vistas";
const seen = () => { try { return JSON.parse(localStorage.getItem(SEEN)) || []; } catch { return []; } };
export function prankCard() {
  const o = lastPrank(), hen = o?.kind === "reto" && retoState(o) === "gallina", key = o && o.id + (hen ? "-g" : "");
  if (!o || seen().includes(key) || (o.kind !== "titular" && !live(o))) return askDone();
  return `${askDone()}<div class="card nudge-in"><div class="ni-ic">😈</div><div class="ni-tx"><b>${esc(o.player)} ${what(o)}</b>
    <span class="muted small">${o.kind === "titular" ? `Está en la portada de esta semana.` : hen ? `Se acabó el plazo: eres un Gallina hasta ${esc(until(henEnd(o)))}. Si lo hiciste a tiempo, que lo confirme.` : o.kind === "reto" ? `Tienes hasta ${esc(until(o.ends_at))}. Si lo cumples, 200 brocoins para ti; si no, 3 días de Gallina. Lo confirma ${esc(o.player)}.` : `Lo llevas hasta ${esc(until(o.ends_at))}.`}${o.back_of ? " Es la que le hiciste tú." : ""}</span>
    <div class="row-btns">${canReturn(o) ? `<button class="btn primary sm" data-shop="devolver">${icon("undo")} Devolvérsela</button>` : ""}<button class="btn ghost sm" data-shop-seen="${esc(key)}">${o.kind === "reto" ? "Entendido" : "Aguantarme"}</button></div></div></div>`;
}

// A quien mandó un reto: el último día y mientras el otro sea un Gallina, por si se le olvida confirmarlo
function askDone() {
  return (S()?.orders || []).filter((o) => o.kind === "reto" && o.player === state.me && live(o) && Date.parse(o.ends_at) - Date.now() < 86400000 && !seen().includes(o.id + "-c")).map((o) => `<div class="card nudge-in tagged"><div class="ni-ic">😈</div><div class="ni-tx"><b>¿Ha cumplido ${esc(o.target)} tu reto?</b>
    <span class="muted small">«${esc(o.body)}». ${retoState(o) === "gallina" ? "Se le acabó el plazo, pero aún puedes confirmarlo." : `Tiene hasta ${esc(until(o.ends_at))}.`}</span>
    <div class="row-btns">${doneBtn(o)}<button class="btn ghost sm" data-shop-seen="${esc(o.id)}-c">No</button></div></div></div>`).join("");
}
const doneBtn = (o) => `<button class="btn primary sm" data-shop-done="${esc(o.id)}">${icon("check")} Cumplido</button>`;

/* ---------------- Pantalla ---------------- */
export function renderShop() {
  const el = $("#view-shop");
  if (!S()) { el.innerHTML = `${vhead("Tienda", icon("store", "gold"), true)}<p class="muted center empty">La tienda todavía no está disponible.</p>`; return; }
  loadBets();
  el.innerHTML = `${vhead("Tienda", icon("store", "gold"), true, isOpen() ? `<span class="bt-bal"><b>${n(S().balance)}</b> ${BC}</span>` : "")}
    ${isOpen() ? "" : `<div class="card center"><b>Abre el ${esc(opening())}</b><p class="muted small">Ese día empezáis todos con 1.000 brocoins. De momento, solo mirar.</p></div>`}
    <div class="seg sm" role="group" aria-label="Qué ver">${[["mal", "Maldades"], ["asp", "Aspectos"]].map(([k, t]) => `<button class="${k === tab ? "active" : ""}" aria-pressed="${k === tab}" data-shop-tab="${k}">${t}</button>`).join("")}</div>
    ${tab === "mal" ? pranksTab() : skinsTab()}
    ${DEMO ? `<div class="card cr-demo"><b>Solo en la demo</b><div class="chips wrap" style="margin-top:10px"><button class="chip" data-shop-demo="money">Dame 1.000 brocoins</button><button class="chip" data-shop-demo="prank">Que me hagan una maldad</button><button class="chip" data-shop-demo="late">Acabar el plazo de los retos</button><button class="chip" data-shop-demo="monday">Publicar mis titulares ya</button><button class="chip" data-shop-demo="closed">${demoClosed() ? "Verla abierta" : "Verla antes del 4 de enero"}</button></div></div>` : ""}`;
}
// El titular sale el lunes siguiente: después de la última portada ya no se vende
const noCover = (k) => k === "titular" && mondayOf(firstOpenDay()) > CONFIG.SEASON_END;
const row = (k) => { const i = ITEMS[k], end = noCover(k); return `<button class="card sh-it ${i.me ? "me" : ""}" data-shop="${k}" ${isOpen() && !end ? "" : "disabled"}><span class="tile-ic">${icon(i.ic)}</span><div><b>${i.t}</b><small>${end ? "La temporada ha terminado: no hay más portadas." : i.d}</small></div><span class="sh-p">${i.p} ${BC}</span></button>`; };
function pranksTab() {
  const keys = Object.keys(ITEMS), now = isOpen() ? S().orders.filter((o) => live(o) || (o.kind === "titular" && o.player === state.me && outOn(o) > firstOpenDay())) : [];
  return `${now.length ? `<h3 class="sec-h">En marcha</h3><div class="card sh-now">${now.map(nowRow).join("")}</div>` : ""}
    <h3 class="sec-h">Para fastidiar</h3><p class="muted small">A cada uno solo le puede caer una maldad a la vez.</p><div class="sh-list">${keys.filter((k) => ITEMS[k].to).map(row).join("")}</div>
    <h3 class="sec-h">Para ti</h3><div class="sh-list">${keys.filter((k) => ITEMS[k].me).map(row).join("")}</div>
    <p class="muted xs">Lo comprado no se devuelve. Gastar no cuenta para los títulos ni para el poder del mes.</p>`;
}
function nowRow(o) {
  const t = esc(o.target), by = o.player === state.me ? "Cosa tuya" : `Cortesía de ${esc(o.player)}`;
  const [txt, sub] = { avatar: [`<b>${t}</b> no tiene esa cara`, by], mote: [`<b>${t}</b> se llama «${esc(o.body)}»`, by], cromo: [`El cromo de <b>${t}</b> es «${esc(skinName(o.body))}»`, by],
    reto: [retoState(o) === "gallina" ? `<b>${t}</b> es un Gallina: «${esc(o.body)}»` : `<b>${t}</b> tiene un reto: «${esc(o.body)}»`, by],
    corona: [`<b>${t}</b> lleva una corona de pega`, ""], fijar: [`<b>${t}</b> manda en el chat`, ""], escudo: [`<b>${t}</b> tiene escudo`, ""], titular: [`Tu titular sobre <b>${t}</b>`, "Solo lo ves tú"] }[o.kind];
  return `<div>${avatar(o.target, 34)}<span>${txt}<br><small>${sub ? sub + ". " : ""}${o.kind === "titular" ? `Sale el ${esc(shortDay(outOn(o)))}` : `Hasta ${esc(until(o.kind === "reto" && retoState(o) === "gallina" ? henEnd(o) : o.ends_at))}`}</small></span>${o.kind === "reto" && o.player === state.me ? doneBtn(o) : ""}</div>`;
}

const GROUPS = [[undefined, "Siempre a la venta", ""], ["cena", "Los que no llegaron a la cena", "Diseños que se quedaron fuera de la carta de estreno."], ["fecha", "De temporada", "Solo se venden en su época. Lo comprado se queda."]];
function skinsTab() {
  return `<p class="muted small">Visten tu cromo de cada mes. Cambian el dibujo, nunca los números.</p>${GROUPS.map(([g, t, d]) => {
    const list = Object.keys(SKINS).filter((k) => SKINS[k].g === g).sort((a, b) => onSale(b) - onSale(a) || SKINS[a].p - SKINS[b].p);
    return `<h3 class="sec-h">${t}</h3>${d ? `<p class="muted small">${d}</p>` : ""}<div class="sh-skins">${list.map((k) => {
      const own = mine(k), sale = onSale(k);
      return `<button data-skin="${k}" class="${own || sale ? "" : "off"}">${tryOn(state.me, k)}<b>${SKINS[k].t}</b>${own ? `<small class="own">${own.worn ? "Lo llevas puesto" : "Es tuyo"}</small>` : `<small>${sale ? `${SKINS[k].p} ${BC}` : SKINS[k].on}</small>`}</button>`;
    }).join("")}</div>`;
  }).join("")}`;
}
function openSkin(k) {
  const s = SKINS[k], own = mine(k), miss = s.p - S().balance, by = effectOn(state.me, "cromo");
  const btn = own ? `<button class="btn ${own.worn ? "ghost" : "primary"}" data-skin-wear="${own.worn ? "" : k}">${own.worn ? "Quitármelo" : "Ponérmelo"}</button>`
    : !isOpen() || !onSale(k) ? "" : `<button class="btn primary" data-skin-buy="${k}" ${miss > 0 ? "disabled" : ""}>${miss > 0 ? `Te faltan ${n(miss)}` : `Comprar por ${s.p}`}</button>`;
  openSheet(`<div class="cr-open">${tryOn(state.me, k, true)}<h2 class="center cr-t">${s.t}</h2><p class="center muted small">${s.d} ${own ? "" : `${s.p} brocoins.`} ${s.on ? s.on + "." : ""}</p>
    ${!own && !isOpen() ? `<p class="center small">La tienda abre el ${esc(opening())}.</p>` : ""}${by && own ? `<p class="center small">${esc(by.player)} te ha puesto otro hasta ${esc(until(by.ends_at))}. El tuyo vuelve después.</p>` : ""}
    <div class="row"><button class="btn ghost" data-close-sheet>Cerrar</button>${btn}</div><p class="error center" id="shopError"></p></div>`, "tall");
}

/* ---------------- Comprar una maldad ---------------- */
// Por qué no se le puede hacer a alguien (o "")
function whyNot(kind, name) {
  if (effectOn(name, "escudo")) return "Con escudo";
  if (kind !== "titular" && slotOf(name)) return "Ya lleva una";
  if (kind === "mote" && moteOf(name)) return "Ya tiene mote";
  if (kind === "titular" && S().orders.some((o) => o.kind === kind && o.target === name && o.player === state.me && o.week === mondayOf(firstOpenDay()))) return "Ya tiene el tuyo";
  return "";
}
function openItem(kind) {
  const i = ITEMS[kind], miss = i.p - S().balance;
  draft = { kind, to: null, emoji: "🤡", color: AV_COLORS[8], skin: "tara" };
  let body = "", stop = miss > 0;
  if (kind === "devolver") {
    const o = lastPrank();
    stop ||= !canReturn(o);
    body = !o ? "<p>No llevas ninguna maldad encima. Disfrútalo mientras dure.</p>" : !canReturn(o) ? `<p>${o.back_of ? "La última que te han hecho ya era una devolución: aquí se acaba." : "La última ya la has devuelto."}</p>`
      : `<p><b>${esc(o.player)}</b> ${what(o)}.</p><p class="muted small">${o.kind === "titular" ? "El mismo titular saldrá sobre él el lunes que viene." : "A ti se te quita ahora y la lleva él desde cero."} Si tiene escudo o ya lleva otra, tendrás que esperar.</p>`;
  } else if (i.me && !i.max) {
    const on = effectOn(state.me, kind);
    stop ||= !!on;
    body = `<p>${{ escudo: "Durante una semana nadie te puede hacer maldades nuevas. Si ya llevas una, esa sigue hasta que se acabe.", corona: "Saldrás con corona en el ranking aunque vayas el último. Debajo pone que es de pega: tampoco vamos a mentir." }[kind]}</p>${on ? `<p class="small">Ya tienes uno hasta ${esc(until(on.ends_at))}.</p>` : ""}`;
  }
  if (kind === "fijar") {
    const on = S().orders.find((o) => o.kind === kind && live(o));
    stop ||= !!on;
    if (on) body = `<p>El hueco es de ${on.player === state.me ? "ti" : esc(on.player)} hasta ${esc(until(on.ends_at))}.</p>`.replace("de ti", "tuyo");
  }
  if (i.to) body = `<div class="sh-who">${state.players.filter((p) => p.name !== state.me).map((p) => { const no = whyNot(kind, p.name); return `<button type="button" data-shop-to="${esc(p.name)}" ${no ? "disabled" : ""}>${avatar(p.name, 40)}<b>${esc(p.name)}</b>${no ? `<small>${no}</small>` : ""}</button>`; }).join("")}</div>`;
  if (kind === "avatar") body += `<div class="ae-prev" id="shPrev">${avatarPreview(draft.emoji, draft.color, 84)}</div><div class="ae-colors">${AV_COLORS.map((c) => `<button type="button" class="${c === draft.color ? "sel" : ""}" style="--c:${c}" data-shop-color="${c}" aria-label="Color ${c}"></button>`).join("")}</div>
    <div class="ae-sets">${[...EMOJI_SETS].reverse().map((s) => `<div class="ae-set"><h3>${esc(s.name)}</h3><div class="ae-grid">${s.list.map((e) => `<button type="button" class="${e === draft.emoji ? "sel" : ""}" data-shop-emoji="${e}">${e}</button>`).join("")}</div></div>`).join("")}</div>`;
  if (kind === "cromo") body += `<div class="chips scroll-x">${["tara", ...Object.keys(SKINS)].map((k) => `<button type="button" class="chip ${k === draft.skin ? "active" : ""}" data-shop-skin="${k}">${k === "tara" ? TARA.t : SKINS[k].t}</button>`).join("")}</div><div class="sh-pre" id="shPrev">${tryOn(state.players.find((p) => p.name !== state.me).name, draft.skin)}</div>`;
  if (i.max && !(kind === "fijar" && stop && miss <= 0)) body += `<label class="field">${i.f} <input id="shopText" maxlength="${i.max}" placeholder="${esc(i.ph)}" autocomplete="off"></label>`;
  if (kind === "reto") body += `<p class="muted small">Si lo cumple, se lleva tus 200 brocoins. Lo confirmas tú. Si no, sale como «Gallina» durante 3 días.</p>`;
  openSheet(`<form id="shopForm" class="sh-form"><h2 class="sheet-title">${icon(i.ic)} ${i.t}</h2><p class="muted small">${i.d}</p>${body}
    <p class="sh-bill">${miss > 0 ? `Cuesta <b>${i.p}</b> y tienes <b>${n(S().balance)}</b>. Te faltan ${n(miss)}.` : `Cuesta <b>${i.p}</b>. Te quedarán <b>${n(-miss)}</b> brocoins.`}</p>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary" ${stop ? 'data-stop="1"' : ""} disabled>${kind === "devolver" ? "Devolverla" : "Comprar"}</button></div><p class="error" id="shopError"></p></form>`, "tall");
  onShopInput();
}
// El botón se enciende cuando está todo
export function onShopInput() {
  const b = $("#shopForm .btn.primary"), i = ITEMS[draft.kind];
  if (b) b.disabled = !!b.dataset.stop || (i.to && !draft.to) || (!!i.max && ($("#shopText")?.value.trim().length || 0) < i.min);
}
const DONE = { avatar: "Hecho. Ya está en el chat", mote: "Hecho. Ya está en el chat", cromo: "Hecho. Ya está en el chat", reto: "Retado. Ya está en el chat", titular: "Comprado. Sale el lunes: ni una palabra", devolver: "Devuelta. Donde las dan, las toman", escudo: "Escudo puesto. Una semana tranquilo", corona: "Ya llevas corona", fijar: "Tu mensaje está en lo alto del chat" };
export async function submitShop(e) {
  e.preventDefault();
  const k = draft.kind, body = k === "avatar" ? `${draft.emoji}|${draft.color}` : k === "cromo" ? draft.skin : $("#shopText")?.value.trim() || null;
  await pay($("#shopForm .btn.primary"), () => state.backend.shopBuy(state.me, state.token, k, draft.to, body), DONE[k]);
}
export async function pay(btn, fn, msg) {
  btn.disabled = true;
  try { await fn(); }
  catch (err) {
    if (err.auth) return app.fail(err);
    btn.disabled = false;
    if ($("#shopError")) $("#shopError").textContent = errText(err); else app.fail(err);
    return;
  }
  closeSheet();
  toast(msg, "good");
  // Ya está pagado: si ahora falla la conexión, no hay que decir que ha ido mal
  await Promise.all([app.refreshShop(), refreshChat(true, { reacts: false }), loadBets(true)]).catch((err) => console.warn("tienda", err));
}

export function onShopClick(q) {
  let b;
  if ((b = q("[data-shop-tab]"))) { tab = b.dataset.shopTab; state.view === "shop" ? renderShop() : app.go("shop"); return true; }
  if ((b = q("[data-shop]"))) { if (isOpen()) openItem(b.dataset.shop); return true; }
  if ((b = q("[data-skin]"))) { openSkin(b.dataset.skin); return true; }
  if ((b = q("[data-skin-buy]"))) { pay(b, () => state.backend.shopBuy(state.me, state.token, "aspecto", null, b.dataset.skinBuy), "Tuyo para siempre. Ya lo llevas puesto"); return true; }
  if ((b = q("[data-skin-wear]"))) { const k = b.dataset.skinWear || null; pay(b, () => state.backend.shopWear(state.me, state.token, k), k ? "Puesto" : "Quitado. Vuelves al de siempre"); return true; }
  if ((b = q("[data-shop-to]"))) { draft.to = b.dataset.shopTo; pick("shopTo", draft.to); if (draft.kind === "cromo") $("#shPrev").innerHTML = tryOn(draft.to, draft.skin); onShopInput(); return true; }
  if ((b = q("[data-shop-emoji], [data-shop-color]"))) {
    const e = b.dataset.shopEmoji;
    if (e) draft.emoji = e; else draft.color = b.dataset.shopColor;
    pick(e ? "shopEmoji" : "shopColor", e || draft.color); $("#shPrev").innerHTML = avatarPreview(draft.emoji, draft.color, 84); return true;
  }
  if ((b = q("[data-shop-skin]"))) { draft.skin = b.dataset.shopSkin; pick("shopSkin", draft.skin, "active"); $("#shPrev").innerHTML = tryOn(draft.to || state.players.find((p) => p.name !== state.me).name, draft.skin); return true; }
  if ((b = q("[data-shop-done]"))) {
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "¿Seguro?"; return true; }
    pay(b, () => state.backend.shopDone(state.me, state.token, b.dataset.shopDone), "Cumplido. Se lleva los 200 brocoins"); return true;
  }
  if ((b = q("[data-shop-seen]"))) { try { localStorage.setItem(SEEN, JSON.stringify([...seen(), b.dataset.shopSeen].slice(-40))); } catch {} app.renderAll(); return true; }
  if ((b = q("[data-shop-demo]"))) { demo(b); return true; }
  return false;
}
const pick = (key, value, cls = "sel") => document.querySelectorAll(`#shopForm [data-${key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}]`).forEach((x) => x.classList.toggle(cls, x.dataset[key] === value));

async function demo(b) {
  const k = b.dataset.shopDemo;
  if (k === "closed") { try { localStorage.setItem("brocoli-demo-tienda", demoClosed() ? "" : "x"); } catch {} return app.renderAll(); }
  await pay(b, () => state.backend.shopDemo(state.me, state.token, k), { money: "1.000 brocoins más", prank: "Te han hecho una. Míralo en Inicio", late: "Se acabó el plazo", monday: "Míralo en Más → La portada" }[k]);
}
