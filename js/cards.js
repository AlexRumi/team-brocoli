/* ------------------------------------------------------------------ */
/*  CROMOS: la carta de cada brócoli, una por mes                       */
/*  Todo sale de los datos del mes: no se guarda nada. El mes en curso   */
/*  está «en juego» y los cerrados ya no cambian.                        */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, GOAL } from "./state.js";
import { $, esc, plural, todayStr, addDays, addMonths, daysBetween, dayOfTs, monthName, monthShort, maxDay, minDay } from "./util.js";
import { icon } from "./icons.js";
import { avatar, openSheet, mascot } from "./ui.js";
import { app } from "./state.js";
import { openPack, preparePack, cardBack } from "./pack.js";
import { vhead } from "./ranking.js";
import { verdict, trialVerdict } from "./stats.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const clamp = (n) => Math.max(1, Math.min(99, Math.round(n)));
const START = CONFIG.SEASON_START, END = CONFIG.SEASON_END;
// k, nombre, peso en la media, cómo se calcula y qué pone debajo si es lo que mejor se le da
const STATS = [
  { k: "ASI", t: "Asistencia", w: 0.45, d: "Entrenos del mes frente al mínimo.", role: "Bestia" },
  { k: "RAC", t: "Racha", w: 0.2, d: "Semanas seguidas cumpliendo.", role: "Reloj suizo" },
  { k: "PAL", t: "Palabra", w: 0.1, d: "Decir que vas e ir de verdad.", role: "Hombre de palabra" },
  { k: "LAB", t: "Labia", w: 0.1, d: "Juicios ganados.", role: "Abogado" },
  { k: "ANI", t: "Ánimo", w: 0.075, d: "Ánimos dados en las fotos de los demás.", role: "Animador" },
  { k: "EQU", t: "Equipo", w: 0.075, d: "Días que entrena acompañado.", role: "Socio" },
];

// La carta de estreno: solo para quien estuvo antes de empezar la temporada. No lleva números
const PRE = "estreno", isPre = (ym) => ym === PRE;
const founders = () => state.players.filter((p) => !p.joined || p.joined < START);
// Primer y último mes con cromo. Antes de la temporada hay una edición de pretemporada
export function cardMonths() {
  const today = todayStr();
  if (today < START) return [PRE];
  const out = [];
  for (let ym = START.slice(0, 7); ym <= minDay(today, END).slice(0, 7); ym = addMonths(ym, 1)) out.push(ym);
  return [...out.reverse(), PRE];
}

export function cardOf(name, ym) {
  const s = state.stats.byName[name], today = todayStr(), pre = today < START;
  const joined = state.players.find((p) => p.name === name)?.joined || "";
  const from = pre ? ym + "-01" : [ym + "-01", START, joined].reduce(maxDay), last = [addDays(addMonths(ym, 1) + "-01", -1), today, END].reduce(minDay);
  const inside = (d) => d >= from && d <= last;
  const days = last >= from ? daysBetween(from, last) + 1 : 0;
  const n = [...s.allDays].filter(inside).length, just = [...s.justified].filter(inside).length;
  const need = pre ? 0 : Math.max(0, (days / 7) * GOAL - just); // en pretemporada no se le exige nada a nadie
  // Con pocos días todo tira hacia el centro: nadie es un 99 por ir el día 1
  const r = (n + 2.1) / (need + 3);
  const mine = state.checkins.filter((c) => c.player === name && inside(c.day)), other = state.checkins.filter((c) => c.player !== name && inside(c.day));
  const gave = new Set(state.kudos.filter((k) => k.player === name).map((k) => k.checkin_id));
  const plans = state.plans.filter((p) => p.player === name && inside(p.day) && (p.day < today || p.cancelled_at || s.days.has(p.day)));
  const kept = plans.filter((p) => s.days.has(p.day)).length, ran = plans.filter((p) => p.cancelled_at && !s.days.has(p.day)).length;
  const when = (x) => inside(dayOfTs(x.created_at));
  const res = [...state.excuses.filter((e) => e.player === name && when(e)).map((e) => ({ accepted: 1, rejected: 0 })[verdict(e).status]),
    ...state.trials.filter((t) => t.player === name && when(t)).map((t) => ({ innocent: 1, guilty: 0 })[trialVerdict(t).status]),
    ...state.trials.filter((t) => t.accuser === name && when(t)).map((t) => ({ innocent: 0, guilty: 1 })[trialVerdict(t).status])].filter((x) => x !== undefined);
  const won = res.filter(Boolean).length;
  let streak = 0;
  for (const w of s.weeks) if (w.to <= last) streak = w.missing > 0 ? 0 : streak + (w.goal > 0 || w.n > 0 ? 1 : 0);
  const buddies = new Set([...mine.filter((c) => c.mates?.some((m) => state.stats.byName[m]?.days.has(c.day))).map((c) => c.day),
    ...other.filter((c) => c.mates?.includes(name) && s.days.has(c.day)).map((c) => c.day)]);
  const cheered = other.filter((c) => gave.has(c.id)).length;
  const v = {
    ASI: clamp(r <= 1 ? 30 + 55 * r : 85 + 14 * Math.min(1, (r - 1) / 0.6)),
    RAC: clamp(45 + 6 * streak),
    PAL: clamp(38 + (60 * (kept + 2.1)) / (kept + ran + 3)),
    LAB: clamp(28 + (70 * (won + 1)) / (res.length + 2)),
    ANI: clamp(45 + 54 * Math.min(1, (1.25 * cheered) / Math.max(4, other.length))),
    EQU: clamp(45 + 54 * Math.min(1, (1.5 * buddies.size) / Math.max(4, mine.length))),
  };
  const why = { ASI: plural(n, "entreno", "entrenos"), RAC: plural(streak, "semana", "semanas"), PAL: kept + ran ? `${kept} de ${kept + ran}` : "sin planes",
    LAB: res.length ? `${won} de ${res.length}` : "sin juicios", ANI: `${cheered} de ${other.length}`, EQU: plural(buddies.size, "día", "días") };
  // 99 solo hay de una manera: mes cerrado con cinco entrenos por semana, nueve semanas seguidas cumpliendo y ninguna rajada
  const closed = s.weeks.filter((w) => inside(w.to)); // semanas que acaban en el mes
  const perfect = !pre && today > last && closed.length >= 4 && closed.every((w) => w.n >= 5) && streak >= 9 && !ran;
  const avg = perfect ? 99 : Math.min(98, clamp(STATS.reduce((a, x) => a + x.w * v[x.k], 0)));
  // El apodo sale de lo que mejor se le da, sin contar aquello de lo que aún no hay datos
  const known = { ASI: n, RAC: streak, PAL: plans.length, LAB: res.length, ANI: cheered, EQU: buddies.size }, seen = STATS.filter((x) => known[x.k]);
  const top = seen.length ? seen.reduce((a, b) => (v[b.k] > v[a.k] ? b : a)) : { role: "Por estrenar" };
  return { name, ym, v, why, avg, role: top.role, tier: avg === 99 ? "supreme" : avg >= 90 ? "legend" : avg >= 75 ? "gold" : avg >= 65 ? "silver" : "bronze" };
}
const TIER = { bronze: "Bronce", silver: "Plata", gold: "Oro", legend: "Leyenda", supreme: "Supremo" };

