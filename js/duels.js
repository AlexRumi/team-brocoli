/* ------------------------------------------------------------------ */
/*  DUELOS Y SEMANA LOCA. Las reglas y los pagos los aplica la base de   */
/*  datos (v30); aquí se enseña cómo va cada uno.                        */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, app, DEMO } from "./state.js";
import { $, BC, esc, plural, shortDay, addDays, mondayOf, todayStr, dowIndex, weekRange, joinNames, openDayOf } from "./util.js";
import { icon } from "./icons.js";
import { avatar, openSheet } from "./ui.js";
import { vhead } from "./ranking.js";
import { loadBets } from "./bets.js";
import { isOpen, opening, pay } from "./shop.js";
import { CRAZY, crazyPays, crazyLate, crazyNow, daysIn } from "./crazy.js";

const n = (x) => Number(x).toLocaleString("es-ES", { useGrouping: "always" });
const all = () => state.shop?.duels || [];
const mineOf = (d) => d.player === state.me || d.rival === state.me;
const other = (d) => (d.player === state.me ? d.rival : d.player);
const thisMon = () => mondayOf(todayStr());
// De lunes a martes se reta para esta semana; de miércoles a domingo, para la que viene
const nextWeek = () => (dowIndex(todayStr()) <= 1 ? thisMon() : addDays(thisMon(), 7));
const lastDay = (d) => addDays(d.week, 1);
const what = (d) => (d.stake ? `${n(d.stake)} ${BC}` : `«${esc(d.prize)}»`);
const live = (d) => ["sent", "on"].includes(d.status);
const waiting = (d) => d.status === "sent" && todayStr() <= lastDay(d);
const when = (w) => (w === thisMon() ? "Esta semana" : w > thisMon() ? "La semana que viene" : `Semana ${weekRange(w)}`);
let draft = { to: null, mode: "coins" };

/* ---------------- Inicio ---------------- */
export function duelCard() {
  if (!isOpen()) return "";
  return all().filter((d) => d.rival === state.me && waiting(d)).map((d) => `<div class="card nudge-in"><div class="ni-ic">⚔️</div><div class="ni-tx"><b>${esc(d.player)} te reta a un duelo</b>
    <span class="muted small">Gana quien entrene más días ${d.week === thisMon() ? "esta semana" : "la semana que viene"}. Os jugáis ${what(d)}.${early(d)} Tienes hasta el ${esc(shortDay(lastDay(d)))}.</span>
    <div class="row-btns">${answerBtns(d)}</div></div></div>`).join("");
}
// Si ya ha empezado la semana, cómo van: que nadie acepte a ciegas
const early = (d) => { const a = daysIn(d.player, d.week).length, b = daysIn(d.rival, d.week).length; return a || b ? ` Van ${a} a ${b}${a === b ? "" : a > b ? ` para ${esc(d.player)}` : ` para ${esc(d.rival)}`}.` : ""; };
const answerBtns = (d) => `<button class="btn primary sm" data-du="yes" data-id="${esc(d.id)}">${icon("check")} Aceptar</button><button class="btn ghost sm" data-du="no" data-id="${esc(d.id)}">Paso</button>`;

// Lo que tengo en juego esta semana, en una sola tarjeta
export function weekGames() {
  if (!isOpen()) return "";
  const c = crazyNow(), rows = all().filter((d) => d.status === "on" && d.week === thisMon() && mineOf(d)).map((d) => {
    const a = daysIn(state.me, d.week).length, b = daysIn(other(d), d.week).length;
    return `<button class="wg" data-go="duels"><span class="tile-ic">${icon("swords")}</span><span><b>Duelo con ${esc(other(d))}</b><small>${a === b ? "Empatados" : a > b ? "Vas ganando" : "Vas perdiendo"}. Os jugáis ${what(d)}</small></span><em>${a}–${b}</em></button>`;
  });
  if (c) { const x = crazyPays(c.rule, c.week)[state.me]; rows.unshift(`<button class="wg gold" data-go="crazy"><span class="tile-ic">${icon("dices")}</span><span><b>Semana loca: ${CRAZY[c.rule].t}</b><small>${CRAZY[c.rule].d}</small></span><em>${x ? `+${x}` : ""}</em></button>`); }
  return rows.length ? `<div class="card wgs">${rows.join("")}</div>` : "";
}

