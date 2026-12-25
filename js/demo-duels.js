/* ------------------------------------------------------------------ */
/*  Duelos y semana loca en modo DEMO: imita las reglas de la v30.       */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { todayStr, addDays, mondayOf, dowIndex, weekRange, uid } from "./util.js";
import { CRAZY, crazyPays } from "./crazy.js";
import { funds, say } from "./demo-bets.js";

const fail = (m) => { throw new Error(m); };
const now = () => new Date().toISOString();
const daysOf = (db, p, w) => new Set(db.checkins.filter((c) => c.player === p && c.day >= w && c.day <= addDays(w, 6)).map((c) => c.day)).size;
const row = (player, rival, week, x) => ({ id: uid(), player, rival, week, stake: null, prize: null, status: "sent", winner: null, n1: null, n2: null, created_at: now(), paid_at: null, ...x });
const target = () => { const m = mondayOf(todayStr()); return dowIndex(todayStr()) <= 1 ? m : addDays(m, 7); };

function close(db, d, n1 = daysOf(db, d.player, d.week), n2 = daysOf(db, d.rival, d.week)) {
  Object.assign(d, { n1, n2, status: n1 === n2 ? "tie" : "won", winner: n1 === n2 ? null : n1 > n2 ? d.player : d.rival });
}
function ensure(db, players, me) {
  const mon = mondayOf(todayStr());
  if (!db.du) {
    const [b, c, d, e] = players.filter((p) => p !== me), prev = addDays(mon, -7);
    db.du = { list: [], crazy: [] };
    if (e) db.du.list.push(
      row(me, e, prev, { prize: "Una caña y unas bravas", status: "won", winner: me, n1: 4, n2: 1 }),
      row(c, d, prev, { stake: 100, status: "won", winner: d, n1: 2, n2: 3 }),
      row(me, c, mon, { stake: 100, status: "on" }), row(d, e, mon, { stake: 50, status: "on" }),
      row(b, me, target(), { stake: 150 }));
    db.du.crazy.push({ week: addDays(mon, -21), rule: "finde", settled_at: now(), pays: { [b || me]: 150, [me]: 75 } });
  }
  // Demo de otra semana: se cierra lo viejo
  for (const d of db.du.list) if (d.status === "on" && addDays(d.week, 8) <= todayStr()) close(db, d); else if (d.status === "sent" && addDays(d.week, 1) < todayStr()) d.status = "out";
  // En la demo hay semana loca siempre, para poder verla
  for (const c of db.du.crazy) if (!c.settled_at && c.week < mon) Object.assign(c, { settled_at: now(), pays: only(crazyPays(c.rule, c.week)) });
  if (!db.du.crazy.some((c) => c.week === mon)) db.du.crazy.unshift({ week: mon, rule: "madrugon", settled_at: null, pays: {} });
  return db.du;
}
const only = (p) => Object.fromEntries(Object.entries(p).filter(([, a]) => a));

