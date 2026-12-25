/* ------------------------------------------------------------------ */
/*  Estadísticas, categorías del reglamento, rankings por periodo,       */
/*  logros, retos y Wrapped. Todo se calcula a partir de los datos       */
/*  reales: nada se inventa ni se guarda aparte.                         */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, GOAL, JUDGE_MS, APPEAL_MS, DEMO } from "./state.js";
import { todayStr, dayOfTs, firstOpenDay, addDays, mondayOf, daysBetween, monthName, maxDay, minDay, plural, joinNames, addMonths, dowIndex, parseDay, shortDay, niceDay, weekRange, openDayOf } from "./util.js";

// Juicio: cada ronda dura JUDGE_HOURS. Gana la mayoría de los compañeros;
// si al cerrar no hay mayoría, decide quién tiene más votos (empate = se acepta).
export function roundResult(e, round) {
  const votes = (e.votes || []).filter((v) => v.round === round);
  const yes = votes.filter((v) => v.accept), no = votes.filter((v) => !v.accept);
  const need = Math.floor((state.players.length - 1) / 2) + 1;
  const endsAt = new Date(new Date(round === 1 ? e.created_at : e.appeal_at).getTime() + JUDGE_MS);
  const closed = Date.now() > endsAt.getTime();
  let res = "pending";
  if (no.length >= need) res = "rejected";
  else if (yes.length >= need) res = "accepted";
  else if (closed) res = no.length > yes.length ? "rejected" : "accepted";
  return { res, yes, no, need, endsAt, closed };
}
export function verdict(e) {
  const r1 = roundResult(e, 1);
  if (!e.appeal_at) return { status: r1.res, round: 1, cur: r1, r1 };
  const r2 = roundResult(e, 2);
  return { status: r2.res, round: 2, cur: r2, r1 };
}
// Rechazada en la primera votación y dentro de plazo
export const canAppealExcuse = (e, v = verdict(e)) => v.status === "rejected" && v.round === 1 && Date.now() < Date.parse(e.created_at) + APPEAL_MS;
export const excuseValid = (e) => verdict(e).status !== "rejected";

// Justificación de varios días (vacaciones o lesión): day → day_end, los dos incluidos
export const excuseEnd = (e) => e.day_end || e.day;
export const excuseLabel = (e) => ({ vacaciones: "Vacaciones", lesion: "Lesión" })[e.kind] || "";
const span = (e, f) => (e.day_end ? `del ${f(e.day)} al ${f(e.day_end)}` : `del ${f(e.day)}`);
// "la falta del vie, 25 dic" · "las vacaciones del 3 ene al 17 ene" · "la lesión del 3 ene al 17 ene"
export const excuseWhat = (e) => (e.kind === "vacaciones" ? `las vacaciones ${span(e, shortDay)}` : e.kind === "lesion" ? `la lesión ${span(e, shortDay)}` : `la falta ${span(e, niceDay)}`);
const excuseDays = (e) => Array.from({ length: daysBetween(e.day, excuseEnd(e)) + 1 }, (_, i) => addDays(e.day, i));
// De vacaciones o lesionado ese día (con la justificación aceptada o en votación)
export const awayOn = (name, day) => state.excuses.find((e) => e.player === name && e.day_end && e.day <= day && e.day_end >= day && excuseValid(e));

// Pendiente de mí: juicios ajenos abiertos sin mi voto
export function juiciosToVote() {
  return state.excuses.filter((e) => {
    if (e.player === state.me) return false;
    const v = verdict(e);
    return v.status === "pending" && ![...v.cur.yes, ...v.cur.no].some((x) => x.voter === state.me);
  });
}

// Juicio a un fichaje: no votan ni el acusado ni quien denuncia. El empate es inocente.
export function trialVerdict(t) {
  const need = Math.floor((state.players.length - 2) / 2) + 1;
  const round = (n) => {
    const vs = (t.votes || []).filter((v) => v.round === n), guilty = vs.filter((v) => v.guilty), innocent = vs.filter((v) => !v.guilty);
    const endsAt = new Date(Date.parse(n === 1 ? t.created_at : t.appeal_at) + JUDGE_MS);
    const res = guilty.length >= need ? "guilty" : innocent.length >= need ? "innocent" : Date.now() <= endsAt.getTime() ? "pending" : guilty.length > innocent.length ? "guilty" : "innocent";
    return { res, guilty, innocent, need, endsAt };
  };
  const r1 = round(1), cur = t.appeal_at ? round(2) : r1;
  return { status: cur.res, round: t.appeal_at ? 2 : 1, cur, r1 };
}
export const trialsToVote = () => state.trials.filter((t) => {
  if (t.player === state.me || t.accuser === state.me) return false;
  const v = trialVerdict(t);
  return v.status === "pending" && ![...v.cur.guilty, ...v.cur.innocent].some((x) => x.voter === state.me);
});

/* ---------------- Las tres temporadas del año ---------------- */
// SEASON_START y SEASON_END marcan el año entero, que decide la cena. Dentro van tres temporadas de semanas completas
export const SEASONS = (() => {
  const start = CONFIG.SEASON_START, end = CONFIG.SEASON_END, weeks = Math.ceil((daysBetween(start, end) + 1) / 7);
  const cut = DEMO ? [6, 12] : [Math.round(weeks / 3), Math.round((2 * weeks) / 3)]; // en la demo, las dos primeras ya han terminado
  const from = [start, ...cut.map((w) => addDays(start, 7 * w))];
  return from.map((d, i) => ({ n: i + 1, from: d, to: i < 2 ? addDays(from[i + 1], -1) : end }));
})();
export const seasonOn = (day) => [...SEASONS].reverse().find((s) => s.from <= day) || SEASONS[0];
export const seasonName = (s) => `${s.n}.ª temporada`;

// La cena se decide con las semanas ya cerradas ese día: hasta el domingo anterior. Si cae después de la última, cuentan todas
export const dinnerCut = () => (state.dinner ? minDay(addDays(mondayOf(state.dinner), -1), CONFIG.SEASON_END) : CONFIG.SEASON_END);
export const dinnerDone = () => firstOpenDay() > dinnerCut();