/* ---------------- Duelos ---------------- */
const closedCard = (txt) => `<div class="card center"><b>Abre el ${esc(opening())}</b><p class="muted small">${txt}</p></div>`;
const missing = (t, ic) => `${vhead(t, icon(ic, "green"), true)}<p class="muted center empty">Todavía no está disponible.</p>`;

function duelRow(d) {
  const ended = !live(d) && d.n1 !== null, a = ended ? d.n1 : daysIn(d.player, d.week).length, b = ended ? d.n2 : daysIn(d.rival, d.week).length;
  const score = d.status === "sent" || d.week > thisMon() || ["no", "out"].includes(d.status) ? "<em>vs</em>" : `<em>${a}–${b}</em>`;
  const face = (p) => `<span class="du-p ${d.winner && d.winner !== p ? "lost" : ""}">${avatar(p, 52)}<b>${esc(p)}</b></span>`;
  const st = {
    sent: waiting(d) ? (d.rival === state.me ? `Te toca. Hasta el ${esc(shortDay(lastDay(d)))}` : `Esperando a ${esc(d.rival)}. Hasta el ${esc(shortDay(lastDay(d)))}`) : "Nadie ha contestado a tiempo",
    on: d.week > thisMon() ? `Empieza el ${esc(shortDay(d.week))}` : addDays(d.week, 6) < todayStr() ? (addDays(d.week, 8) < todayStr() ? "Terminado. Esperando a que acabe un juicio de esa semana" : `Terminado. Se cierra a partir del ${esc(shortDay(addDays(d.week, 8)))}`) : a === b ? "Van empatados" : `Va ganando ${esc(a > b ? d.player : d.rival)}`,
    no: `${esc(d.rival)} dijo que no`, out: `${esc(d.rival)} no contestó`, tie: "Empate. No paga nadie", void: "Anulado: había alguien de vacaciones o lesionado",
    won: `Gana ${esc(d.winner)}${d.prize ? (d.paid_at ? ". Pagado" : `. ${esc(d.winner === d.player ? d.rival : d.player)} aún se lo debe`) : ""}`,
  }[d.status];
  const btns = d.rival === state.me && waiting(d) ? answerBtns(d) : d.player === state.me && waiting(d) ? `<button class="btn ghost sm" data-du="cancel" data-id="${esc(d.id)}">Retirarlo</button>`
    : d.status === "won" && d.prize && !d.paid_at && d.winner === state.me ? `<button class="btn primary sm" data-du="paid" data-id="${esc(d.id)}">${icon("check")} Ya me ha pagado</button>` : "";
  return `<div class="card du ${d.status}"><div class="du-top"><span>${esc(when(d.week))}</span><b>${what(d)}</b></div><div class="du-vs">${face(d.player)}${score}${face(d.rival)}</div><p class="du-st">${st}</p>${btns ? `<div class="row-btns">${btns}</div>` : ""}</div>`;
}

