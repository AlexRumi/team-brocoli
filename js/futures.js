/* ------------------------------------------------------------------ */
/*  APUESTAS A FUTURO: del año y de cada mes                           */
/*  Las cuotas y los pagos los calcula la base de datos (v24).          */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, app, DEMO } from "./state.js";
import { $, BC, esc, plural, joinNames, shortDay, addDays, monthName, dayOfTs, toast, errText } from "./util.js";
import { icon } from "./icons.js";
import { avatar, openSheet, closeSheet } from "./ui.js";
import { monthRanking } from "./stats.js";

const pts = (n) => `${Number(n).toLocaleString("es-ES", { useGrouping: "always" })}`;
const od = (n) => Number(n).toFixed(2).replace(".", ",");
const isYear = (p) => p.length === 4;
const F = () => state.bets.futures;
const nameOf = (p) => (isYear(p) ? "El año" : monthName(p)[0].toUpperCase() + monthName(p).slice(1));
const KINDS = {
  rey: { t: (y) => (y ? "Rey del Gym" : "¿Quién irá más?"), s: "quien más entrenos sume", say: (a) => `${a} es quien más entrena` },
  loser: { t: (y) => (y ? "Fucking Loser" : "¿Quién faltará más?"), s: "quien más faltas acumule", say: (a) => `${a} es quien más falta` },
  racha: { t: () => "Mejor racha", s: "más semanas seguidas cumpliendo", say: (a) => `${a} hace la mejor racha` },
  fantasma: { t: () => "El Fantasma", s: "más excusas rechazadas y planes cancelados", say: (a) => `${a} es El Fantasma` },
  total: { t: () => "Entre todos", s: "entrenos del grupo en todo el año", say: (_, l) => `El grupo hace más de ${l} entrenos` },
};
const label = (b) => KINDS[b.kind].say(b.a, b.line && pts(b.line));

// Cómo va cada uno ahora mismo: { nombre: número }
function standing(kind, period) {
  const year = isYear(period), st = state.stats.stats;
  if (kind === "racha") return Object.fromEntries(st.map((s) => [s.name, s.bestStreak]));
  if (kind === "fantasma") return Object.fromEntries(st.map((s) => [s.name, s.cancels]));
  if (year) return Object.fromEntries(st.map((s) => [s.name, kind === "loser" ? s.faltas : s.total]));
  return Object.fromEntries(monthRanking(period).map((r) => [r.name, kind === "loser" ? r.faltas : r.n]));
}
const UNIT = { rey: ["entreno", "entrenos"], loser: ["falta", "faltas"], racha: ["semana", "semanas"], fantasma: ["espantada", "espantadas"] };
function progress(b) {
  if (b.kind === "total") return `Van ${pts(Object.values(standing("rey", b.period)).reduce((a, n) => a + n, 0))}`;
  const now = standing(b.kind, b.period), best = Math.max(0, ...Object.values(now)), top = Object.keys(now).filter((n) => now[n] === best);
  if (!best) return "Aún no hay nada";
  return `${b.a} lleva ${plural(now[b.a] ?? 0, ...UNIT[b.kind])}${top.includes(b.a) ? (top.length > 1 ? " · empatado en cabeza" : " · va primero") : ` · va primero ${joinNames(top)}, con ${best}`}`;
}