export function duelState(db, players, me) {
  const { list, crazy } = ensure(db, players, me);
  return structuredClone({ duels: [...list].sort((a, b) => b.created_at.localeCompare(a.created_at)), crazy });
}
export function duelNew(db, players, me, rival, stake, prize) {
  const { list } = ensure(db, players, me), week = target(), txt = (prize || "").trim().replace(/\s+/g, " ");
  if (!players.includes(rival)) fail("Elige a quién");
  if (rival === me) fail("No puedes retarte a ti mismo");
  if (week > CONFIG.SEASON_END) fail("La temporada se acaba: ya no hay más duelos");
  if (stake === null ? txt.length < 3 || txt.length > 80 : !(stake >= 10 && stake <= 500)) fail(stake === null ? "Lo que os jugáis tiene que tener entre 3 y 80 letras" : "De 10 a 500 brocoins");
  if (stake > funds(db, players, me)) fail("No tienes tantos brocoins");
  if (list.some((d) => d.week === week && !["no", "out"].includes(d.status) && [d.player, d.rival].includes(me) && [d.player, d.rival].includes(rival))) fail("Ya tenéis un duelo para esa semana");
  list.push(row(me, rival, week, { stake, prize: stake === null ? txt : null }));
  say(db, me, `⚔️ Duelo para ${rival}: a ver quién entrena más días ${week === mondayOf(todayStr()) ? "esta semana" : "la semana que viene"}. Nos jugamos ${stake ? `${stake} brocoins` : `«${txt}»`}`);
}
export function duelAnswer(db, players, me, id, ok) {
  const d = ensure(db, players, me).list.find((x) => x.id === id && x.rival === me);
  if (!d) fail("Ese duelo ya no existe");
  if (d.status !== "sent") fail("Ese duelo ya está contestado");
  if (ok && d.stake > funds(db, players, me)) fail("No tienes tantos brocoins");
  d.status = ok ? "on" : "no";
  say(db, me, ok ? `⚔️ Duelo aceptado: ${d.player}, prepárate. Nos jugamos ${d.stake ? `${d.stake} brocoins` : `«${d.prize}»`}` : `⚔️ Duelo rechazado: hoy no, ${d.player}`);
}
export function duelCancel(db, me, id) {
  const d = db.du.list.find((x) => x.id === id && x.player === me && x.status === "sent");
  if (!d) fail("Ya no se puede retirar");
  db.du.list = db.du.list.filter((x) => x !== d);
  say(db, me, `⚔️ Duelo retirado: ${d.rival}, me lo he pensado mejor`);
}
export function duelPaid(db, me, id) {
  const d = db.du.list.find((x) => x.id === id && x.winner === me && x.prize && !x.paid_at);
  if (!d) fail("Solo lo marca quien ganó, y una vez");
  d.paid_at = now();
}

// Solo demo
export function duelDemo(db, players, me, what) {
  const s = ensure(db, players, me), mon = mondayOf(todayStr()), week = target(), cz = s.crazy.find((c) => c.week === mon);
  if (what === "ask") {
    const free = players.filter((p) => p !== me && !s.list.some((d) => d.week === week && !["no", "out"].includes(d.status) && [d.player, d.rival].includes(p) && [d.player, d.rival].includes(me)));
    if (!free.length) fail("Ya tienes un duelo con todos. Dale a «Terminar la semana»");
    const [stake, prize] = [[100, null], [null, "El desayuno del domingo"], [50, null], [null, "Lavar el coche"]][(s.k = ((s.k ?? -1) + 1) % 4)];
    duelNew(db, players, free[0], me, stake, prize);
  }
  if (what === "yes") {
    const l = s.list.filter((d) => d.player === me && d.status === "sent");
    if (!l.length) fail("No tienes ningún reto esperando. Reta antes a alguien");
    for (const d of l) duelAnswer(db, players, d.rival, d.id, true);
  }
  if (what === "end") {
    const l = s.list.filter((d) => d.status === "on");
    if (!l.length) fail("No hay ningún duelo en juego");
    // Los que empezaban la semana que viene se juegan ya, con días inventados
    for (const d of l) d.week > mon ? (close(db, d, 1 + Math.floor(Math.random() * 5), 1 + Math.floor(Math.random() * 5)), (d.week = mon)) : close(db, d);
    say(db, players[0], `⚔️ Duelos ${weekRange(mon)}\n${l.map((d) => `${d.player} ${d.n1} – ${d.n2} ${d.rival}: ${d.status === "tie" ? "empate, no paga nadie" : `${d.winner} gana ${d.stake ? `${d.stake} brocoins` : `«${d.prize}»`}`}`).join("\n")}`);
  }
  if (what === "rule") { const k = Object.keys(CRAZY); Object.assign(cz, { rule: k[(k.indexOf(cz.rule) + 1) % k.length], settled_at: null, pays: {} }); say(db, players[0], `🎲 Semana loca: ${CRAZY[cz.rule].t}\n${CRAZY[cz.rule].d}. Vale hasta el domingo.`); }
  if (what === "pay") {
    if (cz.settled_at) fail("Ya está pagada. Dale a «Ver otra regla»");
    Object.assign(cz, { settled_at: now(), pays: only(crazyPays(cz.rule, mon)) });
    const w = Object.entries(cz.pays).sort((a, b) => b[1] - a[1]).map(([p, a]) => `${p} ${a}`).join(", ");
    say(db, players[0], `🎲 Semana loca pagada: ${CRAZY[cz.rule].t}\n${w ? `Se llevan brocoins: ${w}` : "No ha cobrado nadie. Ni un brocoin"}`);
  }
}
