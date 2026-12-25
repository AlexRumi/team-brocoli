/* ------------------------------------------------------------------ */
/*  APUESTAS: brocoins ficticios, combinadas, porra, títulos y poder del  */
/*  mes. Cuotas y pagos los calcula la base de datos.                   */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, app, DEMO, effectOn, retoOn, retoState } from "./state.js";
import { $, BC, esc, plural, joinNames, shortDay, addDays, monthName, parseDay, toast, errText, weekRange, todayStr } from "./util.js";
import { icon } from "./icons.js";
import { avatar, openSheet, closeSheet } from "./ui.js";
import { vhead } from "./ranking.js";
import { futureTab, onFutureClick, NO_CASH } from "./futures.js";

export const BETS_TAG = "🎰 Apuestas";
const TITLES = { tahur: ["🎰", "El Tahúr"], freno: ["🎲", "El Sin Freno"], arruinado: ["💸", "El Arruinado"], vidente: ["🔮", "El Vidente"], gallina: ["🐔", "El Gallina"] };
const TABS = [["bet", "Semana"], ["future", "Futuro"], ["mine", "Apuestas"], ["porra", "Porra"], ["table", "Tabla"]];
const pts = (n) => `${Number(n).toLocaleString("es-ES", { useGrouping: "always" })}`;
const od = (n) => Number(n).toFixed(2).replace(".", ",");

let tab = "bet", mode = "combo", stake = 50, guess = null;
const slip = new Set();
let loadedAt = 0, loading = null;

/* ---------------- Datos ---------------- */
// Se piden al abrir la app y al entrar en la pestaña (como mucho una vez por minuto), no en cada recarga
export function loadBets(force = false) {
  if (loading) return loading;
  if (!force && Date.now() - loadedAt < 60000) return null;
  loadedAt = Date.now();
  loading = state.backend.loadBets(state.me, state.token)
    .then((b) => {
      if (!state.me) return;
      state.bets = b;
      if (state.shop && b) state.shop.balance = b.table.find((t) => t.player === state.me)?.balance ?? state.shop.balance;
      // Boleto a medias de una semana ya pasada o con un nombre que ha cambiado
      if (b) for (const k of slip) if (!b.markets.some((m) => m.week === b.week && m.key === k)) slip.delete(k);
      app.renderAll();
    })
    .catch((err) => console.warn("apuestas", err))
    .finally(() => (loading = null));
  return loading;
}
export function clearBets() { state.bets = null; loadedAt = 0; slip.clear(); guess = null; tab = "bet"; }

const lastSettled = () => state.bets?.weeks.find((w) => w.settled_at);
export const betTitles = (name) => (lastSettled()?.titles || []).filter((t) => t.names.includes(name)).map((t) => TITLES[t.key].join(" "));
// El del poder del mes, el de la tienda o «Gallina» por no cumplir un reto. Si coinciden, el más reciente
export function moteOf(name) {
  const pw = powerMote(name), rt = retoOn(name), sh = rt && retoState(rt) === "gallina" ? { body: "Gallina", created_at: rt.ends_at } : effectOn(name, "mote");
  return sh && (!pw || Date.parse(sh.created_at) > Date.parse(state.bets.power.used_at)) ? sh.body : pw;
}
function powerMote(name) {
  const p = state.bets?.power;
  return p?.kind === "mote" && p.loser === name && Date.now() - Date.parse(p.used_at) < 7 * 86400000 ? p.body : "";
}

const B = () => state.bets;
const cur = () => B().weeks.find((w) => w.week === B().week);
const isOpen = () => !!cur() && !cur().settled_at && Date.parse(cur().closes_at) > Date.now();
const me = () => B().table.find((t) => t.player === state.me);
const market = (key, week = B().week) => B().markets.find((m) => m.week === week && m.key === key);
const range = weekRange;
const aboutMe = (m) => m.a === state.me || m.b === state.me; // sobre uno mismo no se apuesta