/* ---------------- Pestaña ---------------- */
export function futureTab() {
  const f = F(), open = f.periods.filter((p) => !p.settled_at && Date.parse(p.closes_at) > Date.now()).sort((a, b) => b.period.length - a.period.length); // primero el mes
  const mine = f.bets.filter((b) => b.player === state.me), rest = f.bets.filter((b) => b.player !== state.me && b.status === "open");
  const live = mine.filter((b) => b.status === "open"), past = mine.filter((b) => b.status !== "open");
  return `<p class="muted small ft-intro">Para mirar lejos: el mes o el año entero, con las tres temporadas. Los brocoins se quedan apostados hasta que se paga o la cierras.</p>
    ${live.length ? `<h3 class="sec-h">Tus apuestas a futuro · ${pts(live.reduce((a, b) => a + b.stake, 0))} en juego</h3>${live.map(ticket).join("")}` : ""}
    ${open.map(periodCard).join("") || `<p class="muted center empty">${f.periods.length ? "Ahora no hay ninguna abierta. Las del mes que viene abren el día 1." : `Abren el ${esc(shortDay(CONFIG.SEASON_START))}, con la temporada.`}</p>`}
    ${rest.length ? `<details class="card fold" id="ftRest" ${$("#ftRest")?.open ? "open" : ""}><summary><h2>Las de los demás (${rest.length})</h2>${icon("chevron")}</summary>${rest.map(ticket).join("")}</details>` : ""}
    ${past.length ? `<h3 class="sec-h">Ya pagadas</h3>${past.map(ticket).join("")}` : ""}
    <p class="muted xs">Las cuotas cambian cada noche, pero tú conservas la que cogiste. El Cash Out cierra la apuesta antes de tiempo, hasta una semana antes del final. Si empatan, ganan todos los empatados. No cuentan para los títulos ni para el poder del mes.</p>
    ${DEMO ? '<button class="btn ghost wide" data-ft-sim>Simular el final del mes (solo demo)</button>' : ""}`;
}
function periodCard(p) {
  const y = isYear(p.period), odds = F().odds.filter((o) => o.period === p.period);
  if (!odds.length) return `<div class="card"><h2>${nameOf(p.period)}</h2><p class="muted small">Calculando las cuotas. Vuelve en unos minutos.</p></div>`;
  const last = addDays(dayOfTs(p.closes_at), -1);
  const block = (k) => {
    const list = odds.filter((o) => o.kind === k).sort((a, b) => a.odds - b.odds);
    return list.length ? `<div class="ft-k"><b>${KINDS[k].t(y)}</b><span class="muted xs">${KINDS[k].s}</span></div>
      <div class="odds three">${list.map((o) => `<button class="odd" data-ft="${esc(JSON.stringify([p.period, k, o.a, o.line]))}" ${o.a === state.me ? "disabled" : ""}><span>${k === "total" ? `Más de ${pts(o.line)}` : esc(o.a === state.me ? "Tú" : o.a)}</span><b>${od(o.odds)}</b></button>`).join("")}</div>` : "";
  };
  return `<div class="card"><div class="card-h"><h2>${nameOf(p.period)}</h2><span class="muted xs">${DEMO ? "abierta" : `hasta el ${esc(shortDay(last))}`}</span></div>${Object.keys(KINDS).map(block).join("")}</div>`;
}
// Botón bloqueado: en las semanales, y en estas la última semana
export const NO_CASH = `<button class="btn ghost wide cash-out" disabled>${icon("lock")} Cash Out no disponible</button>`;
const signed = (n) => `${n < 0 ? "−" : "+"}${pts(Math.abs(n))}`;
function ticket(b) {
  const st = { open: "En juego", won: `+${pts(b.payout - b.stake)}`, lost: `−${pts(b.stake)}`, void: "Devuelta", cash: `Cash Out ${signed(b.payout - b.stake)}` }[b.status];
  const undo = b.player === state.me && b.status === "open" && Date.now() - Date.parse(b.created_at) < 600000;
  return `<div class="card tk ${b.status}"><div class="tk-h">${b.player === state.me ? "" : avatar(b.player, 26)}<b>${b.player === state.me ? nameOf(b.period) : `${esc(b.player)} · ${nameOf(b.period)}`}</b><span class="tk-st">${st}</span></div>
    <div class="tk-leg ${b.status === "open" ? "" : b.status}"><i>${b.status === "won" ? icon("check") : b.status === "lost" ? icon("x") : ""}</i><span>${esc(label(b))}${b.status === "open" ? `<small>${esc(progress(b))}</small>` : ""}</span><b>${od(b.odds)}</b></div>
    <div class="tk-f"><span>${pts(b.stake)} ${BC} a ${od(b.odds)}${b.status === "open" ? ` · cobras ${pts(Math.round(b.stake * b.odds))}` : ""}</span>${undo ? `<button class="link danger" data-ft-cancel="${esc(b.id)}">Retirar</button>` : ""}</div>
    ${b.player !== state.me || b.status !== "open" || undo ? "" : b.cash ? `<button class="btn ghost wide cash-out ${b.cash >= b.stake ? "up" : "down"}" data-ft-cash="${esc(b.id)}"><span>Cash Out</span><b>${pts(b.cash)} ${BC}</b></button>` : NO_CASH}</div>`;
}

