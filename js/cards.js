/* ------------------------------------------------------------------ */
/*  CROMOS: la carta de cada mes, los especiales y el álbum             */
/*  Todo sale de los datos del mes: no se guarda nada. El mes en curso   */
/*  está «en juego» y los cerrados ya no cambian.                        */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, GOAL, DEMO, effectOn, skinOf } from "./state.js";
import { $, esc, plural, todayStr, addDays, addMonths, daysBetween, dayOfTs, monthName, maxDay, minDay, firstOpenDay, mondayOf, weekRange, shortDay } from "./util.js";
import { icon } from "./icons.js";
import { avatar, openSheet, mascot } from "./ui.js";
import { app } from "./state.js";
import { openPack, preparePack, cardBack } from "./pack.js";
import { vhead } from "./ranking.js";
import { verdict, trialVerdict, inTime, streakAt, untie, tieText, weekWinner, kudosIndex } from "./stats.js";
import { editionNum } from "./cover.js";
import { SKINS, skinCard, skinName } from "./skins.js";

const cap = (s) => s[0].toUpperCase() + s.slice(1);
const clamp = (n) => Math.max(1, Math.min(99, Math.round(n)));
const START = CONFIG.SEASON_START, END = CONFIG.SEASON_END;
// k, nombre, peso en la media, cómo se calcula y qué pone debajo si es lo que mejor se le da
const STATS = [
  { k: "ASI", t: "Asistencia", w: 0.45, d: "Entrenos frente al mínimo.", role: "Bestia" },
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

const endOf = (ym) => addDays(addMonths(ym, 1) + "-01", -1);
// Los números de un mes, de una semana o de media temporada salen de la misma cuenta. Se guardan hasta la siguiente carga de datos
const memo = new WeakMap();
const cached = (key, f) => { if (!memo.has(state.stats)) memo.set(state.stats, {}); return (memo.get(state.stats)[key] ??= f()); };
export const cardOf = (name, ym) => cached(`${name}|${ym}|${todayStr()}`, () => ({ ym, ...scoreOf(name, ym + "-01", endOf(ym), true) }));
const spanOf = (name, from, to) => cached(`${name}|${from}|${to}`, () => scoreOf(name, from, to, false));
function scoreOf(name, first, end, whole) {
  const s = state.stats.byName[name], today = todayStr(), pre = today < START;
  const joined = state.players.find((p) => p.name === name)?.joined || "";
  const from = pre ? first : [first, START, joined].reduce(maxDay), last = [end, today, END].reduce(minDay);
  const inside = (d) => d >= from && d <= last;
  const days = last >= from ? daysBetween(from, last) + 1 : 0;
  const n = [...s.allDays].filter(inside).length, just = [...s.justified].filter(inside).length;
  const need = pre ? 0 : Math.max(0, (days / 7) * GOAL - just); // en pretemporada no se le exige nada a nadie
  // Con pocos días todo tira hacia el centro: nadie es un 99 por ir el día 1
  const r = (n + 2.1) / (need + 3);
  const mine = state.checkins.filter((c) => c.player === name && inside(c.day)), other = state.checkins.filter((c) => c.player !== name && inside(c.day));
  const gave = new Set(state.kudos.filter((k) => k.player === name && inTime(k, last)).map((k) => k.checkin_id));
  const plans = state.plans.filter((p) => p.player === name && inside(p.day) && (p.day < today || p.cancelled_at || s.days.has(p.day)));
  const kept = plans.filter((p) => s.days.has(p.day)).length, ran = plans.filter((p) => p.cancelled_at && !s.days.has(p.day)).length;
  const when = (x) => inside(dayOfTs(x.created_at));
  const res = [...state.excuses.filter((e) => e.player === name && when(e)).map((e) => ({ accepted: 1, rejected: 0 })[verdict(e).status]),
    ...state.trials.filter((t) => t.player === name && when(t)).map((t) => ({ innocent: 1, guilty: 0 })[trialVerdict(t).status]),
    ...state.trials.filter((t) => t.accuser === name && when(t)).map((t) => ({ innocent: 0, guilty: 1 })[trialVerdict(t).status])].filter((x) => x !== undefined);
  const won = res.filter(Boolean).length;
  const streak = streakAt(s, last);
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
  const perfect = whole && !pre && today > last && closed.length >= 4 && closed.every((w) => w.n >= 5) && streak >= 9 && !ran;
  const avg = perfect ? 99 : Math.min(98, clamp(STATS.reduce((a, x) => a + x.w * v[x.k], 0)));
  // El apodo sale de lo que mejor se le da, sin contar aquello de lo que aún no hay datos
  const known = { ASI: n, RAC: streak, PAL: plans.length, LAB: res.length, ANI: cheered, EQU: buddies.size }, seen = STATS.filter((x) => known[x.k]);
  const top = seen.length ? seen.reduce((a, b) => (v[b.k] > v[a.k] ? b : a)) : { role: "Por estrenar" };
  return { name, v, why, avg, n, role: top.role, tier: avg === 99 ? "supreme" : avg >= 90 ? "legend" : avg >= 75 ? "gold" : avg >= 65 ? "silver" : "bronze" };
}
const TIER = { bronze: "Bronce", silver: "Plata", gold: "Oro", legend: "Leyenda", supreme: "Supremo" };

// Pieza de museo: el lienzo con sus grietas, el 1/1 en la esquina y la placa
const CANVAS = `<svg class="deco" viewBox="0 0 180 310" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="#000" stroke-width=".5" opacity=".35"><path d="M20 0l8 40-14 30 10 44M150 0l-9 34 16 28-8 50M60 0l5 22-12 18M118 160l10-30-6-22M40 160l-4-26 14-20"/></g></svg>`;
const preCard = (name, big = false) => `<div class="cromo estreno ${big ? "big" : ""}"><div class="cr-in">${CANVAS}
  <div class="cr-top">${avatar(name, 72, "cr-av")}</div><span class="cr-uno">1/1</span>
  <div class="cr-placa"><div class="cr-name">${esc(name)}</div><div class="cr-role">Fundador</div><p>Estuvo el día que<br>empezó la desgracia</p></div></div></div>`;
const cardHtml = (c, big = false) => `<div class="cromo ${c.tier} ${c.tier === "supreme" ? "" : "nod"} ${big ? "big" : ""}"><div class="cr-in">
  <div class="cr-top"><div class="cr-avg"><b>${c.avg}</b><small>${TIER[c.tier]}</small></div>${avatar(c.name, 72, "cr-av")}</div>
  <div class="cr-name">${esc(c.name)}</div><div class="cr-role">${c.role}</div>
  <div class="cr-st">${STATS.map((x) => `<span><b>${c.v[x.k]}</b>${x.k}</span>`).join("")}</div>
  ${c.tier === "supreme" ? `<div class="cr-ed">${esc(cap(monthName(c.ym)))} ${c.ym.slice(0, 4)}</div>` : ""}</div></div>`; // la fecha, solo donde importa

// Con el aspecto de la tienda (o el que le hayan puesto). El 99 no se tapa con nada
const dressed = (c, big = false) => { const k = c.tier === "supreme" ? null : skinOf(c.name); return k ? withSkin(c, k, big) : cardHtml(c, big); };
const withSkin = (c, key, big) => skinCard(c, key, TIER[c.tier], STATS.map((x) => `<span><b>${c.v[x.k]}</b>${x.k}</span>`).join(""), big);
// Prueba: el cromo de este mes de alguien con un aspecto
export const tryOn = (name, key, big = false) => withSkin(cardOf(name, [START, [todayStr(), END].reduce(minDay)].reduce(maxDay).slice(0, 7)), key, big);

/* ---------------- El sobre: tu cromo nuevo, sin abrir ---------------- */
// Hay uno por edición: el de pretemporada y, después, el de cada mes al cerrarse. Se recuerda en el móvil
const PACKS = "brocoli-sobres";
const GLOW = { estreno: "#f1cf73", supreme: "#c9ff8a", bronze: "#c98a55", silver: "#c3ccd6", gold: "#f5c542", legend: "#8bd346" };
const opened = () => { try { return JSON.parse(localStorage.getItem(PACKS)) || []; } catch { return []; } };
const keep = (list) => { try { localStorage.setItem(PACKS, JSON.stringify(list.slice(-300))); } catch {} };
const packKey = (ym) => state.me + "|" + ym;
// Mes del cromo que me espera, o null
export function packMonth() {
  const today = todayStr(), joined = state.players.find((p) => p.name === state.me)?.joined || "";
  const ym = today < START ? cardMonths()[0] : cardMonths().filter((m) => !isPre(m)).find((m) => minDay(endOf(m), END) < firstOpenDay() && joined <= endOf(m));
  return ym && !opened().includes(packKey(ym)) ? ym : null;
}
// Mis especiales sin abrir. Solo los recientes: en un móvil nuevo no salen de golpe los de toda la temporada
const waiting = (x) => x.name === state.me && !x.wait && daysBetween(x.since, todayStr()) <= (x.kind === "semana" ? 14 : 35) && !opened().includes(packKey(x.key));
function myPacks() {
  const ym = packMonth();
  return [...(ym ? [{ key: ym, ym }] : []), ...allSpecials().filter(waiting)];
}
export const forgetPacks = (name) => keep(opened().filter((k) => !k.startsWith(name + "|"))); // primera vez que entra
export const renamePacks = (from, to) => keep(opened().map((k) => (k.startsWith(from + "|") ? to + k.slice(from.length) : k)));
export function packCard() {
  const list = myPacks(), p = list[0];
  if (!p) return "";
  preparePack();
  const what = list.length > 1 ? "Ábrelos de uno en uno" : p.kind ? "Te ha tocado uno especial" : isPre(p.ym) ? "Tu carta de estreno" : `Tu carta de ${esc(monthName(p.ym))} ya está lista`;
  return `<button class="card pk-home" data-pack>${mascot(54)}<span><b>Tienes ${list.length > 1 ? `${list.length} cromos` : "un cromo"} sin abrir</b><small>${what}</small></span><em>Abrir</em></button>`;
}
export function showPre() { openPack({ front: preCard(state.me), glow: GLOW[PRE], label: "Edición de estreno. No habrá más." }); } // demo: la primera entrada
// Abre el que toca (key) o, sin decir cuál, el primero de la cola
export function openMine(key) {
  const list = myPacks(), p = key ? list.find((x) => x.key === key) : list[0];
  if (!p) return;
  const done = { onReveal: () => keep([...opened(), packKey(p.key)]), onClose: () => app.renderAll() };
  if (p.kind) return openPack({ ...packOf(p), ...done });
  const pre = isPre(p.ym), c = pre ? { tier: PRE } : cardOf(state.me, p.ym);
  openPack({ front: pre ? preCard(state.me) : cardHtml(c), glow: GLOW[c.tier], label: pre ? "Edición de estreno. No habrá más." : `Tu cromo de ${monthName(p.ym)}: ${TIER[c.tier].toLowerCase()}`, ...done });
}
const packOf = (x) => ({ front: spCard(x), glow: KIND[x.kind].glow, sad: x.kind === "roto", label: x.kind === "roto" ? "Lo sentimos mucho. Bueno, no." : KIND[x.kind].t });

/* ---------------- Especiales: se ganan (o se sufren) ---------------- */
// since: día desde el que se tiene · wait: hay un juicio abierto que puede cambiar el ganador
const KIND = {
  semana: { t: "Brócoli de la semana", l: "Semana", glow: "#f5eedb", hint: "Sé el mejor de una semana" },
  mes: { t: "Brócoli del mes", l: "Del mes", glow: "#f1c75b", hint: "Ten la mejor media del mes" },
  roto: { t: "Cromo defectuoso", l: "Tara", glow: "#c9382b", hint: "Mejor así" },
  ic1: { t: "Icono de piedra", l: "Icono", glow: "#b9b4a8", n: 50, hint: "50 entrenos" },
  ic2: { t: "Icono de mármol", l: "Icono", glow: "#ffffff", n: 100, hint: "100 entrenos" },
  ic3: { t: "Icono de oro", l: "Icono", glow: "#ffd873", n: 150, hint: "150 entrenos" },
};
const ICONS = ["ic1", "ic2", "ic3"];
// En el defectuoso el desempate va al revés: se lo lleva el que peor lo ha hecho
const TIE_BAD = [["kudos", 1, "por recibir menos ánimos"], ["run", 1, "por peor racha"], ["last", 1, "por llevar más tiempo sin llevárselo"], ["n", 1, "por entrenar menos"]];
const onTrial = (from, to) => state.trials.some((t) => t.day >= from && t.day <= to && trialVerdict(t).status === "pending")
  || state.excuses.some((e) => e.day <= to && (e.day_end || e.day) >= from && verdict(e).status === "pending");

function monthWinners() {
  const out = [], idx = kudosIndex(), won = {}, bad = {}, open = firstOpenDay();
  for (let ym = START.slice(0, 7); ym <= END.slice(0, 7); ym = addMonths(ym, 1)) {
    const from = maxDay(ym + "-01", START), to = minDay(endOf(ym), END);
    if (to >= open) break;
    const rows = state.stats.stats.map((s) => {
      const mine = state.checkins.filter((c) => c.player === s.name && c.day >= from && c.day <= to).map((c) => ({ id: c.id, at: Date.parse(c.created_at) })).sort((a, b) => a.at - b.at);
      return { name: s.name, n: mine.length, mine, avg: cardOf(s.name, ym).avg, run: streakAt(s, to), faltas: s.weeks.filter((w) => w.to >= from && w.to <= to).reduce((a, w) => a + w.missing, 0),
        kudos: mine.reduce((a, c) => a + (idx[c.id] || []).filter((k) => k.player !== s.name && inTime(k, to)).length, 0) };
    });
    const base = { ym, since: addDays(to, 1), wait: onTrial(from, to) }, went = rows.filter((r) => r.n);
    const top = went.filter((r) => r.avg === Math.max(...went.map((x) => x.avg))), least = Math.min(...top.map((r) => r.n));
    const best = untie(top.map((r) => ({ ...r, last: won[r.name] || "", at: r.mine[least - 1].at })));
    if (best) { won[best.name] = ym; out.push({ ...base, kind: "mes", key: `mes:${ym}`, name: best.name, win: best }); }
    const worst = Math.max(0, ...rows.map((r) => r.faltas));
    const loser = worst && untie(rows.filter((r) => r.faltas === worst).map((r) => ({ ...r, last: bad[r.name] || "" })), TIE_BAD);
    if (loser) { bad[loser.name] = ym; out.push({ ...base, kind: "roto", key: `roto:${ym}`, name: loser.name, win: loser }); }
  }
  return out;
}
function weekWinners() {
  const out = [], open = firstOpenDay();
  for (let w = mondayOf(START); w <= END; w = addDays(w, 7)) {
    const to = minDay(addDays(w, 6), END);
    if (to >= open) break;
    const win = weekWinner(w);
    if (win) out.push({ kind: "semana", key: `semana:${w}`, week: w, name: win.name, win, since: addDays(to, 1), wait: onTrial(w, to) });
  }
  return out;
}
function iconWinners() {
  const out = [];
  for (const s of state.stats.stats) {
    const days = [...s.allDays].filter((d) => d >= START && d <= END).sort();
    for (const kind of ICONS) { const day = days[KIND[kind].n - 1]; if (day) out.push({ kind, key: kind, name: s.name, day, since: day, wait: false }); }
  }
  return out;
}
// Todos, del más nuevo al más viejo
function allSpecials() {
  const today = todayStr();
  if (today < START) return [];
  return cached(`especiales|${firstOpenDay()}`, () => [...monthWinners(), ...weekWinners(), ...iconWinners()].sort((a, b) => b.since.localeCompare(a.since) || (KIND[b.kind].n || 0) - (KIND[a.kind].n || 0)));
}
const numbersOf = (x) => (x.week ? spanOf(x.name, x.week, addDays(x.week, 6)) : x.ym ? cardOf(x.name, x.ym) : spanOf(x.name, START, x.day));

const LAUREL = (() => { let o = ""; for (const m of [1, -1]) for (let i = 0; i < 9; i++) { const a = ((205 - i * 17) * Math.PI) / 180, x = 90 + m * -Math.sin(a + 1.75) * 46, y = 46 - Math.cos(a + 1.75) * 42; o += `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="9" ry="3.6" fill="${i % 2 ? "#f6d678" : "#d9a42c"}" transform="rotate(${(m * (a * 57.3 + 60)).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})"/>`; } return `<svg class="deco" viewBox="0 0 180 92">${o}</svg>`; })();
const DECO = {
  mes: LAUREL,
  ic1: `<svg class="deco" viewBox="0 0 180 270" preserveAspectRatio="none" fill="none" stroke="#2b2925" stroke-width="1.6"><path d="M180 62l-22 14 6 12-20 18M0 190l18-8 6-14 14-4"/></svg>`,
  ic2: `<svg class="deco" viewBox="0 0 180 270" preserveAspectRatio="none" fill="none" stroke="#c79a35"><path d="M-5 78C22 88 20 118 44 128S34 150 -5 158" stroke-width="2"/><path d="M44 128C52 110 40 90 48 62M128 0C124 34 150 44 156 76S172 110 190 116" stroke-width="1.2"/><path d="M156 76c-16 10-18 26-12 40M30 98C18 104 10 100-4 108" stroke="#a9a49a" stroke-width=".9"/></svg>`,
};
function spCard(x, big = false) {
  const k = KIND[x.kind], c = numbersOf(x), cls = k.n ? `icono ${x.kind} mid` : x.kind === "mes" ? "mes mid" : x.kind;
  const role = x.week ? (c.n === 7 ? "No faltó ni un día" : plural(c.n, "entreno", "entrenos")) : x.kind === "roto" ? (c.n ? plural(x.win.faltas, "falta", "faltas") : "Desaparecido") : c.role;
  const ed = x.week ? `N.º ${editionNum(x.week)} · ${weekRange(x.week)}` : x.ym ? `${cap(monthName(x.ym))} ${x.ym.slice(0, 4)}` : `${k.n} entrenos`;
  const tag = x.week ? "El Brócoli" : x.kind === "roto" ? "Defecto de fábrica" : "", tagHtml = tag ? `<div class="cr-tag">${tag}</div>` : "";
  return `<div class="cromo ${cls} ${big ? "big" : ""}">${x.kind === "roto" ? tagHtml : ""}<div class="cr-in">${DECO[x.kind] || ""}${x.week ? tagHtml : ""}
  <div class="cr-top"><div class="cr-avg"><b>${c.avg}</b><small>${k.l}</small></div>${avatar(x.name, 72, "cr-av")}</div>
  <div class="cr-name">${esc(x.name)}</div><div class="cr-role">${role}</div>
  <div class="cr-st">${STATS.map((t) => `<span><b>${c.v[t.k]}</b>${t.k}</span>`).join("")}</div>
  <div class="cr-ed">${esc(ed)}</div></div></div>`;
}
const whyList = (c) => `<div class="cr-why">${STATS.map((x) => `<div><b>${c.v[x.k]}</b><span>${x.t}<small>${x.d}</small></span><em>${esc(c.why[x.k])}</em></div>`).join("")}</div>`;
function spBody(x) {
  const c = numbersOf(x), w = x.win;
  const how = x.week ? `${plural(w.n, "entreno", "entrenos")} esa semana. ${tieText(w)}`
    : x.kind === "mes" ? `La mejor media de ${monthName(x.ym)}: ${c.avg}. ${tieText(w)}`
    : x.kind === "roto" ? `${plural(w.faltas, "falta", "faltas")} en ${monthName(x.ym)}. ${tieText(w, "se lo llevó")} No se admiten devoluciones.`
    : `Llegó a ${KIND[x.kind].n} entrenos el ${shortDay(x.day)}. Los números son los de su temporada hasta ese día.`;
  return `${spCard(x, true)}<h2 class="center cr-t">${KIND[x.kind].t}</h2><p class="center muted small">${esc(how)}</p>${whyList(c)}`;
}

/* ---------------- La pantalla: Del mes, Especiales y Mi álbum ---------------- */
let tab = "mes", sort = "semana", more = false;
const TABS = [["mes", "Del mes"], ["esp", "Especiales"], ["album", "Mi álbum"]];
const SORTS = [["semana", "Semana"], ["mes", "Mes"], ["roto", "Defectuosos"], ["icono", "Iconos"]];
const ABOUT = {
  semana: "Para quien más entrena cada semana. Solo hay uno. Si hay empate, deciden los ánimos recibidos, la racha, quién lleva más tiempo sin ganarlo y quién llegó antes.",
  mes: "Para la mejor media al cerrar el mes. Solo hay uno, con el mismo desempate que el de la semana.",
  roto: "Para quien más faltas tenga en el mes. Si hay empate, se lo lleva el que menos ánimos haya recibido y peor racha tenga.",
  icono: "Premian la temporada entera: piedra a los 50 entrenos, mármol a los 100 y oro a los 150. Los puede tener cualquiera.",
};
const NONE = { semana: "El primero sale al cerrar la primera semana de la temporada.", mes: "El primero sale al cerrar el primer mes.", roto: "Nadie lo ha sufrido todavía. Dadle tiempo.", icono: "Nadie ha llegado todavía a 50 entrenos." };
const closedBtn = (key) => `<button data-pack="${esc(key)}" aria-label="Abrir tu cromo">${cardBack()}</button>`;
function specialsTab() {
  const list = allSpecials().filter((x) => (sort === "icono" ? KIND[x.kind].n : x.kind === sort)), ok = list.filter((x) => !x.wait), show = more ? ok : ok.slice(0, 8);
  return `<div class="chips scroll-x cr-months">${SORTS.map(([k, t]) => `<button class="chip ${k === sort ? "active" : ""}" data-cards-sort="${k}">${t}</button>`).join("")}</div>
    <p class="muted small">${ABOUT[sort]}</p>
    ${list.length > ok.length ? `<p class="card small">Hay un juicio abierto que puede cambiar el resultado. El cromo sale cuando se resuelva.</p>` : ""}
    ${show.length ? `<div class="cromos">${show.map((x) => (waiting(x) ? closedBtn(x.key) : `<button data-special="${esc(x.name + "|" + x.key)}" aria-label="${KIND[x.kind].t}: ${esc(x.name)}">${spCard(x)}</button>`)).join("")}</div>` : list.length ? "" : `<p class="card center muted">${NONE[sort]}</p>`}
    ${ok.length > show.length ? `<button class="btn ghost wide" data-cards-more>Ver los ${ok.length - show.length} anteriores</button>` : ""}
    ${DEMO ? `<div class="card cr-demo"><b>Solo en la demo</b><p class="muted small">Abre un sobre de ejemplo con el cromo que quieras.</p><div class="chips">${Object.keys(KIND).map((k) => `<button class="chip" data-try="${k}">${KIND[k].t}</button>`).join("")}</div></div>` : ""}`;
}
// Mi colección: lo que tengo, agrupado por hueco. Lo que está sin abrir aún no cuenta
function albumSlots() {
  const today = todayStr(), hide = packMonth(), me = state.me, joined = state.players.find((p) => p.name === me)?.joined || "";
  const months = today < START ? [] : cardMonths().filter((m) => !isPre(m) && minDay(endOf(m), END) < firstOpenDay() && m !== hide && joined <= endOf(m)).map((ym) => cardOf(me, ym));
  const mine = allSpecials().filter((x) => x.name === me && !x.wait && !waiting(x)), founder = founders().some((p) => p.name === me);
  return [
    ["Los de cada mes", [...(founder ? [{ id: PRE, t: "Estreno", hint: "Está en su sobre", items: hide === PRE ? [] : [{ pre: true }] }] : []),
      ...Object.keys(TIER).map((k) => ({ id: k, t: TIER[k], hint: { bronze: "Hasta 64 de media", silver: "De 65 a 74", gold: "De 75 a 89", legend: "De 90 a 98", supreme: "El 99: un mes perfecto" }[k], items: months.filter((c) => c.tier === k) }))]],
    ["Especiales", Object.keys(KIND).map((k) => ({ id: k, t: KIND[k].t, hint: KIND[k].hint, items: mine.filter((x) => x.kind === k) }))],
  ];
}
const draw = (x) => (x.pre ? preCard(state.me) : x.kind ? spCard(x) : cardHtml(x));
function albumTab() {
  const groups = albumSlots(), all = groups.flatMap((g) => g[1]), have = all.filter((s) => s.items.length).length;
  return `${packCard()}<div class="card al-sum"><b>${have} de ${all.length}</b><div class="al-bar" role="img" aria-label="${have} de ${all.length} cromos"><i style="width:${Math.round((100 * have) / all.length)}%"></i></div></div>
    ${groups.map(([t, slots]) => `<h3 class="sec-h">${t}</h3><div class="album">${slots.map((s) => (s.items.length
      ? `<button data-album="${s.id}" aria-label="${s.t}${s.items.length > 1 ? `, tienes ${s.items.length}` : ""}"><div class="al-mini">${draw(s.items[0])}${s.items.length > 1 ? `<em>×${s.items.length}</em>` : ""}</div><b>${s.t}</b></button>`
      : `<div><div class="al-slot">?</div><b>${s.t}</b><small>${s.hint}</small></div>`)).join("")}</div>`).join("")}${mySkins()}`;
}
// Los aspectos comprados van aparte: no cuentan para completar el álbum, que eso se gana entrenando
function mySkins() {
  if (!state.shop) return "";
  const mine = state.shop.skins.filter((s) => s.player === state.me && SKINS[s.skin]);
  return `<h3 class="sec-h">De la tienda</h3>${mine.length ? `<div class="album">${mine.map((s) => `<button data-skin="${s.skin}"><div class="al-mini">${tryOn(state.me, s.skin)}</div><b>${SKINS[s.skin].t}</b>${s.worn ? "<small>Puesto</small>" : ""}</button>`).join("")}</div>` : ""}
    <button class="btn ghost wide" data-shop-tab="asp">${icon("store")} ${mine.length ? "Ver más aspectos" : "Ver los aspectos"}</button><p class="muted xs">Los comprados no cuentan para completar el álbum.</p>`;
}
function openAlbum(id, i = 0) {
  const items = albumSlots().flatMap((g) => g[1]).find((s) => s.id === id)?.items || [], x = items[i];
  if (!x) return;
  if (x.pre) return openCard(state.me, PRE);
  const label = (y) => (y.week ? weekRange(y.week) : y.ym ? cap(monthName(y.ym)) : "");
  openSheet(`<div class="cr-open">${items.length > 1 ? `<div class="chips scroll-x cr-months">${items.map((y, n) => `<button class="chip ${n === i ? "active" : ""}" data-album="${id}" data-i="${n}">${esc(label(y))}</button>`).join("")}</div>` : ""}${x.kind ? spBody(x) : monthBody(state.me, x.ym, true)}<button class="btn ghost wide" data-close-sheet>Cerrar</button></div>`, "tall");
}
// Solo demo: un sobre de ejemplo de cada tipo, aunque no se haya ganado
function tryPack(kind) {
  const have = allSpecials().find((x) => x.kind === kind && x.name === state.me), week = addDays(mondayOf(firstOpenDay()), -7), ym = addMonths(todayStr().slice(0, 7), -1);
  const x = have || { kind, name: state.me, ...(kind === "semana" ? { week } : KIND[kind].n ? { day: todayStr() } : { ym, win: { faltas: 4 } }) };
  openPack({ ...packOf(x), again: true });
}

let month = null;
export function renderCards() {
  const months = cardMonths(), today = todayStr();
  if (!months.includes(month)) month = months[0];
  const pre = isPre(month), live = month === months[0] && today <= END, list = pre ? founders() : state.players.map((p) => cardOf(p.name, month)).sort((a, b) => b.avg - a.avg || a.name.localeCompare(b.name));
  $("#view-cards").innerHTML = `${vhead("Cromos", icon("idcard", "gold"), true)}
    <div class="seg sm" role="group" aria-label="Qué cromos ver">${TABS.map(([k, t]) => `<button class="${k === tab ? "active" : ""}" aria-pressed="${k === tab}" data-cards-tab="${k}">${t}</button>`).join("")}</div>
    ${tab === "esp" ? specialsTab() : tab === "album" ? albumTab() : monthTab(months, pre, live, list)}`;
}
function monthTab(months, pre, live, list) {
  const today = todayStr(), hide = packMonth();
  return `${months.length > 1 ? `<div class="chips scroll-x cr-months">${months.map((m) => `<button class="chip ${m === month ? "active" : ""}" data-card-month="${m}">${isPre(m) ? "Estreno" : esc(cap(monthName(m)))}</button>`).join("")}</div>` : ""}
    <p class="muted small">${pre ? `Edición de estreno: cada carta es única y no habrá más.${today < START ? " Los cromos con números empiezan en enero." : ""}` : live ? "El mes en curso está en juego: los números cambian con cada entreno y se graban al acabar el mes." : "Colección cerrada. Así acabó cada uno."}</p>
    <div class="cromos">${list.map((c) => c.name === state.me && hide === month ? closedBtn(month) : `<button data-card="${esc(c.name)}" aria-label="Cromo de ${esc(c.name)}${pre ? "" : `, media ${c.avg}`}">${pre ? preCard(c.name) : dressed(c)}</button>`).join("")}</div>`;
}
export function openCard(name, ym) {
  const m = ym || month || cardMonths()[0];
  if (name === state.me && packMonth() === m) return openMine(m); // aún no lo ha abierto
  if (isPre(m)) return openSheet(`<div class="cr-open">${preCard(name, true)}<p class="center muted small">La lleva quien estaba en la cena del 30 de diciembre de 2026, la noche en que se abrió la app. Con lo que os juguéis aquí se paga la siguiente.</p><button class="btn ghost wide" data-close-sheet>Cerrar</button></div>`);
  openSheet(`<div class="cr-open">${monthBody(name, m)}<button class="btn ghost wide" data-close-sheet>Cerrar</button></div>`, "tall");
}
function monthBody(name, m, plain = false) {
  const c = cardOf(name, m), months = cardMonths().filter((x) => !isPre(x)), before = months[months.indexOf(m) + 1];
  const d = before ? c.avg - cardOf(name, before).avg : 0;
  const by = !plain && c.tier !== "supreme" && effectOn(name, "cromo"), skin = !plain && c.tier !== "supreme" && skinOf(name);
  return `${plain ? cardHtml(c, true) : dressed(c, true)}
    ${skin ? `<p class="center muted small">${by ? `${esc(by.player)} le ha puesto «${esc(skinName(skin))}» hasta el ${esc(shortDay(dayOfTs(by.ends_at)))}. Los números son los suyos.` : `Aspecto: ${esc(skinName(skin))}. Es de la tienda.`}</p>` : ""}
    ${before ? `<p class="center small ${d < 0 ? "cr-down" : d ? "cr-up" : "muted"}">${d ? `${d > 0 ? "Sube" : "Baja"} ${Math.abs(d)} desde ${esc(monthName(before))}` : `Igual que en ${esc(monthName(before))}`}</p>` : ""}
    ${whyList(c)}
    <p class="muted xs">La asistencia es casi la mitad de la media. Bronce hasta 64, plata desde 65, oro desde 75 y leyenda desde 90. El 99 es otra historia: cinco entrenos por semana todo el mes, nueve semanas seguidas cumpliendo y ninguna rajada.</p>`;
}
export function onCardClick(q) {
  let b;
  if ((b = q("[data-card-month]"))) { month = b.dataset.cardMonth; renderCards(); return true; }
  if ((b = q("[data-cards-tab]"))) { tab = b.dataset.cardsTab; renderCards(); return true; }
  if ((b = q("[data-cards-sort]"))) { sort = b.dataset.cardsSort; more = false; renderCards(); return true; }
  if (q("[data-cards-more]")) { more = true; renderCards(); return true; }
  if ((b = q("[data-try]"))) { tryPack(b.dataset.try); return true; }
  if ((b = q("[data-album]"))) { openAlbum(b.dataset.album, Number(b.dataset.i || 0)); return true; }
  if ((b = q("[data-special]"))) { const x = allSpecials().find((y) => `${y.name}|${y.key}` === b.dataset.special); if (x) openSheet(`<div class="cr-open">${spBody(x)}<button class="btn ghost wide" data-close-sheet>Cerrar</button></div>`, "tall"); return true; }
  if ((b = q("[data-pack]"))) { openMine(b.dataset.pack); return true; }
  if ((b = q("[data-card]"))) { openCard(b.dataset.card, b.dataset.now === undefined ? null : cardMonths()[0]); return true; }
  return false;
}
