/* ------------------------------------------------------------------ */
/*  TEMPORADAS: tres al año, y la general, que decide la cena.          */
/*  Todo sale de los entrenos y las faltas: no guarda nada nuevo.       */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, DEMO } from "./state.js";
import { $, esc, plural, joinNames, todayStr, daysBetween, shortDay, niceDay, firstOpenDay } from "./util.js";
import { icon } from "./icons.js";
import { avatar } from "./ui.js";
import { vhead } from "./ranking.js";
import { SEASONS, seasonName, seasonRanking, generalRanking, dinnerCut, dinnerDone, fmtAvg, trialVerdict, verdict } from "./stats.js";

const faces = (who, size = 34) => `<span class="fm-av">${who.map((n) => avatar(n, size)).join("")}</span>`;
const isClosed = (s) => s.to < firstOpenDay();
const year = CONFIG.SEASON_END.slice(0, 4);
// Un juicio abierto de esos días todavía puede cambiar el resultado
const onTrial = (s) => state.trials.some((t) => t.day >= s.from && t.day <= s.to && trialVerdict(t).status === "pending")
  || state.excuses.some((e) => e.day <= s.to && (e.day_end || e.day) >= s.from && verdict(e).status === "pending");

function result(s) {
  const rows = seasonRanking(s), best = Math.max(0, ...rows.map((r) => r.n)), worst = Math.max(0, ...rows.map((r) => r.faltas));
  return { rows, best, worst, top: best ? rows.filter((r) => r.n === best).map((r) => r.name) : [], bad: worst ? rows.filter((r) => r.faltas === worst).map((r) => r.name) : [] };
}
function block(s) {
  const r = result(s), live = !isClosed(s);
  return `<div class="card fm-m ${live ? "live" : ""}"><div class="card-h"><h2>${seasonName(s)}</h2><span class="muted xs">${live ? "en juego" : `${esc(shortDay(s.from))} – ${esc(shortDay(s.to))}`}</span></div>
    ${live ? `<p class="muted small">${todayStr() > s.to ? "Se cierra a las 2:00." : `Quedan ${plural(daysBetween(todayStr(), s.to), "día", "días")}: hasta el ${esc(shortDay(s.to))}.`}</p>` : ""}
    <div class="fm-row good">${r.top.length ? faces(r.top) : '<span class="fm-no">🛋️</span>'}<div><small>${live ? "Va de Rey del Gym" : "Rey del Gym"}</small><b>${r.top.length ? esc(joinNames(r.top)) : "Nadie"}</b></div><span class="fm-n">${r.top.length ? esc(plural(r.best, "entreno", "entrenos")) : "ni un entreno"}</span></div>
    <div class="fm-row bad">${r.bad.length ? faces(r.bad) : '<span class="fm-no">🥦</span>'}<div><small>${live ? "Va de Fucking Loser" : "Fucking Loser"}</small><b>${r.bad.length ? esc(joinNames(r.bad)) : "Nadie"}</b></div><span class="fm-n">${r.bad.length ? esc(plural(r.worst, "falta", "faltas")) : "ni una falta"}</span></div>
    ${!live && onTrial(s) ? '<p class="muted xs">Hay un juicio abierto de esos días: puede cambiar.</p>' : ""}</div>`;
}

