/* ------------------------------------------------------------------ */
/*  Apuestas en modo DEMO: imita las reglas de migracion-v10-apuestas.  */
/*  Aquí siempre se puede apostar y la semana se puede simular.         */
/* ------------------------------------------------------------------ */
import { trialVerdict, monthRanking } from "./stats.js";
import { CONFIG } from "../config.js";
import { state } from "./state.js";
import { todayStr, addDays, mondayOf, uid } from "./util.js";

const C7 = [1, 7, 21, 35, 35, 21, 7, 1];
const binom = (k, p) => C7[k] * p ** k * (1 - p) ** (7 - k);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const odds = (p) => Math.round(100 * Math.min(15, Math.max(1.05, 0.95 / Math.max(p, 0.0001)))) / 100;
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function rates(db, players, mon) {
  const before = db.checkins.filter((c) => c.day < mon).map((c) => c.day).sort();
  // Desde que el grupo ficha o desde que se unió, como mucho 8 semanas
  const sinceOf = (name) => (before.length ? [[addDays(mon, -56), before[0], db.joined?.[name] || ""].sort().at(-1), mon].sort()[0] : mon);
  return players.map((name) => ({ name, since: sinceOf(name) })).map(({ name, since }) => ({ name, p: (new Set(db.checkins.filter((c) => c.player === name && c.day >= since && c.day < mon).map((c) => c.day)).size + 6) / ((Date.parse(mon) - Date.parse(since)) / 86400000 + 14) }))
    .sort((a, b) => b.p - a.p || a.name.localeCompare(b.name));
}

// Duelos de todos contra todos (si hay más de 6, solo entre los de nivel parecido)
function addDuels(db, players, mon) {
  const rs = rates(db, players, mon), ms = db.bt.markets;
  const win = (u, v) => sum(range(0, 7).flatMap((k) => range(0, 7).map((t) => (k > t ? binom(k, u) * binom(t, v) : 0))));
  rs.forEach((x, i) => rs.slice(i + 1).forEach((y, d) => {
    if (rs.length > 6 && d > 1) return;
    const w = win(x.p, y.p), l = win(y.p, x.p);
    for (const [a, b, p] of [[x.name, y.name, w], [y.name, x.name, l]]) {
      const key = `duelo:${a}:${b}`;
      if (!ms.some((m) => m.week === mon && m.key === key)) ms.push({ week: mon, key, kind: "duelo", a, b, line: null, label: `${a} va más días que ${b}`, odds: odds(p / (w + l)), result: null });
    }
  }));
}

function openWeek(db, players, mon) {
  const bt = db.bt;
  if (bt.weeks.some((w) => w.week === mon)) return;
  const prev = bt.weeks.map((w) => w.week).filter((w) => w < mon).sort().at(-1);
  bt.weeks.push({ week: mon, closes_at: new Date(Date.parse(addDays(mon, 7)) - 3600001).toISOString(), settled_at: null, counts: null, titles: null });
  for (const p of players) {
    const first = !bt.grants.some((g) => g.player === p);
    const played = !prev || [...bt.bets, ...bt.porra].some((b) => b.player === p && b.week === prev);
    if (first || played) bt.grants.push({ player: p, week: mon, amount: first ? 1000 : 100 });
  }
  const rs = rates(db, players, mon);
  const add = (key, kind, label, prob, x = {}) => bt.markets.push({ week: mon, key, kind, a: null, b: null, line: null, ...x, label, odds: odds(prob), result: null });
  for (const { name: a, p } of rs) {
    const upTo = (n, q) => sum(range(0, n).map((k) => binom(k, q)));
    add(`falla:${a}`, "falla", `${a} falla la semana`, upTo(2, p), { a });
    add(`cumple:${a}`, "cumple", `${a} cumple la semana`, 1 - upTo(2, p), { a });
    add(`mas:${a}`, "mas", `${a} hace más de 3 entrenos`, 1 - upTo(3, p), { a, line: 3 });
    add(`cero:${a}`, "cero", `${a} no pisa el gym`, binom(0, p), { a });
    add(`mvp:${a}`, "mvp", `${a} es quien más va`, sum(range(1, 7).map((k) => rs.filter((r) => r.name !== a).reduce((q, r) => q * upTo(k, r.p), binom(k, p)))), { a });
  }
  addDuels(db, players, mon);
  let dist = [1];
  for (const { p } of rs) { const n = Array(dist.length + 7).fill(0); dist.forEach((d, j) => range(0, 7).forEach((k) => (n[j + k] += d * binom(k, p)))); dist = n; }
  const line = Math.floor(sum(rs.map((r) => 7 * r.p)) + 0.5);
  add("total", "total", `El grupo suma más de ${line} entrenos`, sum(dist.slice(line + 1)), { line });
}

