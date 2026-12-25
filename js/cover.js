/* ------------------------------------------------------------------ */
/*  LA PORTADA: el periódico de cada lunes, con los titulares de la      */
/*  semana. Se escribe sola a partir de los datos: no guarda nada y la   */
/*  misma semana da siempre los mismos titulares.                        */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, DEMO } from "./state.js";
import { $, esc, plural, joinNames, firstOpenDay, addDays, mondayOf, daysBetween, dayOfTs, dowIndex, weekRange, parseDay } from "./util.js";
import { icon } from "./icons.js";
import { avatar } from "./ui.js";
import { vhead } from "./ranking.js";
import { SEASONS, seasonOn, seasonName, verdict, trialVerdict, groupStreak, weekWinner, tieText } from "./stats.js";
import { excuseOfWeek } from "./museum.js";

const START = CONFIG.SEASON_START, END = CONFIG.SEASON_END;
const SEEN = "brocoli-cover-seen";
const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.codePointAt(0)) >>> 0; return h; };
const isAre = (who, one, many) => (who.length === 1 ? one : many);

// Última semana cerrada (el domingo se puede subir hasta las 2:00 del lunes)
const lastClosed = () => addDays(mondayOf(firstOpenDay()), -7);
// Ediciones: desde el lunes en que empieza la temporada hasta la última semana
export function editions() {
  const out = [], first = addDays(mondayOf(START), -7);
  for (let w = lastClosed(); w >= first; w = addDays(w, -7)) if (w <= END) out.push(w);
  return out;
}

export const editionNum = (mon) => Math.round(daysBetween(addDays(mondayOf(START), -7), mon) / 7) + 1;

function facts(mon) {
  const to = addDays(mon, 6), prev = addDays(mon, -1), inWeek = (d) => d >= mon && d <= to;
  const sea = seasonOn(mon < START ? START : mon); // las faltas y los entrenos de cada titular son los de su temporada
  const rows = state.stats.stats.map((s) => {
    const i = s.weeks.findIndex((x) => x.w === mon || (x.w < mon && x.to >= mon)), w = s.weeks[i];
    let gone = 0;
    for (let k = i; k >= 0 && s.weeks[k].n === 0 && s.weeks[k].goal > 0; k--) gone++;
    let before = 0;
    for (let k = i - 1; k >= 0 && !s.weeks[k].missing; k--) before++;
    const upto = (d) => ({ faltas: s.weeks.filter((x) => x.to >= sea.from && x.to <= d).reduce((a, x) => a + x.missing, 0), n: [...s.allDays].filter((x) => x >= sea.from && x <= d).length });
    return { name: s.name, n: [...s.allDays].filter(inWeek).length, miss: w?.missing || 0, goal: w?.goal ?? null, gone, before, now: upto(to), old: upto(prev),
      ran: state.plans.filter((p) => p.player === s.name && inWeek(p.day) && p.cancelled_at && !s.allDays.has(p.day)).length };
  });
  const lead = (k, t) => { const m = Math.max(0, ...rows.map((r) => r[t][k])); return m ? rows.filter((r) => r[t][k] === m).map((r) => r.name) : []; };
  const when = (x) => inWeek(dayOfTs(x.created_at));
  return { mon, to, sea, rows, team: rows.reduce((a, r) => a + r.n, 0), loser: lead("faltas", "now"), loser0: lead("faltas", "old"), king: lead("n", "now"), king0: lead("n", "old"),
    trials: state.trials.filter(when).map((t) => ({ ...t, st: trialVerdict(t).status })), pending: [...state.trials.filter((t) => inWeek(t.day) && trialVerdict(t).status === "pending"), ...state.excuses.filter((e) => e.day <= to && (e.day_end || e.day) >= mon && verdict(e).status === "pending")].length };
}