/* ---------------- Pantalla ---------------- */
export function renderBets() {
  loadBets();
  const el = $("#view-bets");
  if (!B() || !me()) { // sin datos, o recién cambiado de nombre
    el.innerHTML = `${vhead("Apuestas", icon("ticket", "green"))}<p class="muted center empty">${loading ? "Cargando…" : "Las apuestas todavía no están disponibles."}</p>`;
    return;
  }
  el.innerHTML = `${vhead("Apuestas", icon("ticket", "green"), false, `<button class="bt-bal" data-go="shop" aria-label="Tienes ${pts(me().balance)} brocoins. Ir a la tienda"><b>${pts(me().balance)}</b> ${BC}${icon("store")}</button>`)}
    ${powerCard()}
    <p class="bt-when ${tab === "future" ? "gone" : ""} ${isOpen() ? "open" : ""}">${isOpen() ? (DEMO ? "Abiertas. En la app real se cierran el martes a las 23:59" : "Abiertas hasta el martes a las 23:59") : cur() ? `Cerradas. Se pagan a partir del ${esc(shortDay(addDays(B().week, 8)))}` : todayStr() < CONFIG.SEASON_START ? `Abren el ${esc(shortDay(CONFIG.SEASON_START))}` : todayStr() > CONFIG.SEASON_END ? "La temporada ha terminado" : "Abren el lunes"}</p>
    <div class="seg sm" role="tablist">${TABS.filter(([k]) => k !== "future" || B().futures).map(([k, t]) => [k, k === "bet" && cur() && !isOpen() ? "En juego" : t]).map(([k, t]) => `<button role="tab" class="${tab === k ? "active" : ""}" data-bt-tab="${k}">${t}</button>`).join("")}</div>
    ${{ bet: betTab, future: futureTab, mine: mineTab, porra: porraTab, table: tableTab }[tab]()}
    ${DEMO && tab !== "future" ? `<button class="btn ghost wide" data-bt-closed>${isOpen() ? "Ver cómo queda de miércoles a domingo" : "Volver a lunes y martes"} (solo demo)</button><button class="btn ghost wide" data-bt-sim>Simular el final de la semana (solo demo)</button>` : ""}
    ${slip.size && tab === "bet" && isOpen() ? slipBar() : ""}`;
}

function oddBtn(m, label) {
  const no = !isOpen() || aboutMe(m);
  return `<button class="odd ${slip.has(m.key) ? "on" : ""} ${m.result || ""}" data-bt-leg="${esc(m.key)}" aria-pressed="${slip.has(m.key)}" ${no ? "disabled" : ""}><span>${label}</span><b>${od(m.odds)}</b></button>`;
}

function betTab() {
  const ms = B().markets.filter((m) => m.week === B().week);
  if (todayStr() < CONFIG.SEASON_START && !B().weeks.length) return `<p class="muted center empty">Las apuestas abren el ${esc(shortDay(CONFIG.SEASON_START))}, con la temporada. Empezaréis con 1.000 brocoins cada uno.</p>`;
  if (!ms.length && todayStr() > CONFIG.SEASON_END) return '<p class="muted center empty">La temporada ha terminado: ya no hay más apuestas de la semana.</p>';
  if (!ms.length) return '<p class="muted center empty">Esta semana ya no se puede apostar. Las próximas apuestas abren el lunes.</p>';
  const of = (k) => ms.filter((m) => m.kind === k);
  if (!isOpen()) return liveTab(of("total")[0]);
  const names = { falla: "Falla", cumple: "Cumple", mas: "Más de 3", cero: "No va nunca" };
  // De cada duelo, una sola fila, y solo los de los demás
  const duels = of("duelo").filter((m, i, all) => !aboutMe(m) && all.findIndex((x) => x.a === m.b && x.b === m.a) > i);
  const people = of("falla").sort((x, y) => aboutMe(x) - aboutMe(y));
  return `${people.map(({ a }) => `<div class="card bt-pl ${a === state.me ? "mine" : ""}"><div class="bt-h">${avatar(a, 32)}<b>${esc(a)}</b>${a === state.me ? `<span class="muted xs">${icon("lock")} Sobre ti no puedes apostar</span>` : ""}</div>
      <div class="odds">${Object.keys(names).map((k) => oddBtn(ms.find((m) => m.kind === k && m.a === a), names[k])).join("")}</div></div>`).join("")}
    <div class="card"><div class="card-h"><h2>¿Quién irá más días?</h2></div><div class="odds three">${of("mvp").map((m) => oddBtn(m, esc(m.a))).join("")}</div><p class="muted xs">Si empatan, ganan todos los empatados.</p></div>
    <div class="card"><div class="card-h"><h2>Duelos</h2><span class="muted xs">quién va más días</span></div>${duels.map((m) => `<div class="odds duel">${oddBtn(m, esc(m.a))}${oddBtn(market(`duelo:${m.b}:${m.a}`), esc(m.b))}</div>`).join("")}<p class="muted xs">Si empatan, se devuelven los brocoins.</p></div>
    <div class="card"><div class="card-h"><h2>El grupo</h2></div><div class="odds one">${of("total").map((m) => oddBtn(m, `Más de ${m.line} entrenos entre todos`)).join("")}</div></div>`;
}