// Pieza de museo: el lienzo con sus grietas, el 1/1 en la esquina y la placa
const CANVAS = `<svg class="deco" viewBox="0 0 180 310" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="#000" stroke-width=".5" opacity=".35"><path d="M20 0l8 40-14 30 10 44M150 0l-9 34 16 28-8 50M60 0l5 22-12 18M118 160l10-30-6-22M40 160l-4-26 14-20"/></g></svg>`;
const preCard = (name, big = false) => `<div class="cromo estreno ${big ? "big" : ""}"><div class="cr-in">${CANVAS}
  <div class="cr-top">${avatar(name, 72, "cr-av")}</div><span class="cr-uno">1/1</span>
  <div class="cr-placa"><div class="cr-name">${esc(name)}</div><div class="cr-role">Fundador</div><p>Estuvo el día que<br>empezó la desgracia</p></div></div></div>`;
const cardHtml = (c, big = false) => `<div class="cromo ${c.tier} ${big ? "big" : ""}"><div class="cr-in">
  <div class="cr-top"><div class="cr-avg"><b>${c.avg}</b><small>${TIER[c.tier]}</small></div>${avatar(c.name, 72, "cr-av")}</div>
  <div class="cr-name">${esc(c.name)}</div><div class="cr-role">${c.role}</div>
  <div class="cr-st">${STATS.map((x) => `<span><b>${c.v[x.k]}</b>${x.k}</span>`).join("")}</div>
  <div class="cr-ed">${esc(monthShort(c.ym))} ${c.ym.slice(0, 4)}</div></div></div>`;

