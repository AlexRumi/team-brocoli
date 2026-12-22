/* ------------------------------------------------------------------ */
/*  Apuestas en modo DEMO: imita las reglas de migracion-v10-apuestas.  */
/*  Aquí siempre se puede apostar y la semana se puede simular.         */
/* ------------------------------------------------------------------ */
import { trialVerdict } from "./stats.js";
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

const balance = (bt, p) => sum(bt.grants.filter((g) => g.player === p).map((g) => g.amount)) + sum(bt.bets.filter((b) => b.player === p).map((b) => b.payout - b.stake)) + sum(bt.porra.filter((o) => o.player === p).map((o) => o.prize));
// 100 puntos del denunciante al acusado cuando sale inocente
const fines = (db, p) => 100 * sum((db.trials || []).filter((t) => (t.player === p || t.accuser === p) && trialVerdict(t).status === "innocent").map((t) => (t.player === p ? 1 : -1)));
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
  if (hi > 0) t.push({ key: "tahur", names: who(nets, hi), text: `+${hi} puntos` });
  if (mx >= 2) t.push({ key: "freno", names: who(nb, mx), text: `${mx} apuestas` });
  if (lo < 0) t.push({ key: "arruinado", names: who(nets, lo), text: `${lo} puntos` });
  const top = bets.filter((b) => b.status === "won").sort((a, b) => b.odds - a.odds)[0];
  if (top) t.push({ key: "vidente", names: [top.player], text: `cuota ${top.odds.toFixed(2)}` });
  const hen = players.filter((p) => ![...bets, ...porra].some((x) => x.player === p));
  if (hen.length) t.push({ key: "gallina", names: hen, text: "no jugó: sin los 100 puntos" });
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

export function betsState(db, players, me) {
  const mon = ensure(db, players), bt = db.bt, since = addDays(mon, -14);
  const vis = (x) => x.week >= since && (x.player === me || settled(bt, x.week) || Date.parse(bt.weeks.find((w) => w.week === x.week).closes_at) <= Date.now());
  return structuredClone({
    week: mon,
    weeks: bt.weeks.filter((w) => w.week >= since).sort((a, b) => b.week.localeCompare(a.week)),
    markets: bt.markets.filter((m) => m.week >= since),
    bets: bt.bets.filter(vis).reverse(), porra: bt.porra.filter(vis),
    table: players.map((player) => ({ player, balance: balance(bt, player) + fines(db, player) + (player === me ? 0 : sum(bt.bets.filter((b) => b.player === player && b.status === "open").map((b) => b.stake))), month: net(bt, player, mon.slice(0, 7) + "-01", mon), played: [...bt.bets, ...bt.porra].some((x) => x.player === player && x.week === mon) })),
    power: bt.powers.at(-1) || null,
  });
}

export function placeBet(db, players, me, legs, stake) {
  const week = ensure(db, players), bt = db.bt;
  if (!(stake >= 10)) throw new Error("Lo mínimo son 10 puntos");
  if (stake > balance(bt, me) + fines(db, me)) throw new Error("No tienes tantos puntos");
  bt.bets.push({ id: uid(), player: me, week, stake, odds: check(bt, week, me, legs), legs, status: "open", payout: 0 });
}
export function cancelBet(db, me, id) { db.bt.bets = db.bt.bets.filter((b) => !(b.id === id && b.player === me && b.status === "open")); }
export function savePorra(db, players, me, guess) {
  const week = ensure(db, players);
  db.bt.porra = db.bt.porra.filter((o) => !(o.week === week && o.player === me));
  db.bt.porra.push({ week, player: me, guess, hits: null, prize: 0 });
}
const say = (db, player, body, pin) => {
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