const balance = (bt, p) => sum((bt.fut?.bets || []).filter((b) => b.player === p).map((b) => b.payout - b.stake)) + sum(bt.grants.filter((g) => g.player === p).map((g) => g.amount)) + sum(bt.bets.filter((b) => b.player === p).map((b) => b.payout - b.stake)) + sum(bt.porra.filter((o) => o.player === p).map((o) => o.prize));
// 100 brocoins del denunciante al acusado cuando sale inocente
const fines = (db, p) => 100 * sum((db.trials || []).filter((t) => (t.player === p || t.accuser === p) && t.day >= CONFIG.SEASON_START && trialVerdict(t).status === "innocent").map((t) => (t.player === p ? 1 : -1)));
// Duelos (lo apartado, lo ganado y lo perdido) y semana loca
const games = (db, p) => sum((db.du?.list || []).filter((d) => d.stake && (d.player === p || d.rival === p)).map((d) => (d.status === "on" || (d.status === "sent" && d.player === p) ? -d.stake : d.status === "won" ? (d.winner === p ? d.stake : -d.stake) : 0))) + sum((db.du?.crazy || []).map((c) => c.pays[p] || 0));
// Multas, tienda, duelos y semana loca: lo que suma o resta fuera de las apuestas
const extra = (db, p) => fines(db, p) + games(db, p) - sum((db.shop?.orders || []).filter((o) => o.player === p).map((o) => o.price)) + (db.shop?.gift?.[p] || 0) + 200 * (db.shop?.orders || []).filter((o) => o.kind === "reto" && o.target === p && o.done_at).length;
export const funds = (db, players, p) => { ensure(db, players); return Math.max(0, balance(db.bt, p) + extra(db, p)); }; // nadie baja de cero
const settled = (bt, w) => !!bt.weeks.find((x) => x.week === w)?.settled_at;
const net = (bt, p, from, to) => sum(bt.bets.filter((b) => b.player === p && b.week >= from && b.week <= to && settled(bt, b.week)).map((b) => b.payout - b.stake)) + sum(bt.porra.filter((o) => o.player === p && o.week >= from && o.week <= to).map((o) => o.prize));

function check(bt, week, name, legs) {
  const ms = legs.map((k) => bt.markets.find((m) => m.week === week && m.key === k));
  if (!legs.length || legs.length > 8 || ms.some((m) => !m)) throw new Error("Elige entre 1 y 8 selecciones");
  if (ms.some((m) => m.a === name || m.b === name)) throw new Error("No puedes apostar sobre ti");
  const who = ms.flatMap((m) => [m.a, m.b]).filter(Boolean);
  if (new Set(who).size !== who.length) throw new Error("En una combinada cada jugador solo puede salir una vez");
  if (ms.filter((m) => m.kind === "mvp").length > 1) throw new Error("En una combinada solo cabe un «quien más va»");
  return Math.min(100, Math.round(100 * ms.reduce((o, m) => o * m.odds, 1)) / 100);
}