export function renderDuels() {
  const el = $("#view-duels");
  if (!state.shop?.duels) { el.innerHTML = missing("Duelos", "swords"); return; }
  loadBets();
  const open = isOpen(), l = open ? [...all()].sort((a, b) => mineOf(b) - mineOf(a)) : [], over = nextWeek() > CONFIG.SEASON_END;
  const debt = (d) => d.status === "won" && d.prize && !d.paid_at;
  const sec = (t, list) => (list.length ? `<h3 class="sec-h">${t}</h3>${list.map(duelRow).join("")}` : "");
  const past = l.filter((d) => !live(d) && !debt(d)).sort((a, b) => b.week.localeCompare(a.week)).slice(0, 12);
  el.innerHTML = `${vhead("Duelos", icon("swords", "green"), true, open ? `<span class="bt-bal"><b>${n(state.shop.balance)}</b> ${BC}</span>` : "")}
    ${open ? `<p class="muted small">${over ? "La temporada se acaba: ya no hay más duelos." : "Reta a otro. Gana quien entrene más días en la semana."}</p>${over ? "" : `<button class="btn primary wide" data-du="new">${icon("swords")} Retar a alguien</button>`}` : closedCard("Ese día empieza la temporada y podréis retaros.")}
    ${sec("Te toca contestar", l.filter((d) => d.rival === state.me && waiting(d)))}
    ${sec("En juego", l.filter((d) => d.status === "on").sort((a, b) => a.week.localeCompare(b.week) || mineOf(b) - mineOf(a)))}
    ${sec("Sin contestar", l.filter((d) => d.status === "sent" && d.rival !== state.me))}
    ${sec("Por pagar", l.filter(debt))}
    ${open && !over && !l.some(live) ? '<p class="muted center empty">Ahora mismo no hay ningún duelo. Qué paz. Qué aburrimiento.</p>' : ""}
    ${past.length ? `<h3 class="sec-h">Terminados</h3><div class="card du-past">${past.map(pastRow).join("")}</div>` : ""}
    <p class="muted xs du-help">Se reta de lunes a martes para esa semana y de miércoles a domingo para la siguiente. Hay hasta el martes a las 23:59 para aceptar. Si empatáis, no paga nadie. Se cierra el martes siguiente a las 12:00, sin juicios pendientes. No cuenta para los títulos ni para el poder del mes.</p>
    ${DEMO ? demoBox([["ask", "Que me reten"], ["yes", "Que acepten los míos"], ["end", "Terminar la semana"]]) : ""}`;
}
const pastRow = (d) => `<div>${avatar(d.player, 30)}${avatar(d.rival, 30)}<span>${d.n1 !== null ? `${esc(d.player)} ${d.n1}–${d.n2} ${esc(d.rival)}` : `${esc(d.player)} retó a ${esc(d.rival)}`}<small>${{ no: `${esc(d.rival)} dijo que no`, out: `${esc(d.rival)} no contestó`, tie: "Empate", void: "Anulado: alguien estaba de baja", won: `Gana ${esc(d.winner)}. ${what(d)}` }[d.status]}</small></span><time>${esc(weekRange(d.week))}</time></div>`;
const demoBox = (btns) => `<div class="card cr-demo"><b>Solo en la demo</b><div class="chips wrap" style="margin-top:10px">${btns.map(([k, t]) => `<button class="chip" data-du-demo="${k}">${t}</button>`).join("")}<button class="chip" data-shop-demo="closed">${isOpen() ? "Verlo antes del 4 de enero" : "Verlo abierto"}</button></div></div>`;