/* ---------------- Entrenar juntos ---------------- */
export const withMates = (c) => (c.mates?.length ? ` con ${joinNames(c.mates)}` : "");
// Días que cada pareja ha entrenado junta: [{ a, b, n }]. Solo cuentan si los dos han subido su entreno ese día
function computePairs(byName, from, to = CONFIG.SEASON_END) {
  const days = {};
  for (const c of state.checkins) {
    if (c.day < from || c.day > to) continue;
    for (const m of c.mates || []) if (byName[c.player] && byName[m]?.days.has(c.day)) (days[JSON.stringify([c.player, m].sort())] ??= new Set()).add(c.day);
  }
  return Object.entries(days).map(([k, d]) => { const [a, b] = JSON.parse(k); return { a, b, n: d.size }; }).sort((x, y) => y.n - x.n || x.a.localeCompare(y.a));
}

/* ---------------- Estadísticas oficiales (sin cambios de reglas) ---------------- */
export function computeStats() {
  // Un fichaje declarado culpable no cuenta en ningún sitio
  const annulled = new Set(state.trials.filter((t) => trialVerdict(t).status === "guilty").map((t) => t.checkin_id));
  state.checkins = state.allCheckins.filter((c) => !annulled.has(c.id));
  const today = todayStr();
  const yesterday = addDays(today, -1);
  const start = CONFIG.SEASON_START, end = CONFIG.SEASON_END;
  const thisMonday = mondayOf(today), season = seasonOn(today);
  const names = state.players.map((p) => p.name);

  // El Comeback: último mes cerrado frente al anterior (ambos dentro del periodo)
  const curMonth = today.slice(0, 7);
  const prevMonth = addDays(curMonth + "-01", -1).slice(0, 7);
  const prevPrevMonth = addDays(prevMonth + "-01", -1).slice(0, 7);
  const comebackReady = prevPrevMonth >= start.slice(0, 7) && prevMonth <= end.slice(0, 7);

  const dayOf = Object.fromEntries(state.checkins.map((c) => [c.id, c.day]));
  const stats = names.map((name) => {
    const days = new Set(state.checkins.filter((c) => c.player === name && c.day <= end).map((c) => c.day));
    const justified = new Set(state.excuses.filter((e) => e.player === name && excuseValid(e)).flatMap(excuseDays).filter((d) => !days.has(d)));
    const inSeason = [...days].filter((d) => d >= start).length;

    // Semanas terminadas: cada entrenamiento por debajo del mínimo es 1 falta
    const weeks = [];
    let faltas = 0, required = 0, achieved = 0, streak = 0, bestStreak = 0;
    const streakReached = {}; // {5: "AAAA-MM-DD"} día en que se alcanzó esa racha
    // Quien entra con la temporada empezada cuenta desde el día en que se unió
    const since = maxDay(start, state.players.find((p) => p.name === name)?.joined || start);
    for (let w = mondayOf(since); w <= end; w = addDays(w, 7)) {
      const from = maxDay(w, since), to = minDay(addDays(w, 6), end);
      if (to >= firstOpenDay()) break; // el domingo se puede subir hasta las 2:00 del lunes
      const span = daysBetween(from, to) + 1;
      let n = 0, j = 0;
      for (let d = from; d <= to; d = addDays(d, 1)) { if (days.has(d)) n++; else if (justified.has(d)) j++; }
      const goal = Math.max(0, Math.round((GOAL * span) / 7) - j);
      const missing = Math.max(0, goal - n);
      faltas += missing; required += goal; achieved += Math.min(n, goal);
      if (missing > 0) streak = 0; else if (goal > 0 || n > 0) streak++;
      bestStreak = Math.max(bestStreak, streak);
      if (!streakReached[streak]) streakReached[streak] = to;
      weeks.push({ w, to, n, j, goal, missing });
    }

    let week = 0, weekJ = 0;
    for (let i = 0; i < 7; i++) { const d = addDays(thisMonday, i); if (days.has(d)) week++; else if (justified.has(d)) weekJ++; }

    // Mínimo de esta semana. Quien se une a mitad de semana tiene uno menor, el mismo con el que se cerrará
    const wFrom = maxDay(thisMonday, since), wTo = minDay(addDays(thisMonday, 6), end);
    const weekGoal = Math.max(0, (today < start || wFrom > wTo ? GOAL : Math.round((GOAL * (daysBetween(wFrom, wTo) + 1)) / 7)) - weekJ);

    // En pretemporada se ve lo de estos días; después, solo cuenta lo de este año (counts) o lo de esta temporada (inSea)
    const counts = (d) => d <= end && (today < start || d >= start);
    const inSea = (d) => d <= season.to && (today < start || d >= season.from);
    // El Fantasma: excusas que no colaron + planes de "Hoy voy" cancelados el mismo día.
    const cancels = state.plans.filter((p) => p.player === name && counts(p.day) && p.cancelled_at && !days.has(p.day))
      .concat(state.excuses.filter((e) => e.player === name && counts(e.day) && !excuseValid(e)));

    // Lo de la temporada en juego: es lo que reparte los títulos y el puesto
    const sw = weeks.filter((w) => w.to >= season.from && w.to <= season.to), sReq = sw.reduce((a, w) => a + w.goal, 0);
    let sStreak = 0, sRun = 0;
    for (const w of sw) { sRun = w.missing > 0 ? 0 : sRun + (w.goal > 0 || w.n > 0 ? 1 : 0); sStreak = Math.max(sStreak, sRun); }
    const sea = { n: [...days].filter((d) => d >= season.from && d <= season.to).length, faltas: sw.reduce((a, w) => a + w.missing, 0), bestStreak: sStreak,
      pct: sReq ? Math.round((100 * sw.reduce((a, w) => a + Math.min(w.n, w.goal), 0)) / sReq) : null, cancels: cancels.filter((x) => inSea(x.day)).length };

    const inMonth = (ym) => [...days].filter((d) => d.startsWith(ym)).length;
    const comeback = comebackReady ? inMonth(prevMonth) - inMonth(prevPrevMonth) : 0;

    const myCheckinIds = new Set(state.checkins.filter((c) => c.player === name).map((c) => c.id));
    const kudosGiven = state.kudos.filter((k) => k.player === name && !myCheckinIds.has(k.checkin_id)).length;
    const motivation = state.kudos.filter((k) => k.player === name && !myCheckinIds.has(k.checkin_id) && inSea(dayOf[k.checkin_id] || "")).length;
    const kudosReceived = state.kudos.filter((k) => k.player !== name && myCheckinIds.has(k.checkin_id)).length;
    const messages = state.messageCounts[name] || 0;
    const allDays = new Set(state.checkins.filter((c) => c.player === name).map((c) => c.day));

    return {
      name, sea, dinF: weeks.filter((w) => w.to <= dinnerCut()).reduce((a, w) => a + w.missing, 0), days, allDays, justified, weeks, faltas, required, achieved, streakReached,
      pct: required ? Math.round((100 * achieved) / required) : null,
      total: inSeason, allTime: days.size, week, weekJ, weekGoal, streak, bestStreak,
      cancels: cancels.length, comeback, kudosGiven, kudosReceived, messages, motivation,
      // ya fichado aunque se lo hayan anulado: solo hay un fichaje por día
      didToday: state.allCheckins.some((c) => c.player === name && c.day === today), didYesterday: state.allCheckins.some((c) => c.player === name && c.day === yesterday),
    };
  });

  const preseason = today < start;
  const attendance = (s) => (preseason ? s.allTime : s.sea.n);
  stats.forEach((s) => (s.attendance = attendance(s)));

  // Ranking: más asistencias primero; si empatan, menos faltas
  stats.sort((a, b) => b.attendance - a.attendance || a.sea.faltas - b.sea.faltas || a.name.localeCompare(b.name));

  const leaders = (key, min = 1) => {
    const val = typeof key === "function" ? key : (s) => s[key], best = Math.max(...stats.map(val));
    return best >= min ? stats.filter((s) => val(s) === best).map((s) => s.name) : [];
  };
  const named = Object.fromEntries(stats.map((s) => [s.name, s])), pairs = computePairs(named, preseason ? "0000-01-01" : start);
  const sPairs = computePairs(named, preseason ? "0000-01-01" : season.from, season.to), duo = sPairs.filter((p) => p.n >= 2 && p.n === sPairs[0].n);
  const awards = [
    { key: "rey", emoji: "👑", name: "Rey del Gym", desc: "Más asistencias válidas.", who: leaders("attendance"), unit: (s) => plural(s.attendance, "entreno", "entrenos") },
    { key: "loser", emoji: "💀", name: "Fucking Loser", desc: "Más faltas injustificadas en la temporada. Quien más tenga de media en las tres paga la mitad de la cena de Navidad.", who: leaders((s) => s.sea.faltas), unit: (s) => plural(s.sea.faltas, "falta", "faltas") },
    { key: "constante", emoji: "🔥", name: "El Más Constante", desc: "Mejor racha de semanas seguidas cumpliendo el mínimo.", who: leaders((s) => s.sea.bestStreak), unit: (s) => plural(s.sea.bestStreak, "semana", "semanas") },
    { key: "fantasma", emoji: "👻", name: "El Fantasma", desc: "Más excusas que no colaron en el juicio y planes cancelados el mismo día.", who: leaders((s) => s.sea.cancels), unit: (s) => plural(s.sea.cancels, "espantada", "espantadas") },
    { key: "comeback", emoji: "🚀", name: "El Comeback", desc: comebackReady ? `El que más ha mejorado en ${monthName(prevMonth)} frente a ${monthName(prevPrevMonth)}.` : "El que más mejora de un mes al siguiente. Se decide al cerrar el segundo mes del año.", who: leaders("comeback"), unit: (s) => `+${s.comeback} entrenos` },
    { key: "motivador", emoji: "📣", name: "El Motivador", desc: "El que más anima: más ánimos 💪 dados en fotos ajenas.", who: leaders("motivation"), unit: (s) => plural(s.motivation, "ánimo", "ánimos") },
    { key: "pareja", emoji: "🤝", name: "La Parejita", desc: "Los dos que más días han entrenado juntos (dos como mínimo). Hay que etiquetarse al subir la foto y que los dos suban su entreno.", who: [...new Set(duo.flatMap((p) => [p.a, p.b]))], label: duo.map((p) => `${p.a} y ${p.b}`).join(" · "), unit: () => plural(duo[0].n, "día juntos", "días juntos") },
  ];
  const byName = Object.fromEntries(stats.map((s) => [s.name, s]));
  const reyWho = awards[0].who, loserWho = awards[1].who, dinnerWho = leaders("dinF"); // dinnerWho: el del año, que paga la cena
  let mid = -1, midPos = 0;
  setPos(stats, (s) => s.attendance, (s) => s.sea.faltas);
  stats.forEach((s) => {
    s.badges = awards.filter((a) => a.who.includes(s.name)).map((a) => a.emoji);
    s.awardKeys = awards.filter((a) => a.who.includes(s.name)).map((a) => a.key);
    if (loserWho.includes(s.name)) s.title = "💀 Fucking Loser";
    else if (reyWho.includes(s.name)) s.title = "👑 Rey del Gym";
    else if (!reyWho.length && !loserWho.length) s.title = "🥚 Por estrenar";
    else {
      if (s.pos !== midPos) { mid++; midPos = s.pos; } // los empatados comparten título
      s.title = CONFIG.MIDDLE_TITLES[Math.min(mid, CONFIG.MIDDLE_TITLES.length - 1)];
    }
  });

  const result = { stats, byName, awards, pairs, today, preseason, season, loserWho, reyWho, dinnerWho };
  result.remontada = computeRemontada(result);
  return result;
}