/* ---------------- El sobre: tu cromo nuevo, sin abrir ---------------- */
// Hay uno por edición: el de pretemporada y, después, el de cada mes al cerrarse. Se recuerda en el móvil
const PACKS = "brocoli-sobres";
const GLOW = { estreno: "#f1cf73", supreme: "#c9ff8a", bronze: "#c98a55", silver: "#c3ccd6", gold: "#f5c542", legend: "#8bd346" };
const opened = () => { try { return JSON.parse(localStorage.getItem(PACKS)) || []; } catch { return []; } };
const keep = (list) => { try { localStorage.setItem(PACKS, JSON.stringify(list.slice(-40))); } catch {} };
const packKey = (ym) => state.me + "|" + ym;
// Mes del cromo que me espera, o null
export function packMonth() {
  const today = todayStr(), joined = state.players.find((p) => p.name === state.me)?.joined || "";
  const ym = today < START ? cardMonths()[0] : cardMonths().filter((m) => !isPre(m)).find((m) => { const end = addDays(addMonths(m, 1) + "-01", -1); return minDay(end, END) < today && joined <= end; });
  return ym && !opened().includes(packKey(ym)) ? ym : null;
}
export const forgetPacks = (name) => keep(opened().filter((k) => !k.startsWith(name + "|"))); // primera vez que entra
export const renamePacks = (from, to) => keep(opened().map((k) => (k.startsWith(from + "|") ? to + k.slice(from.length) : k)));
export function packCard() {
  const ym = packMonth();
  if (ym) preparePack();
  return ym ? `<button class="card pk-home" data-pack>${mascot(54)}<span><b>Tienes un cromo sin abrir</b><small>${todayStr() < START ? "Tu carta de estreno" : `Tu carta de ${esc(monthName(ym))} ya está lista`}</small></span><em>Abrir</em></button>` : "";
}
export function showPre() { openPack({ front: preCard(state.me), glow: GLOW[PRE], label: "Edición de estreno. No habrá más." }); } // demo: la primera entrada
export function openMine() {
  const ym = packMonth();
  if (!ym) return;
  const c = isPre(ym) ? { tier: PRE } : cardOf(state.me, ym);
  openPack({ front: isPre(ym) ? preCard(state.me) : cardHtml(c), glow: GLOW[c.tier], label: isPre(ym) ? "Edición de estreno. No habrá más." : `Tu cromo de ${monthName(ym)}: ${TIER[c.tier].toLowerCase()}`,
    onReveal: () => keep([...opened(), packKey(ym)]), onClose: () => app.renderAll() });
}

let month = null;
export function renderCards() {
  const months = cardMonths(), today = todayStr();
  if (!months.includes(month)) month = months[0];
  const pre = isPre(month), live = month === months[0] && today <= END, list = pre ? founders() : state.players.map((p) => cardOf(p.name, month)).sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name));
  $("#view-cards").innerHTML = `${vhead("Cromos", icon("idcard", "gold"), true)}
    ${months.length > 1 ? `<div class="chips scroll-x cr-months">${months.map((m) => `<button class="chip ${m === month ? "active" : ""}" data-card-month="${m}">${isPre(m) ? "Estreno" : esc(cap(monthName(m)))}</button>`).join("")}</div>` : ""}
    <p class="muted small">${pre ? `Edición de estreno: cada carta es única y no habrá más.${today < START ? " Los cromos con números empiezan en enero." : ""}` : live ? "El mes en curso está en juego: los números cambian con cada entreno y se graban al acabar el mes." : "Colección cerrada. Así acabó cada uno."}</p>
    <div class="cromos">${list.map((c) => c.name === state.me && packMonth() === month ? `<button data-pack aria-label="Abrir tu cromo">${cardBack()}</button>` : `<button data-card="${esc(c.name)}" aria-label="Cromo de ${esc(c.name)}${pre ? "" : `, media ${c.avg}`}">${pre ? preCard(c.name) : cardHtml(c)}</button>`).join("")}</div>`;
}
export function openCard(name, ym) {
  if (name === state.me && packMonth() === (ym || month || cardMonths()[0])) return openMine(); // aún no lo ha abierto
  const m = ym || month || cardMonths()[0];
  if (isPre(m)) return openSheet(`<div class="cr-open">${preCard(name, true)}<p class="center muted small">La lleva quien estaba en la cena del 30 de diciembre de 2026, la noche en que se abrió la app. Con lo que os juguéis aquí se paga la siguiente.</p><button class="btn ghost wide" data-close-sheet>Cerrar</button></div>`);
  const c = cardOf(name, m), months = cardMonths().filter((x) => !isPre(x)), before = months[months.indexOf(m) + 1];
  const d = before ? c.avg - cardOf(name, before).avg : 0;
  openSheet(`<div class="cr-open">${cardHtml(c, true)}
    ${before ? `<p class="center small ${d < 0 ? "cr-down" : d ? "cr-up" : "muted"}">${d ? `${d > 0 ? "Sube" : "Baja"} ${Math.abs(d)} desde ${esc(monthName(before))}` : `Igual que en ${esc(monthName(before))}`}</p>` : ""}
    <div class="cr-why">${STATS.map((x) => `<div><b>${c.v[x.k]}</b><span>${x.t}<small>${x.d}</small></span><em>${esc(c.why[x.k])}</em></div>`).join("")}</div>
    <p class="muted xs">La asistencia es casi la mitad de la media. Bronce hasta 64, plata desde 65, oro desde 75 y leyenda desde 90. El 99 es otra historia: cinco entrenos por semana todo el mes, nueve semanas seguidas cumpliendo y ninguna rajada.</p>
    <button class="btn ghost wide" data-close-sheet>Cerrar</button></div>`, "tall");
}
export function onCardClick(q) {
  let b;
  if ((b = q("[data-card-month]"))) { month = b.dataset.cardMonth; renderCards(); return true; }
  if (q("[data-pack]")) { openMine(); return true; }
  if ((b = q("[data-card]"))) { openCard(b.dataset.card, b.dataset.now === undefined ? null : cardMonths()[0]); return true; }
  return false;
}
