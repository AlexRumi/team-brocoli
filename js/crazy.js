/* ------------------------------------------------------------------ */
/*  SEMANA LOCA: las reglas y lo que lleva ganado cada uno.              */
/*  Reglas y pagos, también en la base de datos (_crazy_rules y          */
/*  _crazy_calc, v30): si cambia algo, en los dos sitios.                */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, GOAL } from "./state.js";
import { addDays, mondayOf, todayStr, daysBetween, dayOfTs, timeFmt, maxDay, minDay } from "./util.js";

export const CRAZY = {
  madrugon: { ic: "clock", t: "El madrugón", d: "Cada entreno subido antes de las 9:00 de la mañana da 75 brocoins", pay: 75 },
  finde: { ic: "calendar", t: "Finde de penitencia", d: "Cada entreno del sábado o del domingo da 75 brocoins", pay: 75 },
  pareja: { ic: "handshake", t: "Mejor acompañado", d: "Cada día que entrenes con otro del grupo te da 75 brocoins. Hay que etiquetarse y subirlo los dos", pay: 75 },
  todos: { ic: "users", t: "Todos o ninguno", d: "Si cumplís todos la semana, 200 brocoins para cada uno. Si falla uno, nada", pay: 200 },
  extra: { ic: "plus", t: "Horas extra", d: "A partir del cuarto entreno, cada uno da 100 brocoins", pay: 100 },
  seguidos: { ic: "flame", t: "Tres del tirón", d: "Entrenar tres días seguidos da 200 brocoins. Solo se cobra una vez", pay: 200 },
};

// Días entrenados por alguien en una semana (sin los anulados en un juicio)
export const daysIn = (name, mon) => { const to = addDays(mon, 6); return [...(state.stats?.byName[name]?.allDays || [])].filter((d) => d >= mon && d <= to).sort(); };

// Entrenos que le faltan para cumplir esa semana
function lacks(name, mon) {
  const s = state.stats.byName[name], from = maxDay(mon, maxDay(CONFIG.SEASON_START, state.players.find((p) => p.name === name)?.joined || mon)), to = minDay(addDays(mon, 6), CONFIG.SEASON_END);
  if (from > to) return 0;
  const off = [...s.justified].filter((d) => d >= from && d <= to).length;
  return Math.max(0, Math.round((GOAL * (daysBetween(from, to) + 1)) / 7) - off - daysIn(name, mon).filter((d) => d >= from && d <= to).length);
}

// { nombre: brocoins } con lo subido hasta ahora
export function crazyPays(rule, mon) {
  const to = addDays(mon, 6), names = state.players.map((p) => p.name), inWeek = state.checkins.filter((c) => c.day >= mon && c.day <= to), has = (n, d) => inWeek.some((c) => c.player === n && c.day === d);
  const all = rule === "todos" && inWeek.length > 0 && names.every((n) => !lacks(n, mon));
  const times = {
    madrugon: (n) => inWeek.filter((c) => c.player === n && dayOfTs(c.created_at) === c.day && timeFmt.format(new Date(c.created_at)) < "09:00").length,
    finde: (n) => daysIn(n, mon).filter((d) => d >= addDays(mon, 5)).length,
    pareja: (n) => new Set(inWeek.flatMap((c) => (c.mates || []).filter((m) => m !== c.player && has(m, c.day) && (m === n || c.player === n)).map(() => c.day))).size,
    todos: () => (all ? 1 : 0),
    extra: (n) => Math.max(0, daysIn(n, mon).length - 3),
    seguidos: (n) => (daysIn(n, mon).some((d, i, l) => l[i + 1] === addDays(d, 1) && l[i + 2] === addDays(d, 2)) ? 1 : 0),
  }[rule];
  return Object.fromEntries(names.map((n) => [n, CRAZY[rule].pay * times(n)]));
}
// Los que faltan por cumplir (solo para «Todos o ninguno»)
export const crazyLate = (mon) => state.players.map((p) => p.name).filter((n) => lacks(n, mon));
export const crazyNow = () => (state.shop?.crazy || []).find((c) => c.week === mondayOf(todayStr()) && CRAZY[c.rule]) || null;