// Puestos de una lista ya ordenada: quien empata a entrenos y a faltas comparte puesto (1, 1, 3…)
function setPos(rows, n, f = (r) => r.faltas) {
  rows.forEach((r, i) => { const p = rows[i - 1]; r.pos = p && n(p) === n(r) && f(p) === f(r) ? p.pos : i + 1; });
}

/* ---------------- Racha del grupo ---------------- */
// Semanas cerradas seguidas en que han cumplido todos. before: la racha que había antes de la última semana
export function groupStreak(upTo = "9999") {
  const by = {};
  for (const s of state.stats.stats) for (const w of s.weeks) if (w.to <= upTo) {
    const g = (by[w.to] ??= { w: w.w, to: w.to, bad: [], any: false });
    if (w.missing) g.bad.push(s.name);
    if (w.n || w.goal) g.any = true;
  }
  const weeks = Object.values(by).sort((a, b) => a.to.localeCompare(b.to));
  let streak = 0, best = 0, before = 0;
  const breaks = {};
  for (const g of weeks) {
    before = streak;
    if (g.bad.length) { streak = 0; for (const n of g.bad) breaks[n] = (breaks[n] || 0) + 1; } else if (g.any) streak++;
    best = Math.max(best, streak);
  }
  return { weeks, streak, best, before, breaks, perfect: weeks.filter((g) => g.any && !g.bad.length).length, last: weeks.at(-1) || null, broken: [...weeks].reverse().find((g) => g.bad.length) || null };
}

