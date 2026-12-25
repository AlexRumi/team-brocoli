/* ------------------------------------------------------------------ */
/*  La tienda en modo DEMO: imita las reglas de migracion-v29-tienda.   */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { todayStr, firstOpenDay, addDays, mondayOf, uid } from "./util.js";
import { SKINS, TARA, skinName, onSale } from "./skins.js";
import { funds, say } from "./demo-bets.js";
import { duelState } from "./demo-duels.js";

const H = 3600000, COST = { avatar: 300, mote: 250, titular: 200, cromo: 200, reto: 200, corona: 200, fijar: 150, escudo: 150 };
const LAST = { avatar: 24 * H, mote: 72 * H, reto: 72 * H, cromo: 168 * H, corona: 24 * H, fijar: 24 * H, escudo: 168 * H };
const now = () => new Date().toISOString();
const live = (o) => !!o.ends_at && Date.parse(o.ends_at) > Date.now();
const pending = (list, o) => o.kind === "reto" && !o.done_at && Date.parse(o.ends_at) + 72 * H > Date.now() && !list.some((x) => x.back_of === o.id);
const fail = (m) => { throw new Error(m); };

function ensure(db, players, me) {
  if (db.shop) return db.shop;
  db.shop = { orders: [], gift: {} };
  // Ejemplos: un mote, un aspecto puesto y un titular en la portada del último lunes
  const [, b, c, d, e] = players.filter((p) => p !== me).length > 3 ? [me, ...players.filter((p) => p !== me)] : [];
  if (!b) return db.shop;
  const ago = (h) => new Date(Date.now() - h * H).toISOString();
  db.shop.orders.push(
    { id: uid(), player: d, kind: "mote", target: e, body: "El Sofá Humano", price: 250, created_at: ago(20), ends_at: new Date(Date.now() + 52 * H).toISOString() },
    { id: uid(), player: b, kind: "aspecto", target: null, body: "neon", price: 250, worn: true, created_at: ago(90) },
    { id: uid(), player: d, kind: "titular", target: c, body: `${c} se apunta a pilates por error y le gusta`, price: 200, week: addDays(mondayOf(firstOpenDay()), -7), created_at: ago(120) });
  return db.shop;
}
export function shopState(db, players, me) {
  const s = ensure(db, players, me), d0 = firstOpenDay(), du = duelState(db, players, me);
  return structuredClone({
    ...du,
    open: todayStr() >= CONFIG.SEASON_START, balance: funds(db, players, me),
    orders: s.orders.filter((o) => o.kind !== "aspecto" && (o.kind !== "titular" || o.player === me || addDays(o.week, 7) <= d0)).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    skins: s.orders.filter((o) => o.kind === "aspecto" && (o.worn || o.player === me)).map((o) => ({ player: o.player, skin: o.body, worn: !!o.worn })),
  });
}
export function shopBuy(db, players, me, kind, target, body, free = false) {
  const list = ensure(db, players, me).orders, wk = mondayOf(firstOpenDay());
  let k = kind, txt = (body || "").trim().replace(/\s+/g, " "), back = null, cost = COST[kind];
  if (kind === "devolver") {
    const when = (o) => (o.kind === "titular" ? addDays(o.week, 7) : o.created_at);
    const old = list.filter((o) => o.target === me && ["avatar", "mote", "cromo", "titular", "reto"].includes(o.kind) && (o.kind !== "reto" || (!o.done_at && Date.parse(o.ends_at) + 72 * H > Date.now())) && (o.kind === "titular" ? addDays(o.week, 7) <= firstOpenDay() && addDays(o.week, 14) > firstOpenDay() : Date.now() - Date.parse(o.created_at) < 168 * H)).sort((a, b) => when(b).localeCompare(when(a)))[0];
    if (!old) fail("No tienes ninguna maldad que devolver");
    if (old.back_of) fail("Esa ya era una devolución: aquí se acaba");
    if (list.some((o) => o.back_of === old.id)) fail("Esa ya la has devuelto");
    if (old.kind === "reto" && !live(old)) fail("Se te ha pasado el plazo: ya no puedes devolverlo");
    k = old.kind; target = old.player; txt = old.body; back = old; cost = 350;
  }
  if (k === "aspecto") {
    if (!SKINS[txt]) fail("Ese aspecto no existe");
    if (list.some((o) => o.player === me && o.kind === k && o.body === txt)) fail("Ese aspecto ya es tuyo");
    if (!onSale(txt)) fail("Ahora no está a la venta");
    cost = SKINS[txt].p; target = null;
  } else if (["avatar", "mote", "titular", "cromo", "reto"].includes(k)) {
    if (!players.includes(target)) fail("Elige a quién");
    if (target === me) fail("A ti mismo no");
    if (list.some((o) => o.target === target && o.kind === "escudo" && live(o))) fail(`${target} tiene un escudo`);
    if (k === "titular") {
      if (list.some((o) => o.target === target && o.kind === k && o.week === wk)) fail(`Alguien se te ha adelantado: ya hay un titular sobre ${target} para el lunes`);
      if (txt.length < 5 || txt.length > 70) fail("El titular tiene que tener entre 5 y 70 letras");
    } else if (list.some((o) => o.target === target && ["avatar", "mote", "cromo"].includes(o.kind) && live(o))) fail(`${target} ya tiene una maldad encima`);
    else if (list.some((o) => o.target === target && pending(list, o))) fail(`${target} ya tiene un reto encima`);
    if (k === "reto" && (txt.length < 5 || txt.length > 100)) fail("El reto tiene que tener entre 5 y 100 letras");
    if (k === "mote" && (txt.length < 2 || txt.length > 20)) fail("El mote tiene que tener entre 2 y 20 letras");
    if (k === "cromo" && txt !== "tara" && !SKINS[txt]) fail("Elige un cromo");
  } else {
    if (!cost) fail("Eso no está en la tienda");
    target = me;
    if (k === "fijar" && (txt.length < 2 || txt.length > 140)) fail("El mensaje tiene que tener entre 2 y 140 letras");
    const busy = list.find((o) => o.kind === k && live(o) && (k === "fijar" || o.player === me));
    if (busy) fail(k === "fijar" ? `El hueco es de ${busy.player} hasta mañana` : "Ya tienes uno en marcha");
  }
  if (free) cost = 0;
  if (cost > funds(db, players, me)) fail("No tienes tantos brocoins");
  if (k === "aspecto") list.forEach((o) => { if (o.player === me) o.worn = false; });
  if (back?.ends_at && live(back)) back.ends_at = now();
  list.push({ id: uid(), player: me, kind: k, target, body: txt || null, price: cost, week: k === "titular" ? wk : null, worn: k === "aspecto", back_of: back?.id || null, created_at: now(), ends_at: LAST[k] ? new Date(Date.now() + LAST[k]).toISOString() : null });
  const pre = back ? "😈 Maldad devuelta: " : "😈 Maldad: ";
  if (k === "fijar") say(db, me, txt);
  if (k === "reto") say(db, me, `😈 Reto ${back ? "devuelto a" : "para"} ${target}: «${txt}». Tiene 3 días. Si lo cumple, se lleva 200 brocoins. Si no, será un Gallina`);
  if (k === "avatar") say(db, me, `${pre}${target} lleva este avatar durante 24 horas: ${txt.split("|")[0]}`);
  if (k === "mote") say(db, me, `${pre}durante 3 días, ${target} se llama «${txt}»`);
  if (k === "cromo") say(db, me, `${pre}durante una semana, el cromo de ${target} es «${txt === "tara" ? TARA.t : skinName(txt)}»`);
}
export function shopDone(db, me, id) {
  const list = db.shop.orders, o = list.find((x) => x.id === id && x.kind === "reto" && x.player === me);
  if (!o) fail("Solo lo confirma quien mandó el reto");
  if (!pending(list, o)) fail("Ese reto ya se ha acabado");
  o.done_at = now();
  say(db, me, `😈 Reto cumplido: ${o.target} se lleva 200 brocoins por «${o.body}»`);
}
export function shopWear(db, me, skin) { db.shop.orders.forEach((o) => { if (o.player === me && o.kind === "aspecto") o.worn = o.body === skin; }); }