/* ---------------- Pantalla ---------------- */
let tab = "faltas";
export function renderSeasons() {
  const today = todayStr(), begun = SEASONS.filter((s) => s.from <= today), pre = !begun.length, over = dinnerDone(), early = state.dinner && dinnerCut() < CONFIG.SEASON_END;
  const g = generalRanking(), who = state.stats.dinnerWho, all = who.length === g.length, k = tab === "faltas" ? "faltas" : "n";
  const cols = SEASONS.map((s) => (s.from <= today ? Object.fromEntries(seasonRanking(s, dinnerCut()).map((r) => [r.name, r[k]])) : null));
  const rows = [...g].sort((a, b) => b[k] - a[k] || a.name.localeCompare(b.name)), max = Math.max(0, ...rows.map((r) => r[k]));
  const head = pre ? { ic: "🍽️", t: "Aún no hay ninguno", d: `La ${seasonName(SEASONS[0]).toLowerCase()} empieza el ${shortDay(SEASONS[0].from)}.` }
    : !who.length ? { ic: "🥦", t: "Nadie", d: "Ni una falta entre todos. Sospechoso." } : all ? { ic: "🍽️", t: "Empatáis todos", d: "La cena, a partes iguales." }
      : { t: joinNames(who), d: `${fmtAvg(g.find((r) => r.name === who[0]).avgF)} faltas de media${who.length > 1 ? " cada uno" : ""}. ${who.length === 1 ? "Paga la mitad de la cena de Navidad." : who.length === 2 ? "Cada uno paga la mitad de la cena de Navidad." : "Pagan entre ellos la cena de Navidad."}` };
  $("#view-seasons").innerHTML = `${vhead("Temporadas", icon("trophy", "gold"), true)}
    <p class="muted small">Tres al año. En cada una hay un Rey del Gym y un Fucking Loser, y las faltas vuelven a cero. La media de las tres decide el <b>Fucking Loser máximo</b>, que paga la mitad de la cena de Navidad.</p>
    <div class="card dn-top ${head.ic ? "" : "bad"}"><span class="muted xs">${over ? `Fucking Loser máximo de ${year}` : "Fucking Loser máximo, de momento"}</span>
      ${head.ic ? `<span class="dn-ic">${head.ic}</span>` : faces(who, 64)}<b>${esc(head.t)}</b><p>${esc(head.d)}</p>${state.dinner ? `<span class="count-pill">Cena: ${esc(niceDay(state.dinner))}</span>` : ""}
      <button class="btn ghost sm" data-go="dinner">${icon("utensils")} Ver la cena</button></div>
    <div class="card"><div class="card-h"><h2>General</h2><span class="muted xs">${begun.length > 1 ? `media de ${begun.length} temporadas` : year}</span></div>
      <div class="seg sm" role="group" aria-label="Qué ver">${[["faltas", "Faltas"], ["n", "Entrenos"]].map(([x, t]) => `<button class="${x === tab ? "active" : ""}" aria-pressed="${x === tab}" data-sea-tab="${x}">${t}</button>`).join("")}</div>
      <table class="ct-t se-t"><thead><tr><th></th>${SEASONS.map((s) => `<th>${s.n}.ª</th>`).join("")}<th>Media</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-profile="${esc(r.name)}"><th>${avatar(r.name, 28)}${esc(r.name)}</th>${cols.map((c) => `<td class="${c ? "" : "off"}">${c ? c[r.name] : "–"}</td>`).join("")}<td class="md ${max && r[k] === max ? (k === "n" ? "ok" : "bad") : ""}">${pre ? "–" : fmtAvg(k === "n" ? r.avgN : r.avgF)}</td></tr>`).join("")}</tbody></table>
      <p class="muted xs">${pre ? "Lo de antes de la temporada no cuenta." : over ? "Cuentas cerradas." : early ? `Para la cena cuentan las semanas cerradas hasta el ${esc(shortDay(dinnerCut()))}.` : "Se reparte entre las temporadas empezadas, contando la que está en juego: al empezar una nueva, la media de todos baja de golpe."}</p></div>
    <h3 class="sec-h">Una a una</h3>
    ${[...begun].reverse().map(block).join("")}
    ${SEASONS.filter((s) => s.from > today).map((s) => `<div class="card se-next"><b>${seasonName(s)}</b><span class="muted small">${esc(shortDay(s.from))} – ${esc(shortDay(s.to))}</span></div>`).join("")}
    <p class="muted xs">Las rachas, las medallas, los cromos y los brocoins siguen de una temporada a otra.${DEMO ? " En la demo, las dos primeras son más cortas para que veas alguna terminada." : ""}</p>`;
}
export function onSeasonClick(q) {
  const b = q("[data-sea-tab]");
  if (!b) return false;
  tab = b.dataset.seaTab; renderSeasons();
  return true;
}

/* ---------------- Inicio: los tres primeros días después de cerrarse una ---------------- */
export function seasonCard() {
  const open = firstOpenDay(), s = SEASONS.find((x) => x.to < open && daysBetween(x.to, open) <= 3);
  if (!s) return "";
  const r = result(s), last = s === SEASONS.at(-1), next = SEASONS[SEASONS.indexOf(s) + 1];
  const who = last ? state.stats.dinnerWho : r.bad;
  return `<button class="card wg-end" data-go="seasons"><span class="tile-ic">${icon("trophy")}</span><span><b>${last ? "Se acabó el año" : `Se acabó la ${seasonName(s).toLowerCase()}`}</b>
    <small>${r.top.length ? `${esc(joinNames(r.top))}, Rey del Gym. ` : ""}${who.length ? `${esc(joinNames(who))}, ${last ? "Fucking Loser máximo" : "Fucking Loser"}.` : "Sin Fucking Loser."}${next ? " Las faltas vuelven a cero." : ""}</small></span>${icon("chevron")}</button>`;
}