/* ---------------- Titulares ---------------- */
// [puntos, clave, a quién, antetítulo, titulares posibles, textos posibles]. Van rotando con el número: no se repiten seguidos
function news(f) {
  const turn = daysBetween("2020-01-06", f.mon) / 7, pick = (l, key) => (Array.isArray(l) ? l[(turn + hash(key)) % l.length] : l);
  const out = [], add = (pts, key, who, kicker, titles, text) => out.push({ pts, key, who, kicker, title: pick(titles, key), text: pick(text, key + "t") });
  const names = (who) => joinNames(who), all = state.players.map((p) => p.name);
  // Un solo MVP, el mismo que el del resumen y el del cromo
  const win = weekWinner(f.mon), best = win?.n || 0, mvp = win ? [win.name] : [], tie = win && tieText(win);
  if (f.mon < START) {
    add(100, "inicio", all, "Edición especial", ["Empieza la desgracia"], `Arranca la temporada: ${CONFIG.WEEKLY_GOAL} entrenos por semana, ${all.length} brócolis y una cena de Navidad en juego. Hoy nadie debe nada. Disfrutadlo.`);
    if (mvp.length && mvp.length < all.length) add(60, "calienta", mvp, "Pretemporada", [`${names(mvp)} ya ${isAre(mvp, "calienta", "calientan")}`], `${plural(best, "entreno", "entrenos")} cuando todavía no contaba. O muchas ganas, o mucho turrón que bajar.`);
    const zero = f.rows.filter((r) => !r.n).map((r) => r.name);
    if (zero.length && zero.length < all.length) add(50, "reserva", zero, "Última hora", [`${names(zero)} se ${isAre(zero, "reserva", "reservan")} para la temporada`], "Ni un entreno de calentamiento. Fuentes cercanas al sofá confirman que es estrategia.");
    return out;
  }
  const g = groupStreak(f.to);
  if (f.to === f.sea.to) { // se cierra una temporada: abre el periódico
    const last = f.sea === SEASONS.at(-1), year = last ? state.stats.dinnerWho : [], bad = year.length ? year : f.loser, some = bad.length && bad.length < all.length;
    const king = f.king.length && f.king.length < all.length ? `${names(f.king)}, Rey del Gym con ${plural(f.rows.find((r) => r.name === f.king[0]).now.n, "entreno", "entrenos")}. ` : "";
    add(120, "final", some ? bad : f.king.length ? f.king : all, `Fin de la ${seasonName(f.sea)}`, some ? [`${names(bad)}, Fucking Loser${bad.length > 1 && !last ? "s" : ""} ${last ? "máximo" + (bad.length > 1 ? "s" : "") : "de la temporada"}`] : [last ? "Se acabó el año" : "Se acabó la temporada"],
      `${king}${last ? "La media de las tres temporadas no perdona: la cena de Navidad ya tiene quien la pague." : "Las faltas vuelven a cero, pero la media sigue contando para la cena de Navidad."}`);
  }
  if (!f.team) add(99, "huelga", all, "Paro total", ["Huelga general", "Nadie. Ni uno.", "El gym, vacío", "Cero patatero"], ["Cero entrenos entre todos. El gimnasio ha llamado para preguntar si estáis bien.", "Ni un entreno. Se estudia cambiar el nombre a Team Sofá."]);
  if (g.last?.w === f.mon && !g.last.bad.length && f.team) add(74 + Math.min(20, 3 * g.streak), "todos", all, "Pleno", g.streak > 1 ? [`${g.streak} semanas seguidas sin un solo fallo`, `El grupo no falla: ya van ${g.streak} semanas`] : ["Milagro: han cumplido todos", "Pleno al quince: cumplen todos", "Semana perfecta", "Todos. Han ido todos."], ["Ni una falta en toda la semana. Los expertos no se lo explican.", "Cero faltas. Se investiga si alguien ha cambiado el agua del grupo.", "Nadie ha fallado. Guardad este número, que no habrá muchos."]);
  if (g.last?.w === f.mon && g.last.bad.length && g.before > 1) add(92, "rompe", g.last.bad, "Se acabó lo bueno", [`${names(g.last.bad)} ${isAre(g.last.bad, "rompe", "rompen")} la racha del grupo`], `Eran ${g.before} semanas seguidas cumpliendo todos. El vestuario pide explicaciones.`);
  const nl = f.loser.filter((n) => !f.loser0.includes(n));
  if (nl.length && f.loser.length < all.length) add(f.loser0.length ? 86 : 84, "loser", nl, "La cena peligra", f.loser0.length ? [`${names(nl)}, ${isAre(nl, "nuevo Fucking Loser", "nuevos Fucking Losers")}`, `Cambio en el fondo: ${names(nl)} ${isAre(nl, "ya manda", "ya mandan")} en faltas`] : [`${names(nl)} ${isAre(nl, "estrena", "estrenan")} el título de Fucking Loser`], `${plural(f.rows.find((r) => r.name === nl[0]).now.faltas, "falta", "faltas")} en la temporada${nl.length > 1 ? " cada uno" : ""}. ${isAre(nl, "Que vaya", "Que vayan")} mirando el precio del marisco.`);
  for (const r of f.rows.filter((x) => x.gone)) add(76 + 4 * Math.min(4, r.gone), "perdido", [r.name], "Sucesos", r.gone > 1 ? [`${r.name}, ${r.gone} semanas en paradero desconocido`, `Sigue la búsqueda de ${r.name}`, `${r.name}: ${r.gone} semanas sin dar señales`] : [`Desaparecido ${r.name}`, `${r.name} no aparece por el gym`, `¿Dónde está ${r.name}?`, `Alerta por la ausencia de ${r.name}`, `${r.name} se toma la semana sabática`, `Un sofá retiene a ${r.name}`], r.gone > 1 ? ["La familia ya ha puesto carteles. Se ofrece recompensa: un batido.", "El torno del gym ya no reconoce su tarjeta."] : ["Cero entrenos en toda la semana. Fue visto por última vez cerca de un sofá.", "Ni un entreno. Su taquilla empieza a oler a cerrado.", "Cero de tres. Dice que la semana que viene, seguro.", "Ni una foto. La policía descarta un secuestro: era pereza."]);
  const nk = f.king.filter((n) => !f.king0.includes(n));
  if (nk.length && f.king.length < all.length) add(f.king0.length ? 73 : 66, "rey", nk, "Trono", f.king0.length ? [`${names(nk)} ${isAre(nk, "le quita", "le quitan")} la corona a ${names(f.king0)}`, `Hay nuevo rey: ${names(nk)}`, `${names(nk)} ${isAre(nk, "asalta", "asaltan")} el trono`, `Golpe de estado de ${names(nk)}`, `${names(f.king0)} ${isAre(f.king0, "cae", "caen")}. ${names(nk)} ${isAre(nk, "manda", "mandan")}`] : [`${names(nk)}, ${isAre(nk, "primer rey", "primeros reyes")} de la temporada`], `${plural(f.rows.find((r) => r.name === nk[0]).now.n, "entreno", "entrenos")} en la temporada. ${pick(["De momento, sin humildad ninguna.", "Ya ha pedido que le llamen de usted.", "El vestuario empieza a estar harto.", "La corona pesa, pero menos que las pesas."], "rk")}`);
  if (mvp.length) add(56 + 2 * best, "mvp", mvp, "MVP de la semana", best >= 6 ? [`${names(mvp)} ya ${isAre(mvp, "paga", "pagan")} alquiler en el gym`, `Alguien tiene que parar a ${names(mvp)}`, `${names(mvp)}: ¿no ${isAre(mvp, "tiene", "tienen")} casa?`] : [`${names(mvp)}, ${isAre(mvp, "el mejor", "los mejores")} de la semana`, `Exhibición de ${names(mvp)}`, `${names(mvp)} no ${isAre(mvp, "perdona", "perdonan")}`, `Lección de ${names(mvp)}`, `${names(mvp)} ${isAre(mvp, "saca", "sacan")} pecho`, `La semana es de ${names(mvp)}`, `${names(mvp)} ${isAre(mvp, "deja", "dejan")} en evidencia al resto`, `Otra dimensión: ${names(mvp)}`, `Aplausos para ${names(mvp)}`], `${plural(best, "entreno", "entrenos")}. ${tie || pick(["El resto dice que tenía cosas que hacer.", "Sus rivales alegan agujetas.", "Se rumorea que hasta hizo pierna.", "El espejo del gym ya le saluda.", "Los demás prometen reaccionar. El lunes."], "mt")}`);
  for (const t of f.trials) {
    if (t.st === "guilty") add(80, "culpable", [t.player], "Tribunales", [`Culpable: ${t.player} intentó colarla`, `${t.player}, cazado`, `La foto de ${t.player} no convence`, `Entreno falso de ${t.player}`, `${t.player}, sentenciado`], [`${t.accuser} lo denunció y el jurado no tuvo dudas. Ese entreno no cuenta.`, `Denuncia de ${t.accuser}, voto del jurado y un entreno menos.`]);
    if (t.st === "innocent") add(63, "inocente", [t.accuser], "Tribunales", [`${t.accuser} acusa a ${t.player} y le sale caro`, `${t.player} era inocente. ${t.accuser} paga`, `Ridículo de ${t.accuser} en el juzgado`, `${t.accuser} pierde el juicio`], ["Cien brocoins por desconfiar de un compañero. Feísimo.", "La denuncia no se sostenía. Cien brocoins menos y una disculpa pendiente."]);
  }
  for (const r of f.rows.filter((x) => x.miss && x.before >= 4)) add(68, "personal", [r.name], "Fin de una era", [`Se acabó la racha de ${r.name}`, `${r.name} tropieza después de ${r.before} semanas`, `${r.name} también es humano`, `Adiós a la racha de ${r.name}`], [`Llevaba ${r.before} semanas seguidas cumpliendo. Todo lo bueno se acaba, sobre todo si no vas.`, `${r.before} semanas sin fallar, tiradas por la borda. Vuelta a empezar.`]);
  const ran = f.rows.filter((r) => r.ran).sort((a, b) => b.ran - a.ran)[0];
  if (ran) add(52 + 4 * Math.min(4, ran.ran), "rajado", [ran.name], "Promesas", ran.ran > 1 ? [`${ran.name} dijo ${ran.ran} veces que iba`, `${ran.ran} plantones de ${ran.name}`, `${ran.name}, ${ran.ran} rajadas en una semana`] : [`${ran.name} dijo que iba`, `Plantón de ${ran.name}`, `${ran.name} se raja a última hora`, `«Hoy voy», dijo ${ran.name}`, `La palabra de ${ran.name}, en mínimos`], ["No fue. Seguiremos informando.", "No se presentó. Nadie se sorprendió.", "Avisó, se apuntó y se bajó. Todo en el mismo día.", "Le esperaban en la puerta. Todavía le esperan."]);
  const miss = f.rows.filter((r) => r.miss).sort((a, b) => b.miss - a.miss);
  if (miss.length) add(48, "faltas", miss.map((r) => r.name), "Parte de bajas", [plural(miss.reduce((a, r) => a + r.miss, 0), "falta nueva", "faltas nuevas"), `Caen ${plural(miss.reduce((a, r) => a + r.miss, 0), "falta", "faltas")}`.replace("Caen 1 falta", "Cae una falta")], `${miss.map((r) => `${r.name}, ${r.miss}`).join("; ")}. ${pick(["La cena se va pagando sola.", "El restaurante ya se frota las manos.", "Todo queda apuntado.", "Las excusas, en ventanilla."], "ft")}`);
  if (f.team) add(20, "equipo", [], "En cifras", [`${plural(f.team, "entreno", "entrenos")} entre todos`], ["El dato es bueno, malo o regular según a quién le preguntes.", "Suficientes para mover un camión. Pequeño.", "Hacienda no pide declararlos.", "La media sale regular, como la espalda."]);
  return out;
}
const WEATHER = ["Agujetas generalizadas el martes. Riesgo alto de pereza a partir del jueves.", "Nubes de excusas por la tarde. Se despeja el viernes a la hora de las cañas.", "Frío en el banco de pierna. Lleva semanas sin acercarse nadie.", "Ola de calor en el sofá. Se recomienda no sentarse.", "Vientos de «mañana voy» con rachas fuertes el domingo.", "Heladas en la zona de cardio: no pasa un alma.", "Chubascos de sudor en el press de banca. Paraguas no; toalla, sí.", "Alerta amarilla por tupper de pollo con arroz en toda la zona.", "Niebla mental después de comer. Visibilidad del gym: nula.", "Cielos despejados. Se acaba una excusa."];
const ADS = [(n) => `Vendo pase del gym. Como nuevo. Razón: ${n}.`, (n) => `Se busca compañero de entreno que tire de ${n}. Imprescindible grúa.`, (n) => `${n} cambia mancuernas por mando de la tele.`, (n) => `Clases de excusas. Todos los niveles. Profesor: ${n}.`, (n) => `Perdida la motivación de ${n}. Se gratificará.`, (n) => `Se alquila hueco en el sofá, junto a ${n}. Ambiente tranquilo.`, (n) => `Regalo botella de agua de ${n}. Precinto intacto.`, (n) => `${n} busca despertador que insista.`, (n) => `Curso rápido: cómo llegar al gym desde casa de ${n}. Son diez minutos.`];