// Solo demo: dinero de mentira, una maldad contra ti o que llegue ya el lunes
export function shopDemo(db, players, me, what) {
  const s = ensure(db, players, me);
  if (what === "money") s.gift[me] = (s.gift[me] || 0) + 1000;
  if (what === "prank") {
    const free = players.filter((p) => p !== me && !s.orders.some((o) => o.target === p && (live(o) || pending(s.orders, o)) && ["escudo", "avatar", "mote", "cromo", "reto"].includes(o.kind)));
    const who = free[Math.floor(Math.random() * free.length)] || players.find((p) => p !== me);
    const [k, b] = [["reto", "10 burpees grabados para la story"], ["avatar", "🤡|#f27fb2"], ["mote", "Mañana Voy"], ["cromo", "navi"], ["cromo", "tara"]][(s.n = ((s.n ?? -1) + 1) % 5)];
    s.orders.forEach((o) => { if (o.target === me && live(o) && ["avatar", "mote", "cromo"].includes(o.kind)) o.ends_at = now(); });
    s.orders = s.orders.filter((o) => !(o.target === me && pending(s.orders, o)));
    shopBuy(db, players, who, k, me, b, true);
  }
  if (what === "late") s.orders.forEach((o) => { if (o.kind === "reto" && live(o)) o.ends_at = new Date(Date.now() - 60000).toISOString(); });
  if (what === "monday") s.orders.forEach((o) => { if (o.kind === "titular" && o.week === mondayOf(firstOpenDay())) o.week = addDays(o.week, -7); });
}