/* ---------------- Rankings por periodo (solo para consultar) ---------------- */
// Cuenta entrenos en [from, to] y faltas de las semanas cerradas que terminan en ese tramo.
function rankRows(from, to, { weekMode = false } = {}) {
  const st = state.stats;
  const rows = st.stats.map((s) => {
    let n = 0;
    for (const d of s.allDays) if (d >= from && d <= to) n++;
    const ws = s.weeks.filter((w) => w.to >= from && w.to <= to);
    const faltas = ws.reduce((a, w) => a + w.missing, 0);
    const req = ws.reduce((a, w) => a + w.goal, 0);
    const ach = ws.reduce((a, w) => a + Math.min(w.n, w.goal), 0);
    let pct = req ? Math.round((100 * ach) / req) : null;
    if (weekMode) { const g = s.weekGoal; pct = g ? Math.min(100, Math.round((100 * n) / g)) : 100; }
    return { name: s.name, n, faltas, pct, title: s.title, weekMode };
  });
  rows.sort((a, b) => b.n - a.n || a.faltas - b.faltas || a.name.localeCompare(b.name));
  setPos(rows, (r) => r.n);
  return rows;
}

export const RANK_FILTERS = [
  { key: "general", label: "General" },
  { key: "season", label: "Temporada" },
  { key: "month", label: "Mes" },
  { key: "week", label: "Semana" },
];

export function rankingFor(kind) {
  const { today, preseason, season, stats } = state.stats;
  const start = CONFIG.SEASON_START;
  let rows, prev, note;
  if (kind === "season") {
    // Clasificación oficial: mismo orden que el reglamento
    rows = stats.map((s) => ({ name: s.name, n: s.attendance, faltas: s.sea.faltas, pct: s.sea.pct, title: s.title, pos: s.pos }));
    const from = preseason ? "0000-01-01" : season.from, cut = addDays(today, -7);
    prev = cut >= from ? rankRows(from, cut) : null;
    note = preseason ? "Pretemporada: cuentan todos los entrenos, sin faltas." : `${seasonName(season)}, del ${shortDay(season.from)} al ${shortDay(season.to)}. Cambio respecto a hace una semana.`;
  } else if (kind === "general") {
    rows = generalRanking();
    prev = preseason ? rankRows("0000-01-01", addDays(today, -7)) : addDays(today, -7) >= start ? rankRows(start, addDays(today, -7)) : null;
    note = preseason ? "Pretemporada: cuentan todos los entrenos, sin faltas." : "La media de las temporadas del año, contando la que está en juego.";
  } else if (kind === "month") {
    const ym = today.slice(0, 7);
    rows = rankRows(ym + "-01", today);
    const pm = addMonths(ym, -1);
    prev = rankRows(pm + "-01", addDays(ym + "-01", -1));
    note = `Solo ${monthName(ym)}. Faltas de las semanas ya cerradas. Cambio respecto a ${monthName(pm)}.`;
  } else {
    const mon = mondayOf(today);
    rows = rankRows(mon, today, { weekMode: true });
    prev = rankRows(addDays(mon, -7), addDays(mon, -1));
    note = "Semana en curso: las faltas se cuentan al cerrar el domingo. % = progreso hacia el mínimo.";
  }
  const prevHasData = prev && prev.some((r) => r.n > 0);
  rows.forEach((r) => {
    const p = prevHasData ? prev.find((x) => x.name === r.name) : null;
    r.delta = p ? p.pos - r.pos : null;
  });
  return { rows, note };
}

// Entrenos y faltas de una temporada
export const seasonRanking = (s, last = s.to) => rankRows(s.from, minDay(s.to, last));
// El año entero y su media por temporada empezada. Se divide igual para todos: gana y pierde el mismo que en el total del año
export function generalRanking() {
  const { today, preseason, stats, dinnerWho } = state.stats, k = Math.max(1, SEASONS.filter((s) => s.from <= today).length);
  const rows = rankRows(preseason ? "0000-01-01" : CONFIG.SEASON_START, minDay(today, dinnerCut())), best = Math.max(1, ...rows.map((r) => r.n));
  return rows.map((r) => ({ ...r, avgN: r.n / k, avgF: r.faltas / k, avg: !preseason && k > 1,
    title: dinnerWho.includes(r.name) && dinnerWho.length < stats.length ? "💀 Loser máximo" : !preseason && r.n === best ? "👑 Rey del año" : "" }));
}
export const fmtAvg = (x) => x.toLocaleString("es-ES", { maximumFractionDigits: 1 });

// Mayor remontada: puestos ganados desde el peor puesto semanal de la temporada en juego hasta ahora.
function computeRemontada(st) {
  const { from: start, to: end } = st.season;
  if (st.preseason) return { who: [], by: {} };
  const weekEnds = st.stats.map((x) => x.weeks).reduce((a, b) => (b.length > a.length ? b : a), []).map((w) => w.to).filter((to) => to >= start && to <= end);
  const worst = {};
  const tmp = state.stats; state.stats = st; // rankRows usa state.stats
  for (const to of weekEnds) for (const r of rankRows(start, to)) worst[r.name] = Math.max(worst[r.name] || 0, r.pos);
  state.stats = tmp;
  const by = {};
  st.stats.forEach((s) => (by[s.name] = Math.max(0, (worst[s.name] || s.pos) - s.pos)));
  const best = Math.max(0, ...Object.values(by));
  return { who: best > 0 ? Object.keys(by).filter((n) => by[n] === best) : [], by, best };
}