// Los demás brócolis también juegan (menos el último, que es un gallina)
function bots(bt, players, week, me) {
  for (const p of players.slice(0, -1).filter((x) => x !== me)) {
    for (let i = 0; i < 1 + Math.floor(Math.random() * 3); i++) {
      const ms = bt.markets.filter((m) => m.week === week), legs = [...new Set([pick(ms).key, ...(Math.random() < 0.5 ? [pick(ms).key] : [])])];
      try { bt.bets.push({ id: uid(), player: p, week, stake: 10 * (2 + Math.floor(Math.random() * 14)), odds: check(bt, week, p, legs), legs, status: "open", payout: 0 }); } catch {}
    }
    bt.porra.push({ week, player: p, guess: Object.fromEntries(players.filter((x) => x !== p).map((x) => [x, Math.floor(Math.random() * 5)])), hits: null, prize: 0 });
  }
}

function settle(db, players, week, cnt) {
  const bt = db.bt, w = bt.weeks.find((x) => x.week === week);
  const best = Math.max(...Object.values(cnt)), total = sum(Object.values(cnt));
  const res = { falla: (m) => cnt[m.a] < 3, cumple: (m) => cnt[m.a] >= 3, mas: (m) => cnt[m.a] > m.line, cero: (m) => !cnt[m.a], mvp: (m) => best > 0 && cnt[m.a] === best, duelo: (m) => cnt[m.a] > cnt[m.b], total: (m) => total > m.line };
  const ms = bt.markets.filter((m) => m.week === week);
  for (const m of ms) m.result = m.kind === "duelo" && cnt[m.a] === cnt[m.b] ? "void" : res[m.kind](m) ? "won" : "lost";
  const bets = bt.bets.filter((b) => b.week === week), porra = bt.porra.filter((o) => o.week === week);
  for (const b of bets) {
    const ls = b.legs.map((k) => ms.find((m) => m.key === k));
    b.status = ls.some((m) => m.result === "lost") ? "lost" : ls.every((m) => m.result === "void") ? "void" : "won";
    if (b.status === "won") b.odds = Math.min(100, Math.round(100 * ls.reduce((o, m) => o * (m.result === "won" ? m.odds : 1), 1)) / 100);
    b.payout = b.status === "won" ? Math.round(b.stake * b.odds) : b.status === "void" ? b.stake : 0;
  }
  const err = (o) => sum(Object.entries(o.guess).map(([p, n]) => Math.abs(n - cnt[p])));
  for (const o of porra) o.hits = Object.entries(o.guess).filter(([p, n]) => n === cnt[p]).length;
  porra.sort((a, b) => b.hits - a.hits || err(a) - err(b));
  if (porra.length >= 2) { const win = porra.filter((o) => o.hits === porra[0].hits && err(o) === err(porra[0])); for (const o of win) o.prize = Math.floor(500 / win.length); }
  w.settled_at = new Date().toISOString();
  w.counts = cnt;
  const nets = players.map((p) => [p, net(bt, p, week, week)]), nb = players.map((p) => [p, bets.filter((b) => b.player === p).length]);
  const who = (arr, v) => arr.filter((x) => x[1] === v).map((x) => x[0]);
  const t = [], hi = Math.max(...nets.map((x) => x[1])), lo = Math.min(...nets.map((x) => x[1])), mx = Math.max(...nb.map((x) => x[1]));
  if (hi > 0) t.push({ key: "tahur", names: who(nets, hi), text: `+${hi} brocoins` });
  if (mx >= 2) t.push({ key: "freno", names: who(nb, mx), text: `${mx} apuestas` });
  if (lo < 0) t.push({ key: "arruinado", names: who(nets, lo), text: `${lo} brocoins` });
  const top = bets.filter((b) => b.status === "won").sort((a, b) => b.odds - a.odds)[0];
  if (top) t.push({ key: "vidente", names: [top.player], text: `cuota ${top.odds.toFixed(2).replace(".", ",")}` });
  const hen = players.filter((p) => ![...bets, ...porra].some((x) => x.player === p));
  if (hen.length) t.push({ key: "gallina", names: hen, text: "no jugó: sin los 100 brocoins" });
  w.titles = t;
}