// De miércoles a domingo: cómo va la semana, con los fichajes que ya tiene la app
const done = (n) => state.stats.byName[n]?.week || 0;
const goal = (n) => Math.max(0, 3 - (state.stats.byName[n]?.weekJ || 0));

function liveTab(total) {
  const rows = state.players.map((p) => p.name).sort((a, b) => done(b) - done(a));
  const sum = rows.reduce((a, n) => a + done(n), 0);
  const mine = B().bets.filter((b) => b.week === B().week && b.player === state.me);
  const risk = mine.reduce((a, b) => a + b.stake, 0);
  const all = B().bets.filter((b) => b.week === B().week).sort((a, b) => b.odds - a.odds)[0];
  return `<div class="card"><div class="card-h"><h2>Cómo va la semana</h2><span class="muted xs">${plural(sum, "entreno", "entrenos")} entre todos</span></div>
      ${rows.map((n) => `<div class="lv-row" data-profile="${esc(n)}">${avatar(n, 34)}<div><b>${esc(n)}</b><small>${done(n) >= goal(n) ? "Semana cumplida" : `Le ${goal(n) - done(n) === 1 ? "falta 1" : `faltan ${goal(n) - done(n)}`} para cumplir`}</small></div><em>${done(n)}</em></div>`).join("")}
      ${total ? `<p class="muted small">Para acertar «${esc(total.label)}» ${sum > total.line ? "ya se ha llegado" : `faltan ${total.line + 1 - sum}`}.</p>` : ""}</div>
    ${mine.length ? `<h3 class="sec-h">Tus apuestas · ${pts(risk)} en juego</h3>${mine.map(ticket).join("")}` : '<p class="muted center empty">Esta semana no has apostado. Las próximas abren el lunes.</p>'}
    ${all && all.player !== state.me ? `<h3 class="sec-h">La apuesta más loca del grupo</h3>${ticket(all)}` : ""}`;
}

// Cómo va una selección con lo fichado hasta ahora: [texto, "won"|"lost"|""] (sin contar juicios pendientes)
function progressOf(m) {
  const n = m.a && done(m.a), says = (x) => `${x} lleva ${done(x)}`;
  if (m.kind === "falla") return [says(m.a), n >= goal(m.a) ? "lost" : ""];
  if (m.kind === "cumple") return [says(m.a), n >= goal(m.a) ? "won" : ""];
  if (m.kind === "mas") return [says(m.a), n > m.line ? "won" : ""];
  if (m.kind === "cero") return [says(m.a), n > 0 ? "lost" : ""];
  if (m.kind === "duelo") return [`${done(m.a)} a ${done(m.b)}`, ""];
  if (m.kind === "mvp") return [says(m.a), ""];
  const t = state.players.reduce((a, p) => a + done(p.name), 0);
  return [`Van ${t}`, t > m.line ? "won" : ""];
}

/* ---------------- Boleto ---------------- */
const legs = () => [...slip].map((k) => market(k)).filter(Boolean);
const comboOdds = () => Math.min(100, Math.round(100 * legs().reduce((o, m) => o * m.odds, 1)) / 100);
function comboError() {
  const who = legs().flatMap((m) => [m.a, m.b]).filter(Boolean);
  if (new Set(who).size !== who.length) return "No se pueden combinar: hay alguien repetido.";
  if (legs().filter((m) => m.kind === "mvp").length > 1) return "No se pueden combinar dos «quién irá más días».";
  return legs().length > 8 ? "Como mucho, 8 selecciones." : "";
}
const combo = () => slip.size > 1 && mode === "combo" && !comboError();