function edition(mon) {
  const f = facts(mon), list = news(f).sort((a, b) => b.pts - a.pts), main = list[0];
  // Tres noticias más, sin repetir tema ni cebarse con el mismo más de dos veces
  const side = [], times = {};
  const count = (x) => { if (x.who.length < 3) for (const n of x.who) times[n] = (times[n] || 0) + 1; };
  count(main);
  for (const x of list.slice(1)) {
    if (side.length === 3) break;
    if (side.concat(main).some((y) => y.key === x.key) || (x.who.length && x.who.length < 3 && x.who.some((n) => times[n] >= 2))) continue;
    side.push(x); count(x);
  }
  const lazy = [...f.rows].filter((r) => r.goal !== 0).sort((a, b) => a.n - b.n || b.now.faltas - a.now.faltas || a.name.localeCompare(b.name))[0]?.name || state.players[0].name;
  const num = editionNum(mon);
  return { f, main, side, num, weather: WEATHER[num % WEATHER.length], ad: ADS[(num * 2) % ADS.length](lazy), excuse: excuseOfWeek(mon, f.to) };
}

/* ---------------- El periódico ---------------- */
const longDay = (d) => parseDay(d).toLocaleDateString("es-ES", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
// Los titulares comprados en la tienda
const paid = (mon) => (state.shop?.orders || []).filter((o) => o.kind === "titular" && o.week === mon).map((o) => `<article class="cv-paid"><small>Publirreportaje</small><div>${avatar(o.target, 52)}<h3>${esc(o.body)}</h3></div><p>Sobre ${esc(o.target)}. Pagado por ${esc(o.player)}${o.back_of ? ", en respuesta" : ""}.</p></article>`).join("");
let el = null;
export const coverOpen = () => !!el;
export function closeCover() { el?.remove(); el = null; document.body.classList.remove("noscroll"); }
export function openCover(mon) {
  closeCover();
  const e = edition(mon), { f, main } = e, rows = [...f.rows].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  el = document.createElement("div");
  el.className = "cover";
  el.innerHTML = `<div class="cv-paper" role="dialog" aria-modal="true" aria-label="La portada">
    <header><div class="cv-top"><span>N.º ${e.num}</span><span>${esc(longDay(addDays(mon, 7)))}</span><span>Gratis</span></div>
      <h1>El Brócoli</h1><p>Diario deportivo de los que dicen que mañana van</p></header>
    ${paid(mon)}
    <article class="cv-main"><small>${esc(main.kicker)}</small><h2>${esc(main.title)}</h2>
      ${main.who.length ? `<div class="cv-faces n${Math.min(5, main.who.length)}">${main.who.slice(0, 6).map((n) => avatar(n, main.who.length === 1 ? 132 : main.who.length < 4 ? 84 : 48)).join("")}</div>` : ""}
      <p>${esc(main.text)}</p></article>
    ${e.side.length ? `<div class="cv-side">${e.side.map((x) => `<article><small>${esc(x.kicker)}</small><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></article>`).join("")}</div>` : ""}
    ${e.excuse ? `<article class="cv-ex"><small>La excusa de la semana</small><blockquote>«${esc(e.excuse.reason)}»</blockquote><p>${esc(e.excuse.player)}. ${verdict(e.excuse).status === "rejected" ? "No coló." : "Y coló."}</p></article>` : ""}
    <div class="cv-foot"><section><small>Entrenos ${esc(weekRange(mon))}</small><table>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.n}</td></tr>`).join("")}</table></section>
      <section><small>El tiempo</small><p>${esc(e.weather)}</p><small>Anuncios</small><p>${esc(e.ad)}</p></section></div>
    ${f.pending ? `<p class="cv-note">Cifras a falta de ${plural(f.pending, "juicio", "juicios")} por resolver.</p>` : ""}
    <button class="btn wide cv-close" data-cover-x>Cerrar el periódico</button></div>
    <button class="icon-btn cv-x" data-cover-x aria-label="Cerrar">${icon("x")}</button>`;
  document.body.append(el);
  document.body.classList.add("noscroll");
}

// La primera vez que se abre la app el lunes (o el martes o el miércoles, si no se abrió antes)
export function maybeCover(busy = false) {
  if (busy || el || !state.me || !state.stats || state.view !== "home") return;
  const mon = editions()[0];
  if (!mon || mon !== lastClosed() || (!DEMO && dowIndex(firstOpenDay()) > 2)) return;
  try { if (localStorage.getItem(SEEN) === mon) return; localStorage.setItem(SEEN, mon); } catch { return; }
  // Es un extra: si algo falla, que no impida entrar en la app
  try { openCover(mon); } catch (err) { console.warn("portada", err); closeCover(); }
}

/* ---------------- Hemeroteca ---------------- */
export function renderPress() {
  const list = editions();
  $("#view-press").innerHTML = `${vhead("La portada", icon("newspaper", "green"), true)}
    <p class="muted small">El periódico del grupo sale cada lunes con lo mejor y lo peor de la semana. Aquí están todos los números.</p>
    ${list.length ? list.map((w, i) => { const e = edition(w); return `<button class="card pr-row" data-cover="${w}"><span class="pr-n">N.º ${e.num}</span><div><small>${esc(weekRange(w))}${i ? "" : " · última"}</small><b>${esc(e.main.title)}</b></div>${icon("chevron")}</button>`; }).join("")
      : `<div class="card"><b>El primer número sale el lunes ${esc(weekStart())}</b><p class="muted small">Te saldrá solo al abrir la app. Los siguientes, cada lunes.</p></div>`}`;
}
const weekStart = () => parseDay(START).toLocaleDateString("es-ES", { timeZone: "UTC", day: "numeric", month: "long" });
export function onCoverClick(q) {
  let b;
  if (q("[data-cover-x]")) { closeCover(); return true; }
  if ((b = q("[data-cover]"))) { openCover(b.dataset.cover); return true; }
  return el && q(".cover") ? true : false;
}