/* ---------------- Boleto ---------------- */
let pick = null, stake = 50;
const MAX = 500;
const balance = () => state.bets.table.find((t) => t.player === state.me)?.balance || 0;
function openPick() {
  const p = F().periods.find((x) => x.period === pick.period);
  openSheet(`<h2 class="sheet-title">Apuesta a futuro</h2>
    <div class="slip-legs"><div><span>${esc(label(pick))}<small class="muted ft-when">${nameOf(pick.period)} · se paga a partir del ${esc(shortDay(addDays(p.ends, 2)))}${isYear(pick.period) ? ` de ${p.ends.slice(0, 4)}` : ""}</small></span><b>${od(pick.odds)}</b></div></div>
    <label class="field">Brocoins (de 10 a ${MAX}) <input id="futStake" type="number" inputmode="numeric" min="10" max="${MAX}" step="1" value="${stake}"></label>
    <div class="chips wrap">${[20, 50, 100, 250, 500].map((n) => `<button type="button" class="chip" data-ft-stake="${n}">${n}</button>`).join("")}</div>
    <p class="slip-win" id="futWin"></p>
    <p class="muted xs">Tienes 10 minutos para retirarla. Después tendrás el Cash Out, que puede dar más o menos de lo que pusiste.</p>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button type="button" class="btn primary" data-ft-place>Apostar</button></div>
    <p class="error" id="futError"></p>`, "tall");
  futWin();
}
export function futWin() {
  stake = Math.floor(Number($("#futStake")?.value) || 0);
  $("#futWin").innerHTML = stake > MAX ? `Como mucho, ${MAX} brocoins en cada una.` : `Te juegas <b>${pts(stake)}</b> de ${pts(balance())}. Si aciertas, cobras <b class="ok">${pts(Math.round(stake * pick.odds))}</b>.`;
  $("[data-ft-place]").disabled = stake < 10 || stake > MAX || stake > balance();
}

// Cerrar antes de tiempo: se cobra ya, ganando o perdiendo
function openCash(b) {
  const d = b.cash - b.stake;
  openSheet(`<h2 class="sheet-title">Cash Out</h2>
    <div class="slip-legs"><div><span>${esc(label(b))}<small class="muted ft-when">${nameOf(b.period)} · ${esc(progress(b))}</small></span><b>${od(b.odds)}</b></div></div>
    <div class="ft-two"><div class="${d >= 0 ? "up" : "down"}"><small>${d >= 0 ? "Si cierras, cobras" : "Si cierras, recuperas"}</small><b>${pts(b.cash)}</b><span>${d >= 0 ? `pusiste ${pts(b.stake)}: ganas ${pts(d)}` : `pusiste ${pts(b.stake)}: pierdes ${pts(-d)}`}</span></div>
      <div><small>Si esperas y aciertas</small><b>${pts(Math.round(b.stake * b.odds))}</b><span>si fallas, nada</span></div></div>
    <p class="muted xs">El precio cambia cada noche, según cómo vaya cada uno. Una vez cerrada, no hay vuelta atrás.</p>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Seguir en juego</button><button type="button" class="btn primary" data-ft-cashok="${esc(b.id)}">${d >= 0 ? "Cobrar" : "Recuperar"} ${pts(b.cash)}</button></div>
    <p class="error" id="futError"></p>`);
}

// true si el clic era de aquí. reload: vuelve a pedir las apuestas
export function onFutureClick(t, reload) {
  const q = (s) => t.closest(s);
  const run = async (btn, fn, msg, close) => {
    btn.disabled = true;
    try { await fn(); if (close) closeSheet(); await reload(); toast(msg, "good"); }
    catch (err) {
      if (err.auth || !close) { app.fail(err); btn.disabled = false; return; }
      if ($("#futError")) $("#futError").textContent = errText(err);
      btn.disabled = false;
      reload().catch(() => {});
    }
  };
  let b;
  if ((b = q("[data-ft]"))) {
    const [period, kind, a, line] = JSON.parse(b.dataset.ft);
    pick = F().odds.find((o) => o.period === period && o.kind === kind && o.a === a && o.line === line);
    if (pick) openPick();
    return true;
  }
  if ((b = q("[data-ft-stake]"))) { $("#futStake").value = b.dataset.ftStake; futWin(); return true; }
  if ((b = q("[data-ft-place]"))) { run(b, () => state.backend.placeFuture(state.me, state.token, pick, stake), "Apuesta hecha. Paciencia", true); return true; }
  if ((b = q("[data-ft-cash]"))) { const x = F().bets.find((y) => y.id === b.dataset.ftCash); if (x?.cash) openCash(x); return true; }
  if ((b = q("[data-ft-cashok]"))) { const x = F().bets.find((y) => y.id === b.dataset.ftCashok); if (x) run(b, () => state.backend.cashFuture(state.me, state.token, x.id, x.cash), `Cash Out hecho: cobras ${pts(x.cash)}`, true); return true; }
  if ((b = q("[data-ft-cancel]"))) { run(b, () => state.backend.cancelFuture(state.me, state.token, b.dataset.ftCancel), "Apuesta retirada"); return true; }
  if ((b = q("[data-ft-sim]"))) { run(b, async () => { await state.backend.simulateMonth(state.me, state.token); await app.refresh(); }, "Mes terminado y pagado"); return true; }
  return false;
}