const countsOf = (db, players, mon) => Object.fromEntries(players.map((p) => [p, new Set(db.checkins.filter((c) => c.player === p && c.day >= mon && c.day <= addDays(mon, 6)).map((c) => c.day)).size]));

function ensure(db, players) {
  const mon = mondayOf(todayStr());
  if (!db.bt) {
    db.bt = { weeks: [], markets: [], bets: [], porra: [], grants: [], powers: [] };
    const prev = addDays(mon, -7);
    openWeek(db, players, prev);
    bots(db.bt, players, prev, null);
    settle(db, players, prev, countsOf(db, players, prev));
    db.bt.powers.push({ month: addDays(mon.slice(0, 7) + "-01", -1).slice(0, 7), winner: players[0], loser: players.at(-1), net: 640, kind: null, body: null, used_at: null, done_at: null });
  }
  if (!db.bt.weeks.some((w) => w.week === mon)) { openWeek(db, players, mon); bots(db.bt, players, mon, players[0]); }
  addDuels(db, players, mon); // demos guardadas de antes
  return mon;
}

// Dos apuestas tuyas de esta semana, para ver cómo queda una en juego
function sampleMine(bt, week, me) {
  if (bt.sampled === week || settled(bt, week)) return;
  bt.sampled = week;
  if (bt.bets.some((b) => b.player === me && b.week === week)) return;
  const l = bt.markets.filter((m) => m.week === week && m.a && m.a !== me && ["falla", "cumple"].includes(m.kind));
  const one = l[0], two = l.find((m) => m.a !== one?.a);
  for (const legs of [one && [one.key], one && two && [one.key, two.key]]) if (legs) bt.bets.push({ id: uid(), player: me, week, stake: 50, odds: check(bt, week, me, legs), legs, status: "open", payout: 0 });
}
export function betsState(db, players, me) {
  const mon = ensure(db, players), bt = db.bt, fut = ensureFutures(db, players, mon, me), since = addDays(mon, -14);
  sampleMine(bt, mon, me);
  const vis = (x) => x.week >= since && (x.player === me || settled(bt, x.week) || Date.parse(bt.weeks.find((w) => w.week === x.week).closes_at) <= Date.now());
  return structuredClone({
    week: mon,
    weeks: bt.weeks.filter((w) => w.week >= since).sort((a, b) => b.week.localeCompare(a.week)),
    markets: bt.markets.filter((m) => m.week >= since),
    bets: bt.bets.filter(vis).reverse(), porra: bt.porra.filter(vis),
    table: players.map((player) => ({ player, balance: balance(bt, player) + extra(db, player) + (player === me ? 0 : sum(bt.bets.filter((b) => b.player === player && b.status === "open").map((b) => b.stake))), month: net(bt, player, mon.slice(0, 7) + "-01", mon), played: [...bt.bets, ...bt.porra].some((x) => x.player === player && x.week === mon) })),
    power: bt.powers.at(-1) || null,
    futures: { periods: fut.periods, odds: fut.odds, bets: fut.bets.slice().reverse().map((b) => ({ ...b, cash: cashOf(fut, b) })) },
  });
}