/* ---------------- Retar ---------------- */
function openNew() {
  const w = nextWeek(), busy = (p) => all().some((d) => d.week === w && !["no", "out"].includes(d.status) && mineOf(d) && other(d) === p);
  draft = { to: null, mode: "coins" };
  openSheet(`<form id="duelForm" class="sh-form"><h2 class="sheet-title">${icon("swords")} Retar a alguien</h2>
    <p class="muted small">${w === thisMon() ? "Vale para esta semana, contando lo que ya llevéis" : `Vale para la semana que viene, del ${esc(shortDay(w))} al ${esc(shortDay(addDays(w, 6)))}`}. Tiene hasta el martes para aceptar.</p>
    <div class="sh-who">${state.players.filter((p) => p.name !== state.me).map((p) => `<button type="button" data-du-to="${esc(p.name)}" ${busy(p.name) ? "disabled" : ""}>${avatar(p.name, 40)}<b>${esc(p.name)}</b>${busy(p.name) ? "<small>Ya tenéis uno</small>" : ""}</button>`).join("")}</div>
    <div class="seg sm" role="group" aria-label="Qué os jugáis"><button type="button" data-du-mode="coins">Brocoins</button><button type="button" data-du-mode="text">Otra cosa</button></div>
    <div id="duCoins"><label class="field">Brocoins cada uno <input id="duelStake" type="number" inputmode="numeric" min="10" max="500" step="1" value="100"></label><div class="chips wrap">${[50, 100, 200, 500].map((x) => `<button type="button" class="chip" data-du-stake="${x}">${x}</button>`).join("")}</div></div>
    <div id="duText" hidden><label class="field">Quien pierda paga <input id="duelPrize" maxlength="80" placeholder="Una caña y unas bravas" autocomplete="off"></label></div>
    <p class="sh-bill" id="duBill"></p>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary" disabled>Retar</button></div><p class="error" id="shopError"></p></form>`, "tall");
  onDuelInput();
}
const stakeNow = () => Math.floor(Number($("#duelStake")?.value) || 0);
export function onDuelInput() {
  if (!$("#duelForm")) return;
  const coins = draft.mode === "coins", s = stakeNow(), left = state.shop.balance - s;
  document.querySelectorAll("#duelForm [data-du-mode]").forEach((b) => { b.classList.toggle("active", b.dataset.duMode === draft.mode); b.setAttribute("aria-pressed", b.dataset.duMode === draft.mode); });
  document.querySelectorAll("#duelForm [data-du-to]").forEach((b) => b.classList.toggle("sel", b.dataset.duTo === draft.to));
  $("#duCoins").hidden = !coins; $("#duText").hidden = coins;
  $("#duBill").innerHTML = !coins ? "Quien gane marca aquí cuándo se lo han pagado." : s < 10 || s > 500 ? "De 10 a 500 brocoins." : left < 0 ? `Tienes <b>${n(state.shop.balance)}</b>. Te faltan ${n(-left)}.` : `Se apartan <b>${n(s)}</b> y te quedan <b>${n(left)}</b>. Si no acepta o empatáis, vuelven.`;
  $("#duelForm .btn.primary").disabled = !draft.to || (coins ? s < 10 || s > 500 || left < 0 : $("#duelPrize").value.trim().length < 3);
}
export async function submitDuel(e) {
  e.preventDefault();
  const coins = draft.mode === "coins";
  await pay($("#duelForm .btn.primary"), () => state.backend.duelNew(state.me, state.token, draft.to, coins ? stakeNow() : null, coins ? null : $("#duelPrize").value.trim()), "Retado. Ya está en el chat");
}