export const monthRanking = (ym) => rankRows(maxDay(ym + "-01", CONFIG.SEASON_START), minDay(addDays(addMonths(ym, 1) + "-01", -1), CONFIG.SEASON_END));

/* ---------------- Series para estadísticas ---------------- */
export function monthlyCounts(name, fromYm, toYm) {
  const out = [];
  const set = name ? state.stats.byName[name]?.allDays || new Set() : null;
  for (let ym = fromYm; ym <= toYm; ym = addMonths(ym, 1)) {
    let n = 0;
    if (set) { for (const d of set) if (d.startsWith(ym)) n++; }
    else n = state.checkins.filter((c) => c.day.startsWith(ym)).length;
    out.push({ ym, n });
  }
  return out;
}

export function yearSummary(name, year) {
  const today = todayStr();
  const s = state.stats.byName[name];
  const y = String(year);
  const lastYm = today.slice(0, 4) === y ? today.slice(0, 7) : y + "-12";
  const months = today.slice(0, 4) < y ? [] : monthlyCounts(name, y + "-01", lastYm);
  // Solo cuenta desde que el grupo empezó a usar la app (o desde el inicio del periodo)
  const firstDay = state.checkins.reduce((a, c) => (c.day < a ? c.day : a), CONFIG.SEASON_START);
  const closed = months.filter((m) => m.ym < today.slice(0, 7) && m.ym >= firstDay.slice(0, 7));
  const total = [...s.allDays].filter((d) => d.startsWith(y)).length;
  const from = maxDay(y + "-01-01", firstDay), to = minDay(today, y + "-12-31");
  const weeksElapsed = to >= from ? Math.max(1, Math.ceil((daysBetween(from, to) + 1) / 7)) : 0;
  const best = closed.length ? closed.reduce((a, b) => (b.n > a.n ? b : a)) : null;
  const worst = closed.length ? closed.reduce((a, b) => (b.n < a.n ? b : a)) : null;
  const ws = s.weeks.filter((w) => w.to.startsWith(y));
  const req = ws.reduce((a, w) => a + w.goal, 0), ach = ws.reduce((a, w) => a + Math.min(w.n, w.goal), 0);
  let bestStreak = 0, run = 0;
  for (const w of ws) { if (w.missing > 0) run = 0; else if (w.goal > 0 || w.n > 0) run++; bestStreak = Math.max(bestStreak, run); }
  return {
    months, total, weeksElapsed,
    avgWeek: weeksElapsed ? total / weeksElapsed : 0,
    best, worst, pct: req ? Math.round((100 * ach) / req) : null,
    faltas: ws.reduce((a, w) => a + w.missing, 0), bestStreak,
  };
}

/* ---------------- Logros y medallas ---------------- */
// shape: hex | shield | crown | star ; tier: bronze | silver | gold | green | red
export const MEDALS = [
  { id: "m1", name: "Primer entrenamiento", desc: "Sube tu primer entreno.", shape: "hex", tier: "green", label: "1", n: 1 },
  { id: "m10", name: "10 entrenamientos", desc: "10 entrenos subidos.", shape: "hex", tier: "bronze", label: "10", n: 10 },
  { id: "m25", name: "25 entrenamientos", desc: "25 entrenos subidos.", shape: "hex", tier: "silver", label: "25", n: 25 },
  { id: "m50", name: "50 entrenamientos", desc: "50 entrenos subidos.", shape: "hex", tier: "gold", label: "50", n: 50 },
  { id: "m100", name: "100 entrenamientos", desc: "100 entrenos. Leyenda del Team Brócoli.", shape: "hex", tier: "legend", label: "100", n: 100 },
  { id: "s5", name: "5 semanas seguidas", desc: "Cinco semanas consecutivas cumpliendo el mínimo.", shape: "shield", tier: "silver", glyph: "🔥", streak: 5 },
  { id: "s10", name: "10 semanas seguidas", desc: "Diez semanas consecutivas cumpliendo el mínimo.", shape: "shield", tier: "gold", glyph: "🔥", streak: 10 },
  { id: "full", name: "Semana a tope", desc: "5 o más entrenos en una misma semana.", shape: "shield", tier: "bronze", glyph: "⚡" },
  { id: "clean", name: "Expediente limpio", desc: "Al menos 4 semanas cerradas y ninguna falta en todo el año.", shape: "shield", tier: "green", glyph: "✨" },
  { id: "idol", name: "Ídolo del vestuario", desc: "Recibe 10 ánimos 💪 en tus fotos.", shape: "star", tier: "bronze", glyph: "💪" },
  { id: "rey", name: "Rey del Gym", desc: "Ahora mismo eres quien más asistencias tiene en la temporada.", shape: "crown", tier: "gold", glyph: "👑", live: true },
  { id: "constante", name: "Mejor racha", desc: "Tienes la mejor racha del grupo (El Más Constante).", shape: "crown", tier: "silver", glyph: "🔥", live: true },
  { id: "remontada", name: "Mayor remontada", desc: "Quien más puestos ha escalado desde su peor semana de la temporada.", shape: "crown", tier: "bronze", glyph: "📈", live: true },
  { id: "comeback", name: "El Comeback", desc: "El que más ha mejorado de un mes cerrado al siguiente.", shape: "crown", tier: "green", glyph: "🚀", live: true },
  { id: "motivador", name: "El Motivador", desc: "El que más anima al grupo.", shape: "crown", tier: "green", glyph: "📣", live: true },
  { id: "loser", name: "Fucking Loser", desc: "La medalla que nadie quiere: más faltas injustificadas en la temporada.", shape: "crown", tier: "red", glyph: "💀", live: true, shame: true },
  // Ocultas: salen como «???» hasta que alguien del grupo las gana
  { id: "x1", secret: true, name: "El gallo del corral", desc: "Subir un entreno antes de las 8 de la mañana.", shape: "star", tier: "gold", glyph: "🐓" },
  { id: "x2", secret: true, name: "Por los pelos", desc: "Subir tres entrenos pasada la medianoche, antes de las 2:00.", shape: "star", tier: "silver", glyph: "🦉" },
  { id: "x3", secret: true, name: "Ni en festivo", desc: "Entrenar en Navidad, Año Nuevo o Reyes.", shape: "star", tier: "red", glyph: "🎄" },
  { id: "x4", secret: true, name: "Domingo de resurrección", desc: "Entrenar cuatro domingos.", shape: "hex", tier: "silver", glyph: "🪦" },
  { id: "x5", secret: true, name: "Sin días libres", desc: "Entrenar los siete días de una semana.", shape: "shield", tier: "legend", glyph: "🤖" },
  { id: "x6", secret: true, name: "Despertado a toques", desc: "Entrenar el mismo día que te dan un toque.", shape: "hex", tier: "bronze", glyph: "⏰" },
  { id: "x7", secret: true, name: "Pico de oro", desc: "Darle la vuelta a un juicio en el último recurso.", shape: "crown", tier: "gold", glyph: "🦜" },
  { id: "x8", secret: true, name: "Falso testigo", desc: "Perder dos denuncias que pusiste tú.", shape: "crown", tier: "red", glyph: "🤥" },
  { id: "x9", secret: true, name: "La manada", desc: "Que entrenéis todos el mismo día.", shape: "star", tier: "green", glyph: "🐺" },
  { id: "x10", secret: true, name: "Número redondo", desc: "Llegar a 69 entrenos.", shape: "hex", tier: "legend", glyph: "😏" },
  // La demo no destripa las de verdad: enseña una inventada
  ...(DEMO ? [{ id: "x0", secret: true, name: "Medalla de mentira", desc: "Solo existe en la demo, para ver cómo queda una oculta cuando alguien la destapa.", shape: "star", tier: "gold", glyph: "🥸" }] : []),
];