export function placeBet(db, players, me, legs, stake) {
  const week = ensure(db, players), bt = db.bt;
  if (!(stake >= 10)) throw new Error("Lo mínimo son 10 brocoins");
  if (stake > balance(bt, me) + extra(db, me)) throw new Error("No tienes tantos brocoins");
  bt.bets.push({ id: uid(), player: me, week, stake, odds: check(bt, week, me, legs), legs, status: "open", payout: 0 });
}
export function cancelBet(db, me, id) { db.bt.bets = db.bt.bets.filter((b) => !(b.id === id && b.player === me && b.status === "open")); }
export function savePorra(db, players, me, guess) {
  const week = ensure(db, players);
  db.bt.porra = db.bt.porra.filter((o) => !(o.week === week && o.player === me));
  db.bt.porra.push({ week, player: me, guess, hits: null, prize: 0 });
}
export const say = (db, player, body, pin) => {
  const now = new Date().toISOString();
  if (pin) db.messages.forEach((m) => (m.pinned_at = m.pinned_by = null));
  db.messages.push({ id: Date.now(), player, body, url: null, created_at: now, reply_to: null, pinned_at: pin ? now : null, pinned_by: pin ? player : null });
};
export function usePower(db, me, kind, text, target) {
  const pw = db.bt.powers.at(-1);
  if (!pw || pw.winner !== me || pw.used_at) throw new Error("El poder del mes no es tuyo");
  if (text.length < 2) throw new Error("El texto es demasiado corto o demasiado largo");
  Object.assign(pw, { kind, body: text, used_at: new Date().toISOString() });
  if (kind === "reto") db.challenges.push({ id: uid(), title: "👑 " + text, kind: "each", target, week_start: addDays(mondayOf(todayStr()), 7), created_by: me, created_at: new Date().toISOString() });
  say(db, me, kind === "mote" ? `👑 Poder del mes: durante una semana, ${pw.loser} se llama «${text}»` : kind === "reto" ? `👑 Poder del mes: el reto de la semana que viene es «${text}»` : `👑 Sentencia para ${pw.loser}: ${text}`, kind === "sentencia");
}
export function finishPower(db) {
  db.bt.powers.at(-1).done_at = new Date().toISOString();
  db.messages.forEach((m) => { if (m.body?.startsWith("👑 Sentencia para ")) m.pinned_at = m.pinned_by = null; });
}

// Solo demo: enseña la sección como se ve de miércoles a domingo (y vuelta)
export function toggleClosed(db, players) {
  const mon = ensure(db, players), w = db.bt.weeks.find((x) => x.week === mon);
  w.closes_at = new Date(Date.parse(w.closes_at) > Date.now() ? Date.now() - 1000 : Date.parse(addDays(mon, 7)) - 3600001).toISOString();
}

// Solo demo: inventa cómo acaba la semana, paga y empieza otra
export function simulateWeek(db, players, me) {
  const mon = ensure(db, players), bt = db.bt;
  const cnt = Object.fromEntries(rates(db, players, mon).map(({ name, p }) => [name, range(1, 7).filter(() => Math.random() < p * 1.3).length]));
  if (!bt.bets.some((b) => b.week === mon && b.player !== me)) bots(bt, players, mon, me);
  settle(db, players, mon, cnt);
  const { titles } = bt.weeks.find((w) => w.week === mon), pw = bt.porra.filter((o) => o.week === mon && o.prize).map((o) => o.player);
  const T = { tahur: "🎰 El Tahúr", freno: "🎲 El Sin Freno", arruinado: "💸 El Arruinado", vidente: "🔮 El Vidente", gallina: "🐔 El Gallina" };
  say(db, players[0], ["🎰 Apuestas de la semana", ...titles.map((t) => `${T[t.key]}: ${t.names.join(", ")} (${t.text})`), ...(pw.length ? [`🎯 Porra: ${pw.join(", ")}`] : [])].join("\n"));
  for (const k of ["weeks", "markets", "bets", "porra", "grants"]) for (const x of bt[k]) x.week = addDays(x.week, -7);
  ensure(db, players);
}

