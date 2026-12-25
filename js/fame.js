/* ------------------------------------------------------------------ */
/*  SALÓN DE LA FAMA (y de la vergüenza) y LA CENA                      */
/*  Todo sale de los entrenos y las faltas: no guarda nada nuevo.       */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, app } from "./state.js";
import { $, $$, toast, errText, esc, plural, joinNames, todayStr, addDays, addMonths, daysBetween, monthName, shortDay, mondayOf } from "./util.js";
import { icon } from "./icons.js";
import { avatar, openSheet, closeSheet } from "./ui.js";
import { vhead } from "./ranking.js";
import { dinnerCut, dinnerDone, groupStreak, monthRanking, trialVerdict, verdict } from "./stats.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const faces = (who, size = 34) => `<span class="fm-av">${who.map((n) => avatar(n, size)).join("")}</span>`;

/* ---------------- Salón ---------------- */
function monthResult(ym) {
  const rows = monthRanking(ym);
  const best = Math.max(0, ...rows.map((r) => r.n)), worst = Math.max(0, ...rows.map((r) => r.faltas));
  return { ym, best, worst, top: best ? rows.filter((r) => r.n === best).map((r) => r.name) : [], bad: worst ? rows.filter((r) => r.faltas === worst).map((r) => r.name) : [] };
}
export function renderFame() {
  const today = todayStr(), first = CONFIG.SEASON_START.slice(0, 7), last = CONFIG.SEASON_END.slice(0, 7);
  const closed = [];
  // Las faltas de un mes son las de las semanas que terminan en él. Se cierra el día 2: el último día se puede subir hasta las 2:00
  const running = addDays(today, -1).slice(0, 7);
  for (let ym = first; ym < running && ym <= last; ym = addMonths(ym, 1)) closed.push(monthResult(ym));
  const cur = today >= CONFIG.SEASON_START && running <= last ? monthResult(running < first ? first : running) : null;
  const block = (r, live) => `<div class="card fm-m ${live ? "live" : ""}"><div class="card-h"><h2>${esc(cap(monthName(r.ym)))}</h2><span class="muted xs">${live ? "en juego" : r.ym.slice(0, 4)}</span></div>
    <div class="fm-row good">${r.top.length ? faces(r.top) : '<span class="fm-no">🛋️</span>'}<div><small>${live ? "Va para la fama" : "Fama"}</small><b>${r.top.length ? esc(joinNames(r.top)) : "Nadie"}</b></div><span class="fm-n">${r.top.length ? esc(plural(r.best, "entreno", "entrenos")) : "ni un entreno"}</span></div>
    <div class="fm-row bad">${r.bad.length ? faces(r.bad) : '<span class="fm-no">🥦</span>'}<div><small>${live ? "Va para la vergüenza" : "Vergüenza"}</small><b>${r.bad.length ? esc(joinNames(r.bad)) : "Nadie"}</b></div><span class="fm-n">${r.bad.length ? esc(plural(r.worst, "falta", "faltas")) : "ni una falta"}</span></div></div>`;
  const tally = state.players.map((p) => ({ p: p.name, top: closed.filter((r) => r.top.includes(p.name)).length, bad: closed.filter((r) => r.bad.includes(p.name)).length }))
    .sort((a, b) => b.top - a.top || a.bad - b.bad || a.p.localeCompare(b.p));
  $("#view-fame").innerHTML = `${vhead("Salón de la fama", icon("crown", "gold"), true)}
    <p class="muted small fm-intro">Y de la vergüenza. Cada mes entran el que más ha ido y el que más ha faltado. De aquí no se sale.</p>
    ${cur ? block(cur, true) : ""}
    ${closed.length ? `<div class="card"><div class="card-h"><h2>Vitrina</h2><span class="muted xs">${plural(closed.length, "mes cerrado", "meses cerrados")}</span></div>
      <table class="ct-t"><thead><tr><th></th><th>Fama</th><th>Vergüenza</th></tr></thead><tbody>${tally.map((r) => `<tr data-profile="${esc(r.p)}"><th>${avatar(r.p, 28)}${esc(r.p)}</th><td>${r.top}</td><td class="${r.bad ? "bad" : ""}">${r.bad}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${recordsCard(closed, cur)}
    ${closed.length ? `<h3 class="sec-h">Mes a mes</h3>${closed.reverse().map((r) => block(r)).join("")}`
      : `<p class="muted small center">${today < CONFIG.SEASON_START ? `La temporada empieza el ${esc(shortDay(CONFIG.SEASON_START))}. ` : ""}El primer nombre se graba al cerrar ${esc(monthName(first))}.</p>`}`;
}
function recordsCard(closed, cur) {
  const out = [], today = todayStr();
  if (today < CONFIG.SEASON_START) return "";
  const rec = (good, t, list, unit, extra) => {
    const best = Math.max(0, ...list.map((x) => x.v));
    if (!best) return;
    const hit = list.filter((x) => x.v === best), who = [...new Set(hit.map((x) => x.p))];
    out.push(`<div class="fm-row ${good ? "good" : "bad"}">${faces(who, 30)}<div><small>${t}</small><b>${esc(joinNames(who))}</b></div><span class="fm-n">${esc(unit(best))}${extra && hit.length === 1 && hit[0].at ? `<small>${esc(extra(hit[0].at))}</small>` : ""}</span></div>`);
  };
  const st = state.stats.stats, ent = (n) => plural(n, "entreno", "entrenos"), fal = (n) => plural(n, "falta", "faltas");
  const week = (d) => `semana del ${shortDay(d)}`;
  rec(true, "Más entrenos en una semana", st.flatMap((s) => { const w = {}; for (const d of s.allDays) if (d >= CONFIG.SEASON_START) w[mondayOf(d)] = (w[mondayOf(d)] || 0) + 1; return Object.entries(w).map(([at, v]) => ({ p: s.name, v, at })); }), ent, week);
  rec(true, "Más entrenos en un mes", [...closed, ...(cur ? [cur] : [])].flatMap((r) => r.top.map((p) => ({ p, v: r.best, at: r.ym }))), ent, monthName);
  rec(true, "Mejor racha", st.map((s) => ({ p: s.name, v: s.bestStreak })), (n) => plural(n, "semana", "semanas"));
  rec(false, "Más faltas en una semana", st.flatMap((s) => s.weeks.map((w) => ({ p: s.name, v: w.missing, at: w.w }))), fal, week);
  const g = groupStreak();
  if (g.best) out.push(`<div class="fm-row good">${faces(state.players.map((p) => p.name).slice(0, 5), 24)}<div><small>Racha del grupo</small><b>Todos</b></div><span class="fm-n">${plural(g.best, "semana", "semanas")}</span></div>`);
  rec(false, "Más semanas del grupo estropeadas", Object.entries(g.breaks).map(([p, v]) => ({ p, v })), (n) => plural(n, "semana", "semanas"));
  rec(false, "Más juicios perdidos", state.players.map((p) => ({ p: p.name, v: state.trials.filter((t) => t.player === p.name && trialVerdict(t).status === "guilty").length + state.excuses.filter((e) => e.player === p.name && verdict(e).status === "rejected").length })), (n) => plural(n, "juicio", "juicios"));
  return out.length ? `<div class="card"><div class="card-h"><h2>Récords del año</h2></div>${out.join("")}</div>` : "";
}

/* ---------------- La cena ---------------- */
// Reparto del reglamento, en céntimos para que siempre cuadre: { nombre: céntimos }
export function dinnerSplit(cents, names, losers) {
  const share = (total, who) => { const base = Math.floor(total / who.length), rest = total - base * who.length; return who.map((n, i) => [n, base + (i < rest ? 1 : 0)]); };
  if (!losers.length || losers.length === names.length) return Object.fromEntries(share(cents, names));
  const rest = names.filter((n) => !losers.includes(n));
  const out = Object.fromEntries(names.map((n) => [n, 0]));
  if (losers.length === 1) {
    const half = Math.ceil(cents / 2);
    out[losers[0]] = half;
    Object.assign(out, Object.fromEntries(share(cents - half, rest)));
  } else Object.assign(out, Object.fromEntries(share(cents, losers)));
  return out;
}
let bill = "";
const euro = (c) => (c / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const parseBill = () => { const n = Number(bill.trim().replace(/\s|€/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")); return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 100) : 0; };
const table = () => state.stats.stats.slice().sort((a, b) => b.dinF - a.dinF || a.name.localeCompare(b.name));
const longDay = (d) => { const t = new Date(d + "T12:00:00Z").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", ""); return t[0].toUpperCase() + t.slice(1); };
const isAdmin = () => !!state.players.find((p) => p.name === state.me)?.admin;
function dateCard(today) {
  const d = state.dinner;
  if (d === undefined) return ""; // falta la migración v31
  const left = d && daysBetween(today, d), cut = dinnerCut();
  const btn = isAdmin() ? `<button class="btn ghost sm" data-dinner-edit>${icon("calendar")} ${d ? "Cambiar la fecha" : "Poner fecha"}</button>` : "";
  return `<div class="card dn-date"><span class="tile-ic">${icon("calendar")}</span><div><b>${d ? esc(longDay(d)) : "Fecha por decidir"}</b>
    <small>${!d ? "La cena de Navidad, en diciembre." : left > 1 ? `Faltan ${left} días.` : left === 1 ? "Es mañana." : left === 0 ? "Es hoy. A comer." : "Ya fue."}${d && cut < CONFIG.SEASON_END ? ` Cuentan las semanas cerradas hasta el ${esc(shortDay(cut))}.` : ""}</small></div>${btn}</div>`;
}
export function openDinnerDate() {
  const y = Number(CONFIG.SEASON_END.slice(0, 4));
  openSheet(`<form id="dinnerForm"><h2 class="sheet-title">${icon("calendar")} Fecha de la cena</h2>
    <p class="muted small">La ven todos y sale en el chat. Si es antes de acabar la última temporada, paga quien vaya primero ese día.</p>
    <label class="field">Día <input type="date" id="dinnerDay" required min="${y}-12-01" max="${y + 1}-01-31" value="${state.dinner || `${y}-12-30`}"></label>
    ${state.dinner ? `<button type="button" class="btn ghost wide" data-dinner-clear>${icon("x")} Dejarla por decidir</button>` : ""}
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary">Guardar</button></div><p class="error" id="dinnerError"></p></form>`);
}
export async function saveDinner(clear = false) {
  const day = clear ? null : $("#dinnerDay").value, btns = $$("#dinnerForm button");
  btns.forEach((b) => (b.disabled = true));
  try {
    await state.backend.setDinner(state.me, state.token, day);
    closeSheet();
    toast(day ? "Fecha guardada. Ya está en el chat" : "Fecha quitada", "good");
    await app.refresh();
  } catch (err) {
    if (err.auth) return app.fail(err);
    if (!$("#dinnerForm")) return app.fail(err); // se ha guardado, pero no se ha podido actualizar
    $("#dinnerError").textContent = errText(err);
    btns.forEach((b) => (b.disabled = false));
  }
}
export function renderDinner() {
  const today = todayStr(), rows = table(), losers = state.stats.dinnerWho, all = losers.length === rows.length;
  const over = dinnerDone();
  const equal = !losers.length || all;
  const head = equal ? { cls: "", ic: "🍽️", t: "A partes iguales", d: !losers.length ? (today < CONFIG.SEASON_START ? "La temporada no ha empezado: nadie tiene faltas." : "Nadie tiene faltas. Sospechoso.") : "Empatáis todos a faltas. Qué bonito es el grupo." }
    : losers.length === 1 ? { cls: "bad", t: joinNames(losers), d: `Fucking Loser máximo. Paga la mitad de la cena. La otra mitad, entre los otros ${rows.length - 1}.` }
      : { cls: "bad", t: joinNames(losers), d: losers.length === 2 ? "Empatados: cada uno paga la mitad de la cena." : "Empatados: pagan la cena entera entre ellos." };
  $("#view-dinner").innerHTML = `${vhead("La cena", icon("utensils", "gold"), true)}
    <div class="card dn-top ${head.cls}"><span class="muted xs">${over ? "Cuentas cerradas" : "Si la cena fuera hoy"}</span>
      ${equal ? `<span class="dn-ic">${head.ic}</span>` : faces(losers, 64)}<b>${esc(head.t)}</b><p>${esc(head.d)}</p>
      <span class="count-pill">${over ? "Ya no cambia" : `Las cuentas se cierran el ${esc(shortDay(dinnerCut()))} de ${dinnerCut().slice(0, 4)}`}</span></div>
    ${dateCard(today)}
    <div class="card"><div class="card-h"><h2>¿Cuánto paga cada uno?</h2></div>
      <label class="field">Total de la cuenta (€)<input id="dinnerBill" inputmode="decimal" autocomplete="off" maxlength="10" placeholder="Ej.: 180" value="${esc(bill)}"></label>
      <div id="dinnerOut"></div><p class="muted xs">Solo es una calculadora: no se guarda ni lo ve nadie más.</p></div>
    <p class="muted small center">Es la cena de Navidad. La decide la media de faltas de las <button class="link" data-go="seasons">tres temporadas</button>.</p>
    <p class="muted small center">Sin presupuesto máximo. Está en las normas. <button class="link" data-go="rules">Ver normas</button></p>`;
  paintBill();
}
function paintBill() {
  const cents = parseBill(), rows = table(), split = dinnerSplit(cents, rows.map((r) => r.name), state.stats.dinnerWho);
  $("#dinnerOut").innerHTML = rows.map((r) => `<div class="fm-row ${state.stats.dinnerWho.includes(r.name) && state.stats.dinnerWho.length < rows.length ? "bad" : ""}">${avatar(r.name, 32)}<div><b>${esc(r.name)}</b><small>${plural(r.dinF, "falta", "faltas")} en el año</small></div><span class="fm-n">${cents ? euro(split[r.name]) : "–"}</span></div>`).join("");
}
export function onBill(v) { bill = v; paintBill(); }