function slipBar() {
  return `<button class="slip-bar" data-bt-slip><span class="sb-n">${slip.size}</span><b>${slip.size === 1 ? "Ver apuesta" : comboError() ? "Por separado" : `Combinada a ${od(comboOdds())}`}</b><span>${slip.size === 1 ? od(legs()[0].odds) : "Ver apuesta"}</span></button>`;
}

function openSlip() {
  const err = slip.size > 1 ? comboError() : "";
  openSheet(`<h2 class="sheet-title">Tu apuesta</h2>
    <div class="slip-legs">${legs().map((m) => `<div><span>${esc(m.label)}</span><b>${od(m.odds)}</b><button type="button" class="icon-btn sm" data-bt-rm="${esc(m.key)}" aria-label="Quitar">${icon("x")}</button></div>`).join("")}</div>
    ${slip.size > 1 ? (err ? `<p class="muted small">${err} Van por separado.</p>` : `<div class="seg sm"><button type="button" class="${combo() ? "active" : ""}" data-bt-mode="combo">Combinada</button><button type="button" class="${combo() ? "" : "active"}" data-bt-mode="single">Por separado</button></div>`) : ""}
    <label class="field">${slip.size > 1 && !combo() ? "Brocoins en cada una" : "Brocoins"} <input id="betStake" type="number" inputmode="numeric" min="10" step="1" value="${stake}"></label>
    <div class="chips wrap">${[20, 50, 100, 250].map((n) => `<button type="button" class="chip" data-bt-stake="${n}">${n}</button>`).join("")}<button type="button" class="chip" data-bt-stake="all">Todo</button></div>
    <p class="slip-win" id="slipWin"></p>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Seguir eligiendo</button><button type="button" class="btn primary" data-bt-place>Apostar</button></div>
    <p class="error" id="betError"></p>`, "tall");
  slipWin();
}

export function slipWin() {
  const n = Math.floor(Number($("#betStake")?.value) || 0);
  stake = n;
  const total = combo() ? n : n * slip.size;
  const win = combo() ? Math.round(n * comboOdds()) : legs().reduce((a, m) => a + Math.round(n * m.odds), 0);
  $("#slipWin").innerHTML = `Te juegas <b>${pts(total)}</b> de ${pts(me().balance)}. ${slip.size > 1 && !combo() ? "Si aciertas todas" : "Si aciertas"}, cobras <b class="ok">${pts(win)}</b>.`;
  $("[data-bt-place]").disabled = n < 10 || total > me().balance;
}

async function place(btn) {
  btn.disabled = true;
  const sets = combo() ? [[...slip]] : [...slip].map((k) => [k]);
  const n = sets.length;
  try {
    for (const s of sets) {
      await state.backend.placeBet(state.me, state.token, s, stake);
      s.forEach((k) => slip.delete(k)); // si falla una, las ya hechas no se repiten
    }
    closeSheet();
    tab = "mine";
    toast(n > 1 ? `${n} apuestas hechas. Suerte` : "Apuesta hecha. Suerte", "good");
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#betError").textContent = errText(err);
    btn.disabled = false;
  }
  await loading; await loadBets(true);
}