/* ---------------- A futuro (imita la v24; en la demo siempre se puede apostar) ---------------- */
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const nowOf = (kind, period) => {
  const st = state.stats.stats;
  if (kind === "racha") return Object.fromEntries(st.map((s) => [s.name, s.bestStreak]));
  if (kind === "fantasma") return Object.fromEntries(st.map((s) => [s.name, s.cancels]));
  if (period.length === 4) return Object.fromEntries(st.map((s) => [s.name, kind === "loser" ? s.faltas : s.total]));
  return Object.fromEntries(monthRanking(period).map((r) => [r.name, kind === "loser" ? r.faltas : r.n]));
};
// Juega lo que queda del periodo: { rey: {nombre: n}, loser: {…}, … }
function playOut(rs, period, days) {
  const year = period.length === 4, out = { rey: {}, loser: {}, racha: {}, fantasma: {} };
  const now = Object.fromEntries(Object.keys(out).map((k) => [k, nowOf(k, period)]));
  for (const { name, p } of rs) {
    const q = Math.min(0.95, Math.max(0.03, p + (year ? 0.1 : 0.06) * gauss()));
    let n = 0, miss = 0, run = 0, best = now.racha[name] || 0;
    for (let d = days; d > 0; d -= 7) {
      const len = Math.min(7, d), x = range(1, len).filter(() => Math.random() < q).length, g = Math.round((3 * len) / 7);
      n += x; miss += Math.max(0, g - x); run = x < g ? 0 : run + 1; best = Math.max(best, run);
    }
    let gh = now.fantasma[name] || 0, lim = Math.exp((-(gh + 1) / 60) * days), z = Math.random();
    while (z > lim) { gh++; z *= Math.random(); }
    out.rey[name] = (now.rey[name] || 0) + n; out.loser[name] = (now.loser[name] || 0) + miss; out.racha[name] = best; out.fantasma[name] = gh;
  }
  return out;
}
const daysTo = (end) => Math.max(1, Math.round((Date.parse(end) - Date.parse(todayStr())) / 86400000) + 1);
const priced = (prob) => ({ prob, odds: odds(prob) });
const cashOf = (fut, b) => { const o = b.status === "open" && fut.odds.find((x) => x.period === b.period && x.kind === b.kind && x.a === b.a && x.line === b.line); return o ? Math.floor(b.stake * b.odds * o.prob * 0.95) || null : null; };
function futureOdds(db, players, mon, per) {
  const SIMS = 600, rs = rates(db, players, mon), kinds = per.period.length === 4 ? ["rey", "loser", "racha", "fantasma"] : ["rey", "loser"];
  const wins = Object.fromEntries(kinds.map((k) => [k, Object.fromEntries(players.map((p) => [p, 0]))])), totals = [];
  for (let i = 0; i < SIMS; i++) {
    const r = playOut(rs, per.period, daysTo(per.ends));
    for (const k of kinds) { const mx = Math.max(...Object.values(r[k])); for (const p of players) if (r[k][p] === mx) wins[k][p]++; }
    totals.push(sum(Object.values(r.rey)));
  }
  const list = kinds.flatMap((k) => players.map((a) => ({ period: per.period, kind: k, a, line: null, ...priced((wins[k][a] + 1) / (SIMS + players.length)) })));
  if (per.period.length === 4) {
    totals.sort((a, b) => a - b);
    for (const line of new Set([0.25, 0.5, 0.8].map((q) => 10 * Math.round(totals[Math.floor(q * SIMS)] / 10)))) list.push({ period: per.period, kind: "total", a: null, line, ...priced((totals.filter((t) => t > line).length + 1) / (SIMS + 2)) });
  }
  return list;
}
function ensureFutures(db, players, mon, me) {
  if (db.bt.fut?.odds.some((o) => !o.prob)) delete db.bt.fut; // demo de antes de poder cerrar
  const fut = (db.bt.fut ??= { periods: [], odds: [], bets: [], week: null });
  const today = todayStr(), ym = today.slice(0, 7), far = new Date(Date.now() + 7 * 86400000).toISOString();
  const add = (period, ends) => { if (!fut.periods.some((p) => p.period === period)) { fut.periods.push({ period, ends, closes_at: far, settled_at: null }); fut.week = null; } };
  add(CONFIG.SEASON_START.slice(0, 4), CONFIG.SEASON_END);
  const next = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 1)).toISOString().slice(0, 10);
  add(ym, addDays(next, -1));
  for (const p of fut.periods) if (!p.settled_at) p.closes_at = far;
  if (fut.week !== mon) {
    fut.odds = fut.periods.filter((p) => !p.settled_at).flatMap((p) => futureOdds(db, players, mon, p));
    fut.week = mon;
    if (!fut.bets.length) for (const p of players.filter((x) => x !== me).slice(0, 3)) {
      const o = pick(fut.odds.filter((x) => x.a !== p));
      fut.bets.push({ id: uid(), player: p, period: o.period, kind: o.kind, a: o.a, line: o.line, stake: 10 * (3 + Math.floor(Math.random() * 15)), odds: o.odds, status: "open", payout: 0, created_at: new Date(Date.now() - 86400000).toISOString() });
    }
    // Dos de hace semanas para probar el cierre: una que ha ido a mejor y otra a peor
    if (!fut.bets.some((b) => b.player === me)) {
      const l = fut.odds.filter((o) => o.kind === "rey" && o.period.length === 4 && o.a !== me).sort((a, b) => a.odds - b.odds);
      for (const [o, old] of [[l[0], 6], [l.at(-1), 3]]) if (o) fut.bets.push({ id: uid(), player: me, period: o.period, kind: o.kind, a: o.a, line: null, stake: 100, odds: old, status: "open", payout: 0, created_at: new Date(Date.now() - 30 * 86400000).toISOString() });
    }
  }
  return fut;
}
export function placeFuture(db, players, me, o, stake) {
  if (o.a === me) throw new Error("No puedes apostar sobre ti");
  if (!(stake >= 10 && stake <= 500)) throw new Error("De 10 a 500 brocoins en cada una");
  if (stake > balance(db.bt, me) + extra(db, me)) throw new Error("No tienes tantos brocoins");
  db.bt.fut.bets.push({ id: uid(), player: me, period: o.period, kind: o.kind, a: o.a, line: o.line, stake, odds: o.odds, status: "open", payout: 0, created_at: new Date().toISOString() });
}
export function cancelFuture(db, me, id) { db.bt.fut.bets = db.bt.fut.bets.filter((b) => !(b.id === id && b.player === me && b.status === "open")); }
export function cashFuture(db, me, id, value) {
  const b = db.bt.fut.bets.find((x) => x.id === id && x.player === me && x.status === "open");
  if (!b || cashOf(db.bt.fut, b) !== value) throw new Error("El precio ha cambiado. Vuelve a mirarlo");
  Object.assign(b, { status: "cash", payout: value });
}
// Solo demo: inventa lo que queda de mes y paga
export function simulateMonth(db, players) {
  const mon = ensure(db, players), fut = db.bt.fut, per = fut.periods.find((p) => p.period.length === 7 && !p.settled_at);
  if (!per) throw new Error("Este mes ya está pagado. Para repetirlo, borra los datos de la demo en Configuración");
  const r = playOut(rates(db, players, mon), per.period, daysTo(per.ends));
  for (const b of fut.bets.filter((x) => x.period === per.period && x.status === "open")) {
    const mx = Math.max(...Object.values(r[b.kind]));
    b.status = !mx ? "void" : r[b.kind][b.a] === mx ? "won" : "lost";
    b.payout = b.status === "won" ? Math.round(b.stake * b.odds) : b.status === "void" ? b.stake : 0;
  }
  per.settled_at = new Date().toISOString();
  fut.odds = fut.odds.filter((o) => o.period !== per.period);
  const top = (k) => { const mx = Math.max(...Object.values(r[k])); return `${players.filter((p) => r[k][p] === mx).join(", ")} (${mx})`; };
  const nets = players.map((p) => [p, sum(fut.bets.filter((b) => b.player === p && b.period === per.period).map((b) => b.payout - b.stake)), fut.bets.some((b) => b.player === p && b.period === per.period)]).filter((x) => x[2]).sort((a, b) => b[1] - a[1]);
  const mes = new Date(per.period + "-01T12:00:00Z").toLocaleDateString("es-ES", { month: "long" });
  say(db, players[0], [`🎰 Apuestas de ${mes}`, `👑 Más entrenos: ${top("rey")}`, `💀 Más faltas: ${top("loser")}`, ...(nets.length ? [`💰 ${nets.map(([p, n]) => `${p} ${n > 0 ? "+" : ""}${n}`).join(", ")}`] : [])].join("\n"));
}