// Quién ha ganado cada medalla oculta: { x1: { Alex: { day, at } } }. Se calcula una vez por cada carga
const secretMemo = new WeakMap();
function secretWins() {
  if (secretMemo.has(state.stats)) return secretMemo.get(state.stats);
  if (DEMO) { const c = state.checkins.find((x) => x.player === state.players[0]?.name); return c ? { x0: { [c.player]: { day: c.day, at: null } } } : {}; }
  const wins = {}, win = (id, name, c) => { (wins[id] ??= {})[name] ??= { day: c.day || dayOfTs(c.at), at: c.created_at || c.at || null }; };
  const hour = (ts) => Number(new Date(ts).toLocaleString("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hourCycle: "h23" }));
  const byDay = {};
  // Cuándo se decidió un juicio: con el voto que dio la mayoría o, si no la hubo, al acabar el plazo
  const decided = (cur, ...sides) => {
    const s = sides.find((v) => v.length >= cur.need), at = s && s.map((v) => v.created_at).filter(Boolean).sort()[cur.need - 1];
    return at || cur.endsAt.toISOString();
  };
  for (const { name } of state.players) {
    const mine = state.checkins.filter((c) => c.player === name).sort((a, b) => a.day.localeCompare(b.day));
    let late = 0, sundays = 0;
    const week = {};
    mine.forEach((c, i) => {
      const h = hour(c.created_at), same = dayOfTs(c.created_at) === c.day, w = mondayOf(c.day);
      (byDay[c.day] ??= []).push(c);
      if (same && h >= 4 && h < 8) win("x1", name, c);
      if (!same && ++late === 3) win("x2", name, c);
      if (/-(12-25|01-01|01-06)$/.test(c.day)) win("x3", name, c);
      if (dowIndex(c.day) === 6 && ++sundays === 4) win("x4", name, c);
      if ((week[w] = (week[w] || 0) + 1) === 7) win("x5", name, c);
      if (state.nudges.some((n) => n.to_player === name && n.day === c.day && n.created_at < c.created_at)) win("x6", name, c);
      if (i === 68) win("x10", name, c);
    });
  }
  for (const e of state.excuses) { const v = verdict(e); if (v.round === 2 && v.status === "accepted") win("x7", e.player, { at: decided(v.cur, v.cur.yes, v.cur.no) }); }
  const lies = {};
  for (const t of [...state.trials].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const v = trialVerdict(t);
    if (v.status !== "innocent") continue;
    if (v.round === 2) win("x7", t.player, { at: decided(v.cur, v.cur.innocent, v.cur.guilty) });
    if ((lies[t.accuser] = (lies[t.accuser] || 0) + 1) === 2) win("x8", t.accuser, { at: decided(v.cur, v.cur.innocent, v.cur.guilty) });
  }
  const day = state.players.length > 1 && Object.keys(byDay).sort().find((d) => byDay[d].length === state.players.length);
  if (day) { const last = byDay[day].reduce((a, c) => (c.created_at > a.created_at ? c : a)); for (const p of state.players) win("x9", p.name, last); }
  secretMemo.set(state.stats, wins);
  return wins;
}

export function medalsFor(name) {
  const st = state.stats;
  const s = st.byName[name];
  if (!s) return [];
  const sorted = state.checkins.filter((c) => c.player === name).sort((a, b) => a.day.localeCompare(b.day));
  const count = s.allDays.size;
  // Semana a tope: primer día en que alguien llega a 5 en una semana
  let fullDay = null;
  const perWeek = {};
  for (const c of sorted) { const w = mondayOf(c.day); perWeek[w] = (perWeek[w] || 0) + 1; if (perWeek[w] === 5 && !fullDay) fullDay = c.day; }
  const has = (k) => s.awardKeys.includes(k), secrets = secretWins();
  return MEDALS.map((m) => {
    let done = false, progress = 0, target = 1, date = null, at = null;
    if (m.secret) {
      const found = Object.keys(secrets[m.id] || {}), w = secrets[m.id]?.[name];
      if (!found.length) return { ...m, name: "???", desc: "Nadie la ha descubierto todavía. Alguien la ganará sin querer.", shape: "hex", glyph: "", label: "?", hidden: true, done, progress, target, date, at };
      return { ...m, done: !!w, progress: w ? 1 : 0, target, date: w?.day || null, at: w?.at || null };
    }
    if (m.n) { target = m.n; progress = Math.min(count, m.n); done = count >= m.n; if (done) { date = sorted[m.n - 1]?.day; at = sorted[m.n - 1]?.created_at; } }
    else if (m.streak) { target = m.streak; progress = Math.min(s.bestStreak, m.streak); done = s.bestStreak >= m.streak; if (done) date = s.streakReached[m.streak]; }
    else if (m.id === "full") { target = 5; progress = Math.min(5, Math.max(0, ...Object.values(perWeek))); done = !!fullDay; date = fullDay; }
    else if (m.id === "clean") { const closed = s.weeks.length; target = 4; progress = s.faltas ? 0 : Math.min(4, closed); done = closed >= 4 && s.faltas === 0; }
    else if (m.id === "idol") { target = 10; progress = Math.min(10, s.kudosReceived); done = s.kudosReceived >= 10; }
    else if (m.id === "remontada") { done = st.remontada.who.includes(name); progress = done ? 1 : 0; }
    else { done = has(m.id); progress = done ? 1 : 0; }
    return { ...m, done, progress, target, date, at };
  });
}

/* ---------------- Retos semanales ---------------- */
export const CHALLENGE_KINDS = {
  each: { label: "Reto personal", help: "Cada uno intenta llegar a N entrenos en la semana.", needsTarget: true, unit: "entrenos" },
  all: { label: "Todos cumplen", help: "El reto se gana si TODOS llegan a N entrenos.", needsTarget: true, unit: "entrenos" },
  total: { label: "Entre todos", help: "Sumar N entrenos entre todo el grupo.", needsTarget: true, unit: "entrenos en total" },
  duel: { label: "Competición de asistencia", help: "Gana quien más entrene esa semana.", needsTarget: false },
  streak: { label: "Reto de constancia", help: "Entrenar N días seguidos dentro de la semana.", needsTarget: true, unit: "días seguidos" },
};

export function challengeProgress(ch) {
  const today = todayStr();
  const from = ch.week_start, to = addDays(from, 6);
  const finished = today > to, upcoming = today < from;
  const per = state.players.map((p) => {
    const days = [...(state.stats.byName[p.name]?.allDays || [])].filter((d) => d >= from && d <= to).sort();
    let run = 0, best = 0, prev = null;
    for (const d of days) { run = prev && addDays(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; }
    return { name: p.name, n: days.length, run: best };
  });
  const t = ch.target;
  let value = 0, goal = 1, success = false, winners = [], line = "";
  if (ch.kind === "each") {
    winners = per.filter((p) => p.n >= t).map((p) => p.name);
    value = winners.length; goal = per.length; success = winners.length > 0;
    line = `${value}/${goal} lo han conseguido`;
  } else if (ch.kind === "all") {
    value = per.filter((p) => p.n >= t).length; goal = per.length; success = value === goal;
    winners = success ? per.map((p) => p.name) : [];
    line = `${value}/${goal} ya llegan a ${t}`;
  } else if (ch.kind === "total") {
    value = per.reduce((a, p) => a + p.n, 0); goal = t; success = value >= t;
    winners = success ? per.map((p) => p.name) : [];
    line = `${value}/${t} entrenos del grupo`;
  } else if (ch.kind === "duel") {
    const best = Math.max(0, ...per.map((p) => p.n));
    winners = best > 0 ? per.filter((p) => p.n === best).map((p) => p.name) : [];
    value = best; goal = Math.max(best, 1); success = best > 0;
    line = best ? `Lidera ${winners.join(" y ")} con ${best}` : "Nadie ha entrenado aún";
  } else if (ch.kind === "streak") {
    winners = per.filter((p) => p.run >= t).map((p) => p.name);
    value = Math.max(0, ...per.map((p) => p.run)); goal = t; success = winners.length > 0;
    line = winners.length ? `Conseguido: ${winners.join(", ")}` : `Mejor racha: ${value}/${t} días`;
  }
  const mine = per.find((p) => p.name === state.me);
  return { per, value, goal, success, winners, line, finished, upcoming, from, to, mine };
}

/* ---------------- Team Brócoli Wrapped ---------------- */
export function wrappedData(year) {
  const y = String(year);
  const st = state.stats;
  const inYear = state.checkins.filter((c) => c.day.startsWith(y));
  const players = st.stats.map((s) => {
    const ys = yearSummary(s.name, y);
    return { name: s.name, ...ys };
  });
  const top = (key, dir = 1) => {
    const vals = players.map((p) => p[key] ?? -Infinity);
    const best = dir > 0 ? Math.max(...vals) : Math.min(...vals);
    if (!isFinite(best) || (dir > 0 && best <= 0)) return { who: [], value: 0 };
    return { who: players.filter((p) => p[key] === best).map((p) => p.name), value: best };
  };
  // Mejor mes individual del año
  let recordMonth = null;
  for (const p of players) for (const m of p.months) if (m.n > 0 && (!recordMonth || m.n > recordMonth.n)) recordMonth = { name: p.name, ...m };
  const activeDays = new Set(inYear.map((c) => c.day)).size;
  const togetherDays = Object.values(inYear.reduce((a, c) => ((a[c.day] = (a[c.day] || 0) + 1), a), {})).filter((n) => n >= 2).length;
  const seasonYear = CONFIG.SEASON_START.slice(0, 4) === y;
  return {
    year: y, total: inYear.length, activeDays, togetherDays, players,
    rey: top("total"), loser: top("faltas"), streak: top("bestStreak"),
    remontada: seasonYear ? { who: st.remontada.who, value: st.remontada.best || 0 } : { who: [], value: 0 },
    recordMonth,
    me: players.find((p) => p.name === state.me),
    final: todayStr() > y + "-12-31" || (seasonYear && todayStr() > CONFIG.SEASON_END),
  };
}

/* ---------------- Mapa de calor ---------------- */
export function heatLevel(day, name) {
  if (name === "__team") return state.checkins.filter((c) => c.day === day).length;
  const s = state.stats.byName[name];
  if (!s) return 0;
  if (s.allDays.has(day)) return 1;
  if (s.justified.has(day)) return -1;
  return 0;
}

export { dowIndex };

/* ---------------- El Brócoli de la semana: un solo ganador ---------------- */
// Un ánimo cuenta para una semana o un mes si llegó antes de cerrarse (las 2:00): así el ganador no cambia después
export const inTime = (k, last) => !k.created_at || openDayOf(k.created_at) <= last;
// Racha de semanas cumpliendo que llevaba ese día
export function streakAt(s, day) {
  let n = 0;
  for (const w of s.weeks) if (w.to <= day) n = w.missing > 0 ? 0 : n + (w.goal > 0 || w.n > 0 ? 1 : 0);
  return n;
}
// Desempate, en orden: ánimos, racha, más tiempo sin ganarlo y quien llegó antes. rows: { name, kudos, run, last, at }
export const TIE = [["kudos", -1, "por ánimos recibidos"], ["run", -1, "por mejor racha"], ["last", 1, "por llevar más tiempo sin ganarlo"], ["at", 1, "por llegar antes"]];
export function untie(rows, keys = TIE) {
  let left = rows, by = "";
  for (const [k, dir, why] of keys) {
    if (left.length < 2) break;
    const best = left.reduce((a, r) => ((r[k] < a ? -1 : r[k] > a ? 1 : 0) * dir > 0 ? a : r[k]), left[0][k]);
    const now = left.filter((r) => r[k] === best);
    if (now.length < left.length) by = why;
    left = now;
  }
  const win = [...left].sort((a, b) => playerPos(a.name) - playerPos(b.name))[0];
  return win && { ...win, tied: rows.filter((r) => r.name !== win.name).map((r) => r.name), by };
}
const playerPos = (n) => state.players.findIndex((p) => p.name === n);
// Se calcula una vez por cada carga de datos, semana a semana desde el principio de la temporada
const weekMemo = new WeakMap();
const firstWeek = mondayOf(CONFIG.SEASON_START);
export function weekWinner(mon) {
  if (!weekMemo.has(state.stats)) weekMemo.set(state.stats, { wins: {}, idx: kudosIndex() });
  const { wins, idx } = weekMemo.get(state.stats);
  if (mon < firstWeek) return pickWeek(mon, {}, idx); // pretemporada: no cuenta para «más tiempo sin ganarlo»
  const lastWon = {};
  for (let w = firstWeek; w <= mon; w = addDays(w, 7)) {
    if (!(w in wins)) wins[w] = pickWeek(w, lastWon, idx);
    if (wins[w]) lastWon[wins[w].name] = w;
  }
  return wins[mon];
}
export function kudosIndex() {
  const by = {};
  for (const k of state.kudos) (by[k.checkin_id] ??= []).push(k);
  return by;
}
function pickWeek(mon, lastWon, idx) {
  const to = addDays(mon, 6), rows = {};
  for (const c of state.checkins) {
    if (c.day < mon || c.day > to) continue;
    const r = (rows[c.player] ??= { name: c.player, days: new Set(), kudos: 0, at: 0 });
    r.days.add(c.day);
    r.at = Math.max(r.at, Date.parse(c.created_at));
    r.kudos += (idx[c.id] || []).filter((k) => k.player !== c.player && inTime(k, to)).length;
  }
  const list = Object.values(rows).filter((r) => state.stats.byName[r.name]), best = Math.max(0, ...list.map((r) => r.days.size));
  if (!best) return null;
  return untie(list.filter((r) => r.days.size === best).map((r) => ({ name: r.name, n: best, kudos: r.kudos, at: r.at, run: streakAt(state.stats.byName[r.name], to), last: lastWon[r.name] || "" })));
}
export const tieText = (w, verb = "ganó") => (w.tied.length ? `Empató con ${joinNames(w.tied)} y ${verb} ${w.by || "por orden de lista"}.` : "");

/* ---------------- Resumen de los lunes ---------------- */
export const SUMMARY_TAG = "📋 Resumen";
const WD_SHORT = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
// Semana cerrada que empieza el lunes `mon` (por defecto, la anterior a la actual)
export function weeklySummary(mon = addDays(mondayOf(todayStr()), -7)) {
  const st = state.stats;
  const to = addDays(mon, 6);
  const inWeek = (d) => d >= mon && d <= to;
  const rows = st.stats.map((s) => {
    const n = [...s.allDays].filter(inWeek).length;
    const wk = s.weeks.find((w) => w.w === mon);
    const raj = state.plans.filter((p) => p.player === s.name && inWeek(p.day) && p.cancelled_at && !s.allDays.has(p.day)).map((p) => p.day).sort();
    return { name: s.name, n, missing: wk ? wk.missing : null, goal: wk ? wk.goal : null, raj };
  });
  const win = weekWinner(mon);
  const counted = rows.some((r) => r.missing !== null); // fuera de temporada no hay faltas
  return {
    mon, to, team: rows.reduce((a, r) => a + r.n, 0), counted,
    mvp: win ? [win] : [],
    faltas: rows.filter((r) => r.missing > 0).sort((a, b) => b.missing - a.missing).map((r) => ({ name: r.name, n: r.missing })),
    rajadas: rows.filter((r) => r.raj.length).map((r) => ({ name: r.name, days: r.raj.map((d) => WD_SHORT[(parseDay(d).getUTCDay() + 6) % 7]) })),
    cumplen: rows.filter((r) => r.missing === 0 && r.goal > 0).map((r) => r.name),
  };
}

export function summaryText(s) {
  const range = weekRange(s.mon);
  const lines = [`${SUMMARY_TAG} ${range}`];
  lines.push(s.mvp.length ? `🏆 MVP: ${s.mvp[0].name} (${plural(s.mvp[0].n, "entreno", "entrenos")})` : "🏆 MVP: desierto. Nadie fue 🛋️");
  if (s.counted) lines.push(s.faltas.length ? `❌ Faltas: ${s.faltas.map((f) => `${f.name} ${f.n}`).join(", ")}` : "❌ Faltas: ninguna 🎉");
  if (s.rajadas.length) lines.push(`🐔 Rajadas: ${s.rajadas.map((r) => `${r.name} (${r.days.join(", ")})`).join(", ")}`);
  if (s.counted && s.cumplen.length) lines.push(`✅ Cumplen: ${s.cumplen.join(", ")}`);
  lines.push(`Equipo: ${plural(s.team, "entreno", "entrenos")}. ¡Nueva semana, a por ella! 🥦`);
  return lines.join("\n").slice(0, 500);
}