function ticket(b) {
  const open = b.week === B().week && isOpen();
  const st = { open: "En juego", won: `+${pts(b.payout - b.stake)}`, lost: `−${pts(b.stake)}`, void: "Devuelta" }[b.status];
  return `<div class="card tk ${b.status}"><div class="tk-h">${b.player === state.me ? "" : avatar(b.player, 26)}<b>${b.player === state.me ? (b.legs.length > 1 ? "Combinada" : "Sencilla") : esc(b.player)}</b><span class="tk-st">${st}</span></div>
    ${b.legs.map((k) => { const m = market(k, b.week); if (!m) return ""; const live = b.status === "open" && !open; const [txt, now] = live ? progressOf(m) : ["", m.result]; return `<div class="tk-leg ${now || ""}"><i>${now === "won" ? icon("check") : now === "lost" ? icon("x") : ""}</i><span>${esc(m.label)}${txt ? `<small>${esc(txt)}</small>` : ""}</span><b>${od(m.odds)}</b></div>`; }).join("")}
    <div class="tk-f"><span>${pts(b.stake)} ${BC} a ${od(b.odds)}${b.status === "open" ? ` · cobras ${pts(Math.round(b.stake * b.odds))}` : ""}</span>${open && b.player === state.me ? `<button class="link danger" data-bt-cancel="${esc(b.id)}">Retirar</button>` : ""}</div>${b.status === "open" && b.player === state.me ? NO_CASH : ""}</div>`;
}

function mineTab() {
  const out = B().weeks.map((w) => {
    const bs = B().bets.filter((b) => b.week === w.week);
    if (!bs.length) return "";
    const mine = bs.filter((b) => b.player === state.me), rest = bs.filter((b) => b.player !== state.me);
    return `<h3 class="sec-h">${w.week === B().week ? "Esta semana" : `Semana ${esc(range(w.week))}`}</h3>${mine.map(ticket).join("") || '<p class="muted small">No apostaste.</p>'}
      ${rest.length ? `<details class="card fold"><summary><h2>Apuestas de los demás (${rest.length})</h2>${icon("chevron")}</summary>${rest.map(ticket).join("")}</details>` : ""}`;
  }).join("");
  return `${out || '<p class="muted center empty">Aún no has apostado nada.</p>'}${isOpen() ? '<p class="muted xs">Las apuestas de los demás se ven el miércoles, cuando se cierra el plazo.</p>' : ""}`;
}