/* ---------------- Semana loca ---------------- */
export function renderCrazy() {
  const el = $("#view-crazy"), list = state.shop?.crazy;
  if (!list) { el.innerHTML = missing("Semana loca", "dices"); return; }
  const open = isOpen(), rows = open ? list.filter((c) => CRAZY[c.rule]) : [], now = rows.find((c) => c.week === thisMon() || !c.settled_at), old = rows.filter((c) => c !== now);
  el.innerHTML = `${vhead("Semana loca", icon("dices", "gold"), true)}
    ${!open ? closedCard("Las semanas locas llegan con la temporada.") : now ? nowCard(now) : todayStr() > CONFIG.SEASON_END ? `<div class="card center"><b>La temporada ha terminado</b><p class="muted small">Ya no hay más semanas locas.</p></div>` : `<div class="card center"><b>Esta semana no toca</b><p class="muted small">La próxima puede caer cualquier lunes. Se anuncia en el chat a las 9:00.</p></div>`}
    <p class="muted small">Cada 2, 3 o 4 semanas, por sorteo, hay una regla que da brocoins. Nadie sabe cuál ni cuándo hasta ese lunes. No cambia las faltas ni la cena.</p>
    <h3 class="sec-h">Lo que puede tocar</h3><div class="card cz-list">${Object.entries(CRAZY).map(([k, r]) => `<div class="${now?.rule === k ? "on" : ""}"><span class="tile-ic">${icon(r.ic)}</span><span><b>${r.t}</b><small>${r.d}.</small></span></div>`).join("")}</div>
    ${old.length ? `<h3 class="sec-h">Las anteriores</h3><div class="card cz-list">${old.slice(0, 12).map((c) => { const w = paidList(c.pays); return `<div><span class="tile-ic">${icon(CRAZY[c.rule].ic)}</span><span><b>${CRAZY[c.rule].t}</b><small>${esc(weekRange(c.week))}. ${w.length ? w.map(([p, a]) => `${esc(p)} ${n(a)}`).join(", ") : "No cobró nadie"}.</small></span></div>`; }).join("")}</div>` : ""}
    ${DEMO ? demoBox([["rule", "Ver otra regla"], ["pay", "Terminar la semana"]]) : ""}`;
}
const paidList = (p) => Object.entries(p || {}).filter(([, a]) => a).sort((a, b) => b[1] - a[1]);
function nowCard(c) {
  const r = CRAZY[c.rule], p = c.settled_at ? c.pays : crazyPays(c.rule, c.week), end = addDays(c.week, 6), closed = openDayOf(new Date().toISOString()) > end;
  const rows = state.players.map((x) => [x.name, p[x.name] || 0]).sort((a, b) => b[1] - a[1]), late = c.rule === "todos" ? crazyLate(c.week) : [];
  return `<div class="card cz-now"><div class="cz-h"><span class="tile-ic">${icon(r.ic)}</span><div><small>Semana ${esc(weekRange(c.week))}</small><h2>${r.t}</h2></div></div><p>${r.d}.</p>
    ${rows.map(([x, a]) => `<div class="lv-row" data-profile="${esc(x)}">${avatar(x, 34)}<div><b>${esc(x)}</b><small>${esc(plural(daysIn(x, c.week).length, "entreno", "entrenos"))}</small></div><em class="${a ? "ok" : ""}">${a ? `+${n(a)}` : 0}</em></div>`).join("")}
    <p class="muted small">${c.settled_at ? "Pagada." : closed ? (addDays(c.week, 8) < todayStr() ? "Terminada. Se paga cuando acabe un juicio de esa semana." : `Terminada. Se paga a partir del ${esc(shortDay(addDays(c.week, 8)))}.`) : late.length ? `${late.length === 1 ? "Falta" : "Faltan"} por cumplir ${esc(joinNames(late))}.` : `Vale hasta el ${esc(shortDay(end))}. Se paga el martes siguiente.`}</p></div>`;
}

/* ---------------- Eventos (true si el clic era de aquí) ---------------- */
export function onDuelClick(q) {
  let b;
  if ((b = q("[data-du-to]"))) { draft.to = b.dataset.duTo; onDuelInput(); return true; }
  if ((b = q("[data-du-mode]"))) { draft.mode = b.dataset.duMode; onDuelInput(); return true; }
  if ((b = q("[data-du-stake]"))) { $("#duelStake").value = b.dataset.duStake; onDuelInput(); return true; }
  if ((b = q("[data-du-demo]"))) { const k = b.dataset.duDemo; pay(b, () => state.backend.duelDemo(state.me, state.token, k), { ask: "Te han retado. También sale en Inicio", yes: "Han aceptado", end: "Terminado y pagado", rule: "Ahora toca otra", pay: "Terminada y pagada" }[k]); return true; }
  if (!(b = q("[data-du]"))) return false;
  const k = b.dataset.du, id = b.dataset.id, be = state.backend, d = all().find((x) => x.id === id);
  if (k === "new") { if (isOpen()) openNew(); return true; }
  if (!d) return true;
  // Un segundo toque para confirmar: hay algo en juego
  if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "¿Seguro?"; return true; }
  const [fn, msg] = { yes: [() => be.duelAnswer(state.me, state.token, id, true), "Aceptado. A entrenar"], no: [() => be.duelAnswer(state.me, state.token, id, false), "Rechazado. Ya está en el chat"],
    cancel: [() => be.duelCancel(state.me, state.token, id), "Retirado"], paid: [() => be.duelPaid(state.me, state.token, id), "Deuda saldada"] }[k];
  pay(b, fn, msg);
  return true;
}