/* ---------------- Porra ---------------- */
function porraTab() {
  const others = state.players.map((p) => p.name).filter((n) => n !== state.me);
  const mine = B().porra.find((o) => o.week === B().week && o.player === state.me);
  const last = lastSettled();
  const rows = (w) => B().porra.filter((o) => o.week === w.week);
  const board = (w) => rows(w).length ? `<div class="scroll-x"><table class="po-t"><thead><tr><th></th>${state.players.map((p) => `<th>${esc(p.name)}</th>`).join("")}<th></th></tr></thead><tbody>
      ${w.counts ? `<tr class="real"><th>Real</th>${state.players.map((p) => `<td>${w.counts[p.name] ?? "–"}</td>`).join("")}<td></td></tr>` : ""}
      ${rows(w).map((o) => `<tr class="${o.prize ? "win" : ""}"><th>${esc(o.player)}</th>${state.players.map((p) => { const g = o.guess[p.name]; return `<td class="${w.counts && g === w.counts[p.name] ? "hit" : ""}">${g ?? "·"}</td>`; }).join("")}<td>${o.prize ? `+${o.prize}` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted small">Nadie jugó.</p>';
  let form;
  if (isOpen()) {
    guess = Object.fromEntries(others.map((n) => [n, guess?.[n] ?? mine?.guess[n] ?? 3]));
    form = `<div class="card"><div class="card-h"><h2>¿Cuántos entrenos hará cada uno?</h2></div>
      ${others.map((n) => `<div class="po-row">${avatar(n, 34)}<b>${esc(n)}</b><div class="stepper"><button data-bt-g="${esc(n)}" data-d="-1" aria-label="Uno menos para ${esc(n)}" ${guess[n] <= 0 ? "disabled" : ""}>−</button><span>${guess[n]}</span><button data-bt-g="${esc(n)}" data-d="1" aria-label="Uno más para ${esc(n)}" ${guess[n] >= 7 ? "disabled" : ""}>+</button></div></div>`).join("")}
      <button class="btn primary wide" data-bt-porra>${mine ? "Cambiar mi porra" : "Jugar la porra"}</button>
      <p class="muted xs">Es gratis. Quien más acierte se lleva 500 brocoins; si empatan, gana quien menos se equivoque y, si siguen igual, se reparten. Tienen que jugar al menos dos.</p></div>`;
  } else form = cur() ? `<div class="card"><div class="card-h"><h2>Porra de esta semana</h2></div>${board(cur())}</div>` : "";
  return `${form}${last && last !== cur() ? `<div class="card"><div class="card-h"><h2>Semana ${esc(range(last.week))}</h2></div>${board(last)}</div>` : ""}`;
}

/* ---------------- Tabla, títulos y poder ---------------- */
function tableTab() {
  const rows = [...B().table].sort((a, b) => b.balance - a.balance);
  const last = lastSettled();
  const lead = [...rows].sort((a, b) => b.month - a.month)[0];
  return `<ol class="ranking bt-rank">${rows.map((r) => `<li class="${r.player === state.me ? "me" : ""}" data-profile="${esc(r.player)}"><span class="r-pos">${1 + rows.filter((x) => x.balance > r.balance).length}</span>${avatar(r.player, 38)}
      <div class="r-main"><b>${esc(r.player)}</b><span class="r-title">${r.month > 0 ? "+" : r.month < 0 ? "−" : ""}${pts(Math.abs(r.month))} este mes${isOpen() && !r.played ? " · aún no ha jugado" : ""}</span></div><b class="bt-pts">${pts(r.balance)}</b></li>`).join("")}</ol>
    ${last?.titles?.length ? `<div class="card"><div class="card-h"><h2>Títulos de la semana</h2><span class="muted xs">${esc(range(last.week))}</span></div>${last.titles.map((t) => `<div class="bt-title"><span>${TITLES[t.key][0]}</span><div><b>${TITLES[t.key][1]}</b><small>${esc(t.text).replace(/(\d) brocoins/g, `$1 ${BC}`)}</small></div><em>${esc(joinNames(t.names))}</em></div>`).join("")}</div>` : ""}
    <div class="card"><div class="card-h"><h2>El poder del mes</h2></div><p class="muted small">Quien más brocoins gane en el mes decide algo sobre el último: un mote, un reto para todos o una sentencia. ${lead.month > 0 ? `De momento va ganando <b>${esc(lead.player)}</b>.` : "De momento nadie va ganando."}</p></div>`;
}

function powerCard() {
  const p = B().power;
  if (!p) return "";
  const mes = monthName(p.month), mine = p.winner === state.me;
  if (!p.used_at) return mine
    ? `<div class="card bt-power"><div><b>Tienes el poder de ${esc(mes)}</b><span>Ganaste ${pts(p.net)} ${BC}. Decide qué le toca a ${esc(p.loser)}.</span></div><button class="btn sm" data-bt-power>Usarlo</button></div>`
    : `<div class="card bt-power off"><div><b>${esc(p.winner)} tiene el poder de ${esc(mes)}</b><span>Aún no ha decidido qué hacer con ${p.loser === state.me ? "contigo" : esc(p.loser)}.</span></div></div>`.replace("hacer con contigo", "hacer contigo");
  if (p.kind === "sentencia" && !p.done_at) return `<div class="card bt-power off"><div><b>Sentencia para ${esc(p.loser)}</b><span>${esc(p.body)}</span></div>${mine ? '<button class="btn sm ghost" data-bt-done>Cumplida</button>' : ""}</div>`;
  return powerMote(p.loser) ? `<div class="card bt-power off"><div><b>${esc(p.loser)} ahora es «${esc(p.body)}»</b><span>Durante una semana, por orden de ${esc(p.winner)}.</span></div></div>` : "";
}

const POWERS = {
  mote: { t: "Poner un mote", d: (l) => `${l} lo llevará junto a su nombre una semana.`, f: "Mote", ph: "El Sofá Humano", max: 20 },
  reto: { t: "Elegir el reto", d: () => "Será el reto de todos la semana que viene.", f: "Nombre del reto", ph: "Nadie baja de 4", max: 70 },
  sentencia: { t: "Dictar sentencia", d: (l) => `Una prueba para ${l}. Se queda fijada en el chat hasta que la cumpla.`, f: "Sentencia", ph: "10 burpees grabados para la story", max: 200 },
};
function openPower(kind = "mote") {
  const p = POWERS[kind], l = B().power.loser;
  openSheet(`<form id="powerForm" data-kind="${kind}"><h2 class="sheet-title">El poder del mes</h2>
    <div class="seg sm">${Object.entries({ mote: "Mote", reto: "Reto", sentencia: "Sentencia" }).map(([k, t]) => `<button type="button" class="${k === kind ? "active" : ""}" data-bt-pk="${k}">${t}</button>`).join("")}</div>
    <p class="muted small">${esc(p.d(l))}</p>
    <label class="field">${p.f} <input id="powerText" maxlength="${p.max}" placeholder="${esc(p.ph)}" autocomplete="off"></label>
    ${kind === "reto" ? '<label class="field">Entrenos que tiene que hacer cada uno <input id="powerTarget" type="number" inputmode="numeric" min="1" max="7" value="4"></label>' : ""}
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary">${p.t}</button></div>
    <p class="muted xs">Solo se usa una vez y se anuncia en el chat.</p><p class="error" id="powerError"></p></form>`, "tall");
}

export async function submitPower(e) {
  e.preventDefault();
  const btn = $("#powerForm .btn.primary");
  btn.disabled = true;
  try {
    await state.backend.usePower(state.me, state.token, e.target.dataset.kind, $("#powerText").value.trim(), Number($("#powerTarget")?.value) || 3);
    closeSheet();
    toast("Hecho. Ya está en el chat", "good");
    await loadBets(true);
    await app.refresh();
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#powerError").textContent = errText(err);
    btn.disabled = false;
  }
}

/* ---------------- Eventos (true si el clic era de aquí) ---------------- */
export function onBetsClick(t) {
  const q = (s) => t.closest(s);
  let b;
  if (onFutureClick(t, async () => { await loading; await loadBets(true); })) return true;
  if ((b = q("[data-bt-tab]"))) { tab = b.dataset.btTab; renderBets(); return true; }
  if ((b = q("[data-bt-leg]"))) { const k = b.dataset.btLeg; slip.has(k) ? slip.delete(k) : slip.add(k); renderBets(); return true; }
  if (q("[data-bt-slip]")) { openSlip(); return true; }
  if ((b = q("[data-bt-rm]"))) { slip.delete(b.dataset.btRm); renderBets(); slip.size ? openSlip() : closeSheet(); return true; }
  if ((b = q("[data-bt-mode]"))) { mode = b.dataset.btMode; openSlip(); return true; }
  if ((b = q("[data-bt-stake]"))) { $("#betStake").value = b.dataset.btStake === "all" ? Math.floor(me().balance / (combo() ? 1 : slip.size)) : b.dataset.btStake; slipWin(); return true; }
  if ((b = q("[data-bt-place]"))) { place(b); return true; }
  if ((b = q("[data-bt-cancel]"))) { act(b, () => state.backend.cancelBet(state.me, state.token, b.dataset.btCancel), "Apuesta retirada"); return true; }
  if ((b = q("[data-bt-g]"))) { guess[b.dataset.btG] += Number(b.dataset.d); renderBets(); return true; }
  if ((b = q("[data-bt-porra]"))) { act(b, () => state.backend.savePorra(state.me, state.token, guess), "Porra guardada"); return true; }
  if (q("[data-bt-power]")) { openPower(); return true; }
  if ((b = q("[data-bt-pk]"))) { openPower(b.dataset.btPk); return true; }
  if ((b = q("[data-bt-done]"))) { act(b, () => state.backend.finishPower(state.me, state.token), "Sentencia cumplida", true); return true; }
  if ((b = q("[data-bt-closed]"))) { slip.clear(); tab = "bet"; act(b, () => state.backend.toggleBetsClosed(state.me, state.token), isOpen() ? "Así se ve de miércoles a domingo" : "Apuestas abiertas otra vez"); return true; }
  if ((b = q("[data-bt-sim]"))) { slip.clear(); guess = null; tab = "table"; act(b, () => state.backend.simulateWeek(state.me, state.token), "Semana terminada y pagada", true); return true; }
  return false;
}

async function act(btn, fn, msg, all = false) {
  btn.disabled = true;
  try {
    await fn();
    await loading; await loadBets(true);
    if (all) await app.refresh();
    toast(msg, "good");
  } catch (err) { app.fail(err); btn.disabled = false; }
}
