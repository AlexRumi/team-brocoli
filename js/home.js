/* ------------------------------------------------------------------ */
/*  INICIO: centro de operaciones de cada brócoli                       */
/* ------------------------------------------------------------------ */
import { trialAlerts } from "./trials.js";
import { storiesBar } from "./stories.js";
import { CONFIG } from "../config.js";
import { state, app, GOAL, DEMO, KEYS } from "./state.js";
import { $, esc, plural, joinNames, todayStr, addDays, mondayOf, parseDay, daysBetween, niceDay, shortDay, hourMadrid, lateNight, firstOpenDay, ago, compressImage, dayOfTs, toast, vibrate, madridMidnightMs, countdownParts, photoDay, errText, weekRange, isNews } from "./util.js";
import { icon } from "./icons.js";
import { pushAsk, pushLater, setPushOn } from "./push.js";
import { photoButtons } from "./photo.js";
import { packCard } from "./cards.js";
import { prankCard } from "./shop.js";
import { seasonCard } from "./seasons.js";
import { duelCard, weekGames } from "./duels.js";
import { avatar, mascot, progress, openSheet, closeSheet, celebrate, medalPopup } from "./ui.js";
import { seasonOn, seasonName, groupStreak, withMates, verdict, excuseEnd, excuseWhat, awayOn, canAppealExcuse, juiciosToVote, trialsToVote, medalsFor, challengeProgress, CHALLENGE_KINDS, weeklySummary } from "./stats.js";

const WD = ["L", "M", "X", "J", "V", "S", "D"];

function greeting() {
  const h = hourMadrid();
  return h < 6 ? "Buenas noches" : h < 14 ? "Buenos días" : h < 21 ? "Buenas tardes" : "Buenas noches";
}

function seasonText(today) {
  const { SEASON_START: s, SEASON_END: e } = CONFIG;
  if (today < s) return `Pretemporada · la temporada empieza el <b>${esc(niceDay(s))}</b> (faltan ${daysBetween(today, s)} días). Lo de antes no suma faltas.`;
  if (today > e) return "<b>Año terminado.</b> La clasificación final está en Ranking.";
  const sea = seasonOn(today), left = daysBetween(today, sea.to);
  return `${seasonName(sea)} · ${left ? `quedan <b>${plural(left, "día", "días")}</b>` : "<b>último día</b>"}`;
}

/* ---------------- Actividad del grupo (también la usa el chat) ---------------- */
export function activityEvents(sinceTs) {
  const ev = [];
  for (const c of state.checkins) {
    if (sinceTs && c.created_at < sinceTs) continue;
    ev.push({ ts: c.created_at, who: c.player, kind: "checkin", text: `ha entrenado${withMates(c)}${c.day !== dayOfTs(c.created_at) ? " (ayer)" : ""}`, emoji: "💪", photo: c.url, id: c.id });
  }
  for (const p of state.plans) {
    if (p.cancelled_at || (sinceTs && p.created_at < sinceTs)) continue;
    const label = p.day === dayOfTs(p.created_at) ? "hoy" : "mañana";
    ev.push({ ts: p.created_at, who: p.player, kind: "plan", text: `se ha apuntado para ${label}`, emoji: "🙋" });
  }
  // Reacciones a mis stories: una línea por persona y story
  const seen = new Map();
  for (const r of state.storyReacts) {
    if (r.owner !== state.me || (sinceTs && r.created_at < sinceTs)) continue;
    const k = r.story + r.player, old = seen.get(k);
    if (old) { old.emoji += r.emoji; if (r.created_at > old.ts) old.ts = r.created_at; continue; }
    const e = { ts: r.created_at, who: r.player, kind: "react", text: "ha reaccionado a tu story", emoji: r.emoji };
    seen.set(k, e); ev.push(e);
  }
  for (const e of state.excuses) {
    if (sinceTs && e.created_at < sinceTs) continue;
    ev.push({ ts: e.created_at, who: e.player, kind: "juicio", text: `ha pedido justificar ${excuseWhat(e)}`, emoji: "⚖️" });
  }
  // Logros por número de entrenos: se fechan con el fichaje que los desbloqueó
  for (const p of state.players) {
    for (const m of medalsFor(p.name)) {
      if (!m.done || !m.at || (sinceTs && m.at < sinceTs)) continue;
      ev.push({ ts: m.at, who: p.name, kind: "medal", text: `ha desbloqueado «${m.name}»`, emoji: "🏅", medal: m });
    }
  }
  return ev.sort((a, b) => b.ts.localeCompare(a.ts));
}

/* ---------------- Avisos (campana) ---------------- */
export function bellItems() {
  const since = state.lastVisit || new Date(Date.now() - 86400000).toISOString();
  const items = [];
  for (const ev of activityEvents(since).filter((x) => x.who !== state.me)) items.push({ kind: ev.kind, ts: ev.ts, html: `${ev.emoji} <b>${esc(ev.who)}</b> ${esc(ev.text)}` });
  const msgs = state.messages.filter((m) => m.created_at > since && isNews(m, state.me)).length;
  if (msgs) items.push({ kind: "chat", ts: new Date().toISOString(), html: `💬 ${plural(msgs, "mensaje nuevo", "mensajes nuevos")} en el chat` });
  const me = state.stats.byName[state.me];
  const tip = me && nudgeText(me, todayStr());
  if (tip) items.unshift({ kind: "nudge", ts: new Date().toISOString(), html: esc(tip) });
  return items;
}

function bellCount() {
  const seen = localStorage.getItem(KEYS.bellSeen) || "";
  return bellItems().filter((i) => i.kind === "nudge" || i.ts > seen).length;
}

export function openBell() {
  const items = bellItems();
  localStorage.setItem(KEYS.bellSeen, new Date().toISOString());
  openSheet(`<h2 class="sheet-title">${icon("bell")} Avisos</h2>
    ${items.length ? `<ul class="bell-list">${items.map((i) => `<li class="bell-${i.kind}"><span>${i.html}</span>${i.kind === "chat" ? `<button class="btn ghost sm" data-go="chat">Ver</button>` : ""}</li>`).join("")}</ul>`
      : '<p class="muted">Todo tranquilo. Nada nuevo desde tu última visita 🥦</p>'}
    <button class="btn ghost wide" data-close-sheet>Cerrar</button>`);
  renderHome();
}

/* ---------------- Pantalla de Inicio ---------------- */
export function renderHome() {
  const { byName, today, loserWho, stats } = state.stats;
  const me = byName[state.me];
  if (!me) return;
  const weekGoal = me.weekGoal;
  const left = weekGoal - me.week, away = awayOn(state.me, today);
  const nBell = bellCount();
  const nCourt = courtAlerts(today).filter((a) => a.cls !== "mine").length; // solo lo que espera algo de ti
  const rk = app.rankDelta?.(state.me);

  const header = `<header class="home-head">
    <div class="hh-brand"><span id="homeLogo">${mascot(46)}</span><div class="wordmark sm">TEAM <span>BRÓCOLI</span></div></div>
    <div class="hh-actions">
      <button class="icon-btn bell" data-court aria-label="Juicios">${icon("gavel")}${nCourt ? `<i class="badge">${nCourt}</i>` : ""}</button>
      <button class="icon-btn bell" data-bell aria-label="Avisos">${icon("bell")}${nBell ? `<i class="badge">${nBell > 9 ? "9+" : nBell}</i>` : ""}</button>
      <button class="me-btn" data-profile="${esc(state.me)}" aria-label="Mi perfil">${avatar(state.me, 36)}</button>
    </div></header>`;

  const hello = `<div class="hello">
    <h1>¡${greeting()}, ${esc(state.me)}! <span class="wave">💪</span></h1>
    <button class="pos-line" data-go="ranking">Tu posición: <b class="pos-n">${me.pos}.º</b>${rk ? `<span class="delta ${rk > 0 ? "up" : "down"}">${rk > 0 ? "▲" : "▼"}${Math.abs(rk)}</span>` : ""}<span class="title-pill">${esc(me.title)}</span></button>
    ${preseasonTarget(today) ? "" : `<div class="season-line">${seasonText(today)}</div>`}</div>`;

  const cal = WD.map((l, i) => {
    const d = addDays(mondayOf(today), i);
    const done = me.days.has(d), just = me.justified.has(d);
    const cls = done ? "done" : just ? "just" : d > today ? "future" : d < today ? "miss" : "";
    return `<div class="wc ${cls} ${d === today ? "today" : ""}"><small>${l}</small><i>${done ? icon("check") : just ? "📝" : d < today ? "" : parseDay(d).getUTCDate()}</i></div>`;
  }).join("");

  const done = left <= 0;
  const weekCard = `<div class="card week-card">
      <div class="wk-top"><div class="wk-n ${done ? "ok" : ""}">${me.week}${weekGoal ? `<small>/${weekGoal}</small>` : ""}</div>
        <div class="wk-t"><b>${away && !weekGoal ? (away.kind === "lesion" ? "A recuperarse" : "De vacaciones") : done ? "Semana cumplida" : `Te ${left === 1 ? "falta 1 entreno" : `faltan ${left} entrenos`}`}</b><span>${away && !weekGoal ? `Hasta el ${esc(shortDay(away.day_end))}` : done ? "Esta semana no sumas faltas" : preseasonTarget(today) ? "Calentamiento: aún no hay faltas" : "para no sumar faltas"}${me.weekJ ? ` · ${plural(me.weekJ, "día justificado", "días justificados")}` : ""}</span></div>
        <div class="wk-s" aria-label="Racha de ${plural(me.streak, "semana", "semanas")}"><b>🔥 ${me.streak}</b><span>racha</span></div></div>
      <div class="week-cal">${cal}</div></div>`;

  // Subir entreno y justificar, siempre a mano encima de las pestañas
  const both = allUploaded(me);
  const dock = `<div class="home-dock"><button class="cta ${both ? "done" : ""}" data-checkin ${both ? "disabled" : ""}>
      ${icon(both ? "check" : "camera")}<b>${both ? "Entreno de hoy subido" : "Subir entreno"}</b></button>
    <button class="dock-ex" data-excuse>${icon("note")}<span>Justificar</span></button></div>`;

  html(header + storiesBar() + hello + preseasonCard(today) + seasonCard() + prankCard() + duelCard() + packCard() + pushCard() + newsCard() + nudgesReceived(today) + taggedCard() + weekCard + weekGames() + plansCard(today) + summaryCard(today)
    + loserCard(stats, byName, loserWho, today) + groupWeekCard() + challengeCard() + activityCard() + dock, $("#view-home"));
  startCountdown();
}

// De 0:00 a 2:00 también queda abierto el día anterior
const allUploaded = (me) => me.didToday && (me.didYesterday || !lateNight());
const html = (s, el) => (el.innerHTML = s);

// Juicios: votar, estás acusado, puedes recurrir. Salen en el botón del mazo
function courtAlerts(today = todayStr()) {
  const alerts = trialAlerts();
  for (const e of juiciosToVote().sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const v = verdict(e);
    alerts.push({ id: e.id, cls: "", text: `<b>${v.round === 2 ? "Recurso" : "Juicio"} en curso:</b> ${esc(e.player)} ${v.round === 2 ? "recurre" : "justifica"} ${esc(excuseWhat(e))}. Falta tu voto.`, btn: "Votar" });
  }
  for (const e of state.excuses.filter((x) => x.player === state.me && excuseEnd(x) >= addDays(today, -14))) {
    const v = verdict(e);
    if (v.status === "pending") alerts.push({ id: e.id, cls: "mine", text: `<b>Tu ${v.round === 2 ? "recurso" : "juicio"} está en votación</b> (${esc(excuseWhat(e).replace(/^las? /, ""))}): ✅ ${v.cur.yes.length} · ❌ ${v.cur.no.length}`, btn: "Ver" });
    else if (canAppealExcuse(e, v)) alerts.push({ id: e.id, cls: "bad", text: `<b>Te han rechazado la justificación</b> de ${esc(excuseWhat(e))}. Puedes recurrir hasta 4 días después de pedirla.`, btn: "Recurrir" });
  }
  return alerts;
}

export function openCourt() {
  const list = courtAlerts();
  openSheet(`<h2 class="sheet-title">${icon("gavel")} Juicios</h2>
    ${list.length ? `<div class="j-alerts">${list.map((a) => `<div class="j-alert ${a.cls}"><span>${a.text}</span><button class="btn primary sm" data-goto-juicio="${esc(a.id)}">${a.btn}</button></div>`).join("")}</div>` : '<p class="muted">No tienes ningún juicio pendiente.</p>'}
    <div class="row"><button class="btn ghost" data-close-sheet>Cerrar</button><button class="btn ghost" data-go="court">Ver El Juzgado</button></div>`);
}

// Quien no usa la app de Android tiene que activar los avisos: se le ofrece hasta que decida
function pushCard() {
  const ask = pushAsk();
  if (!ask) return "";
  return `<div class="card nudge-in tagged"><div class="ni-ic">🔔</div><div class="ni-tx"><b>${ask === "on" ? "Activa los avisos" : "¿Quieres avisos?"}</b>
    <span class="muted small">${ask === "on" ? "Juicios, toques y el recordatorio de las 21:00 antes de que te caiga una falta." : "En iPhone solo llegan con la app instalada en la pantalla de inicio."}</span>
    <div class="row-btns">${ask === "on" ? '<button class="btn primary sm" data-push-ask="on">Activar</button>' : '<a class="btn primary sm" style="text-decoration:none" href="bienvenida.html#instalar">Cómo instalarla</a>'}<button class="btn ghost sm" data-push-ask="no">Ahora no</button></div></div></div>`;
}
export async function onPushAsk(b) {
  b.disabled = true;
  try {
    if (b.dataset.pushAsk === "on") await setPushOn(true);
    else { pushLater(); toast("Puedes activarlos en Más → Configuración → Notificaciones"); }
  } catch (err) { app.fail(err); }
  renderHome();
}

const newsCard = () => (state.news ? `<div class="news"><div>${state.news}</div><button class="icon-btn sm" data-news-x aria-label="Cerrar">${icon("x")}</button></div>` : "");

// Resumen de la semana pasada: lunes y martes, hasta que lo cierras
export const SUMMARY_SEEN = "brocoli-summary-x";
function summaryCard(today) {
  if (!DEMO && ((parseDay(today).getUTCDay() + 6) % 7 > 1 || firstOpenDay() < mondayOf(today))) return ""; // en la demo, siempre, para poder verlo
  const s = weeklySummary();
  if (localStorage.getItem(SUMMARY_SEEN) === s.mon || (!s.team && !s.faltas.length)) return "";
  const names = (arr) => arr.map((x) => `<span class="sm-p">${avatar(x.name, 22)}${esc(x.name)}${x.n != null ? ` · ${x.n}` : ""}</span>`).join("");
  const m = s.mvp[0];
  const range = weekRange(s.mon);
  const nF = s.faltas.reduce((a, f) => a + f.n, 0), nR = s.rajadas.reduce((a, r) => a + r.days.length, 0);
  if (!state.summaryOpen) {
    return `<div class="card summary-card compact">
      <div class="psc-l"><span class="ps-pill">Resumen ${esc(range)}</span>
        <div class="smc-mvp">🏆 <b>${m ? esc(m.name) : "Desierto"}</b>${m ? `<small>${plural(m.n, "entreno", "entrenos")}</small>` : ""}</div>
        <span class="muted xs">${s.counted ? `❌ ${plural(nF, "falta", "faltas")} · ` : ""}🐔 ${plural(nR, "rajada", "rajadas")} · ${plural(s.team, "entreno", "entrenos")} del equipo</span></div>
      <button class="psc-more" data-summary-toggle aria-expanded="false">Ver más<span>▾</span></button>
    </div>`;
  }
  return `<div class="card summary-card">
    <div class="sm-h"><span class="ps-pill">Resumen ${esc(range)}</span><span class="muted xs">${plural(s.team, "entreno", "entrenos")} del equipo</span></div>
    ${m ? `<div class="sm-mvp">${avatar(m.name, 44)}<div><small>🏆 MVP DE LA SEMANA</small><b>${esc(m.name)}</b><span>${plural(m.n, "entreno", "entrenos")} · ${plural(m.kudos, "ánimo", "ánimos")}</span></div></div>` : `<div class="sm-mvp none"><div><small>🏆 MVP DE LA SEMANA</small><b>Desierto</b><span>Nadie fue 🛋️</span></div></div>`}
    <div class="sm-grid">
      ${s.counted ? `<div class="sm-box bad"><small>❌ Faltas</small>${s.faltas.length ? names(s.faltas) : '<span class="sm-p">Ninguna 🎉</span>'}</div>` : ""}
      <div class="sm-box"><small>🐔 Rajadas</small>${s.rajadas.length ? s.rajadas.map((r) => `<span class="sm-p">${avatar(r.name, 22)}${esc(r.name)} <i class="muted">(${esc(r.days.join(", "))})</i></span>`).join("") : '<span class="sm-p muted">Nadie se rajó</span>'}</div>
    </div>
    ${s.counted && s.cumplen.length ? `<p class="muted xs sm-ok">✅ Cumplieron el mínimo: ${esc(joinNames(s.cumplen))}</p>` : ""}
    <div class="ps-foot"><button class="psc-more quiet" data-summary-x="${esc(s.mon)}">${icon("x")}Ocultar</button><button class="psc-more" data-summary-toggle aria-expanded="true">Ver menos<span>▴</span></button></div>
  </div>`;
}

// Consejo del día: sale en la campana
function nudgeText(me, today) {
  const left = me.weekGoal - me.week;
  const daysLeft = 7 - ((parseDay(today).getUTCDay() + 6) % 7) - (me.didToday ? 1 : 0);
  const last = [...me.days].filter((d) => d <= today).sort().pop();
  const gap = last ? daysBetween(last, today) : null;
  let msg = "";
  if (today < CONFIG.SEASON_START || today > CONFIG.SEASON_END) msg = "";
  else if (awayOn(me.name, today)) msg = "";
  else if (!me.didToday && hourMadrid() >= 21) msg = "Son más de las 21:00 y hoy no has subido tu entreno. Si has ido, sube la foto 📸 Tienes hasta las 2:00.";
  else if (left <= 0) msg = "";
  else if (left > daysLeft) msg = `Esta semana ya no llegas: vas a sumar ${plural(left - daysLeft, "falta", "faltas")} como mínimo 😬`;
  else if (left === daysLeft) msg = `Te toca ir todos los días que quedan de la semana para no sumar faltas.`;
  else if (gap === null) msg = "Aún no has entrenado nunca. El sofá ya te llama por tu nombre 🛋️";
  else if (gap >= 3) msg = `Llevas ${gap} días sin ir. Tus brócolis te observan`;
  return msg;
}

function loserCard(stats, byName, loserWho, today) {
  if (!loserWho.length) {
    return `<div class="card loser empty"><div class="loser-ic">💀</div><div class="loser-main"><span class="tag red">Fucking Loser</span>
      <div class="loser-name">Nadie… de momento</div></div></div>`;
  }
  const lf = byName[loserWho[0]].sea.faltas;
  const next = stats.filter((s) => !loserWho.includes(s.name)).sort((a, b) => b.sea.faltas - a.sea.faltas)[0];
  const tie = loserWho.length > 1;
  const gap = next ? lf - next.sea.faltas : 0;
  const txt = today > CONFIG.SEASON_END ? "Temporada cerrada" : tie ? "Empatados" : gap > 0 ? `${plural(gap, "falta", "faltas")} más que ${esc(next.name)}` : "";
  return `<button class="card loser" data-profile="${esc(loserWho[0])}"><div class="loser-ic">💀</div><div class="loser-main"><span class="tag red">Fucking Loser</span>
      <div class="loser-name">${esc(joinNames(loserWho.length > 3 ? [...loserWho.slice(0, 2), `${loserWho.length - 2} más`] : loserWho))}</div>${txt ? `<div class="muted small">${txt}</div>` : ""}</div>
      <div class="loser-f"><b>${lf}</b>${lf === 1 ? "falta" : "faltas"}${tie ? " cada uno" : ""}</div></button>`;
}

/* ---------------- Pretemporada: cuenta atrás y plantilla ---------------- */
// Fecha a la que cuenta la tarjeta. En la demo (que ya está en temporada)
// se puede previsualizar con CONFIG.PRESEASON_PREVIEW.
// Solo demo: "" pretemporada, "start" primer día, "on" temporada en marcha
export const demoSeason = () => (DEMO && localStorage.getItem("brocoli-demo-season")) || "";
function preseasonTarget(today) {
  if (today < CONFIG.SEASON_START) return CONFIG.SEASON_START;
  const pv = DEMO && !demoSeason() && CONFIG.PRESEASON_PREVIEW;
  return pv && today < pv ? pv : null;
}
const cdBox = (n, l, k, pad = true) => `<div class="cd-b"><b data-cd-${k}>${pad ? String(n).padStart(2, "0") : n}</b><small>${l}</small></div>`;
// Abierta o cerrada (se recuerda en este móvil; por defecto, compacta)
const PS_KEY = "brocoli-preseason-open";
const psOpen = () => { try { return localStorage.getItem(PS_KEY) === "1"; } catch { return false; } };
export function togglePreseason() {
  try { localStorage.setItem(PS_KEY, psOpen() ? "0" : "1"); } catch {}
  const el = document.getElementById("preseasonCard");
  if (!el) return renderHome();
  el.outerHTML = preseasonCard(todayStr());
  document.getElementById("preseasonCard")?.classList.add("ps-anim");
}

function preseasonCard(today) {
  const S = demoSeason() === "start" ? CONFIG.PRESEASON_PREVIEW || CONFIG.SEASON_START : CONFIG.SEASON_START;
  if (today === S || demoSeason() === "start") {
    return `<div class="card ps-go"><span class="ps-go-e">🚀</span><div><b>¡Hoy arranca la temporada ${S.slice(0, 4)}!</b>
      <span class="muted small">Desde hoy cada entreno cuenta y las faltas también. Que no seas tú el que paga la cena 💀</span></div></div>`;
  }
  const target = preseasonTarget(today);
  if (!target) return "";
  const ms = madridMidnightMs(target);
  const c = countdownParts(ms);
  const left = daysBetween(today, target);
  const title = left <= 1 ? "¡Mañana empieza todo!" : `La temporada ${target.slice(0, 4)} arranca en`;
  const { byName } = state.stats;
  const squad = state.players.map(({ name: n }) => {
    const p = state.players.find((x) => x.name === n);
    const st = byName[n];
    return { n, inApp: !!p?.has_pin, warm: st ? st.allTime : 0 };
  });
  const inside = squad.filter((x) => x.inApp).length;
  const maxWarm = Math.max(0, ...squad.map((x) => x.warm));
  const cells = squad.map((x) => {
    const tag = !x.inApp ? `<em class="sq-off">😴 fuera</em>`
      : x.warm ? `<em class="sq-warm ${x.warm === maxWarm ? "top" : ""}">🔥 ${x.warm}</em>` : `<em class="sq-in">✅ dentro</em>`;
    return `<button class="sq ${x.inApp ? "" : "off"}" data-profile="${esc(x.n)}">${avatar(x.n, 46)}<span class="sq-n">${esc(x.n === state.me ? "Tú" : x.n)}</span>${tag}</button>`;
  }).join("");
  if (!psOpen()) {
    return `<div class="card preseason compact" data-cd="${ms}" id="preseasonCard">
      <div class="psc-l"><span class="ps-pill">Pretemporada</span>
        <div class="psc-cd"><b data-cd-d>${c.d}</b><small>d</small><b data-cd-h>${String(c.h).padStart(2, "0")}</b><small>h</small><b data-cd-m>${String(c.m).padStart(2, "0")}</b><small>m</small><b data-cd-s>${String(c.s).padStart(2, "0")}</b><small>s</small></div>
        <span class="muted xs">${left <= 1 ? "¡Mañana empieza todo!" : `temporada ${target.slice(0, 4)} · ${inside}/${squad.length} dentro`}</span></div>
      <button class="psc-more" data-ps-toggle aria-expanded="false">Ver más<span>▾</span></button>
    </div>`;
  }
  return `<div class="card preseason" data-cd="${ms}" id="preseasonCard">
    <div class="ps-top"><span class="ps-pill">Pretemporada</span><span class="muted xs">${esc(niceDay(target))}</span></div>
    <h2 class="ps-title">${title}</h2>
    <div class="cd">${cdBox(c.d, c.d === 1 ? "día" : "días", "d", false)}<i>:</i>${cdBox(c.h, "horas", "h")}<i>:</i>${cdBox(c.m, "min", "m")}<i>:</i>${cdBox(c.s, "seg", "s")}</div>
    <p class="muted small ps-sub">Desde ese lunes, cada semana con menos de ${GOAL} entrenos suma faltas. Lo de ahora es calentamiento: suma entrenos pero no faltas.</p>
    <div class="ps-h2"><b>La plantilla</b><span class="muted xs">${inside}/${squad.length} ya están dentro</span></div>
    <div class="squad">${cells}</div>
    <div class="ps-rules"><span>💪 ${GOAL} por semana</span><span>⚖️ Excusas a juicio</span><span>💀 El Loser paga media cena</span></div>
    <div class="ps-foot"><button class="psc-more solid" data-go="rules">${icon("book")}Ver normas</button><button class="psc-more" data-ps-toggle aria-expanded="true">Ver menos<span>▴</span></button></div>
  </div>`;
}

// Un único reloj para la cuenta atrás (solo trabaja si la tarjeta está en pantalla)
let cdTimer = null;
function tickCountdown() {
  const el = document.querySelector("[data-cd]");
  if (!el) return;
  const c = countdownParts(Number(el.dataset.cd));
  if (c.total <= 0) { clearInterval(cdTimer); cdTimer = null; return renderHome(); }
  for (const k of ["d", "h", "m", "s"]) {
    const b = el.querySelector(`[data-cd-${k}]`);
    const v = k === "d" ? String(c.d) : String(c[k]).padStart(2, "0");
    if (b && b.textContent !== v) b.textContent = v;
  }
}
function startCountdown() {
  if (!document.querySelector("[data-cd]")) return;
  if (!cdTimer) cdTimer = setInterval(tickCountdown, 1000);
}

// Días desde el último fichaje (null = nunca ha fichado)
export function idleDays(name, today = todayStr()) {
  let last = null;
  for (const c of state.checkins) if (c.player === name && (!last || c.day > last)) last = c.day;
  return last ? daysBetween(last, today) : null;
}
export const NUDGE_MIN_DAYS = 3;
export const canNudge = (name) => { const d = idleDays(name); return d === null || d >= NUDGE_MIN_DAYS; };
export const nudgedToday = (from, to) => (state.nudges || []).some((n) => n.from_player === from && n.to_player === to && n.day === todayStr());

// Aviso en Inicio cuando alguien te ha dado un toque hoy
// «X dice que fuisteis juntos»: durante 2 días, hasta que respondas
const TAG_SEEN = "brocoli-tags-seen";
const tagsSeen = () => { try { return JSON.parse(localStorage.getItem(TAG_SEEN)) || []; } catch { return []; } };
function taggedCard() {
  const seen = tagsSeen(), since = new Date(Date.now() - 2 * 86400000).toISOString();
  const me = state.stats.byName[state.me];
  return state.checkins.filter((c) => c.mates?.includes(state.me) && c.created_at > since && !seen.includes(c.id)).map((c) => {
    const txt = me.days.has(c.day) ? "Los dos habéis subido el entreno: cuenta como día juntos."
      : c.day >= firstOpenDay() ? "Tú aún no has subido el tuyo. Sin tu foto no te cuenta."
        : "No subiste tu entreno ese día, así que no te cuenta.";
    return `<div class="card nudge-in tagged"><div class="ni-ic">🤝</div><div class="ni-tx">
      <b>${esc(c.player)} dice que fuisteis juntos el ${esc(niceDay(c.day))}</b><span class="muted small">${txt}</span>
      <div class="row-btns"><button class="btn primary sm" data-tag-ok="${esc(c.id)}">Es verdad</button><button class="btn ghost sm" data-tag-no="${esc(c.id)}">No, quitarme</button></div></div></div>`;
  }).join("");
}
export async function onTag(b) {
  const id = b.dataset.tagOk || b.dataset.tagNo;
  b.disabled = true;
  try {
    if (b.dataset.tagNo) { await state.backend.untagMe(state.me, state.token, id); await app.refresh(); toast("Ya no sales en ese entreno"); }
    else { try { localStorage.setItem(TAG_SEEN, JSON.stringify([...tagsSeen(), id].slice(-30))); } catch {} renderHome(); }
  } catch (err) { b.disabled = false; app.fail(err); }
}

function nudgesReceived(today) {
  const from = [...new Set((state.nudges || []).filter((n) => n.to_player === state.me && n.day === today).map((n) => n.from_player))];
  if (!from.length) return "";
  const me = state.stats.byName[state.me];
  const going = state.plans.some((p) => p.player === state.me && p.day === today && !p.cancelled_at);
  const idle = idleDays(state.me, today);
  const txt = me?.didToday ? "Ya has entrenado hoy: toque devuelto con creces 😎"
    : idle === null ? "Todavía no has entrenado ni una vez. El sofá te echa de menos… y ellos no."
    : `Llevas ${idle} ${idle === 1 ? "día" : "días"} sin pisar el gym. Ellos lo han notado.`;
  const btn = me?.didToday || going ? "" : `<button class="btn primary sm" data-plan-open="${today}">${icon("hand")} Me apunto hoy</button>`;
  return `<div class="card nudge-in"><div class="ni-ic">🛋️</div><div class="ni-tx">
    <b>${esc(joinNames(from))} ${from.length === 1 ? "te ha" : "te han"} dado un toque</b>
    <span class="muted small">${esc(txt)}</span>${btn}</div></div>`;
}

const byTime = (a, b) => (a.at_time || "99") .localeCompare(b.at_time || "99");

function plansCard(today) {
  const tomorrow = addDays(today, 1);
  const { byName } = state.stats;
  const tile = (day) => {
    const isToday = day === today;
    const label = isToday ? "Hoy" : "Mañana";
    const list = state.plans.filter((p) => p.day === day);
    const going = list.filter((p) => !p.cancelled_at);
    const mine = going.find((p) => p.player === state.me);
    const meDone = byName[state.me]?.days.has(day);
    const rows = list.slice().sort((a, b) => !!a.cancelled_at - !!b.cancelled_at || byTime(a, b) || a.created_at.localeCompare(b.created_at)).map((p) => {
      const done = byName[p.player]?.days.has(day);
      const cls = done ? "done" : p.cancelled_at ? "cancel" : "";
      const time = p.at_time && !p.cancelled_at ? `<time>${esc(p.at_time)}</time>` : "";
      return `<div class="pt-p ${cls}" data-profile="${esc(p.player)}">${avatar(p.player, 22)}<span class="pn">${esc(p.player === state.me ? "Tú" : p.player)}</span>${time}<em>${done ? "✅" : p.cancelled_at ? "👻" : ""}</em></div>`;
    }).join("");
    // la hora con más gente (para "Me uno")
    const counts = {};
    for (const p of going) if (p.at_time && p.player !== state.me) counts[p.at_time] = (counts[p.at_time] || 0) + 1;
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const count = `<div class="pt-n">Nadie apuntado.<br>¿Abres tú?</div>`;
    let btn;
    if (meDone) btn = `<button class="go-btn fichado" disabled>${icon("check")} Hecho</button>`;
    else if (mine) btn = `<button class="go-btn on" data-plan-open="${day}" aria-pressed="true"><span class="gb-on">${icon("check")} Voy${mine.at_time ? ` · ${esc(mine.at_time)}` : ""}</span><small>Cambiar o bajarte</small></button>`;
    else if (top) btn = `<button class="go-btn join" data-plan-set="${day}" data-time="${top[0]}"><span class="gb-e">${icon("handshake")}</span><span class="gb-t">Me uno<small>a las ${top[0]}</small></span></button>
      <button class="link-btn pt-other" data-plan-open="${day}">Otra hora</button>`;
    else btn = `<button class="go-btn" data-plan-open="${day}" aria-pressed="false"><span class="gb-e">${icon("hand")}</span>Me apunto</button>`;
    return `<div class="pt ${mine || meDone ? "in" : ""}" data-pt="${day}">
      <div class="pt-h"><span class="pt-day">${label}</span><span class="pt-date">${esc(shortDay(day))}</span></div>
      ${rows ? "" : `<div class="pt-count">${count}</div>`}
      <div class="pt-list">${rows || ""}</div>
      ${btn}</div>`;
  };
  return `<div class="card plans"><div class="card-h"><h2>¿Quién va?</h2><span class="muted xs">👻 = se rajó el mismo día</span></div>
    <div class="plan-grid">${tile(today)}${tile(tomorrow)}</div>
</div>`;
}

// Hoja para elegir hora, unirse a alguien o bajarse
export function openPlanSheet(day) {
  const today = todayStr();
  const isToday = day === today;
  const going = state.plans.filter((p) => p.day === day && !p.cancelled_at);
  const mine = going.find((p) => p.player === state.me);
  const groups = {};
  for (const p of going) if (p.at_time && p.player !== state.me) (groups[p.at_time] ||= []).push(p.player);
  const joins = Object.entries(groups).sort((a, b) => a[0].localeCompare(b[0]))
    .map(([t, ps]) => `<button class="join-chip ${mine?.at_time === t ? "sel" : ""}" data-plan-set="${day}" data-time="${t}">
      <span class="jc-av">${ps.slice(0, 3).map((n) => avatar(n, 26)).join("")}</span><span class="jc-tx"><b>${t}</b><small>con ${esc(joinNames(ps))}</small></span><span class="jc-go">Me uno</span></button>`).join("");
  const nowH = hourMadrid();
  const hours = [];
  for (let h = 6; h <= 22; h++) if (!isToday || h > nowH) hours.push(`${String(h).padStart(2, "0")}:00`);
  const chips = hours.map((t) => `<button class="hour-chip ${mine?.at_time === t ? "sel" : ""}" data-plan-set="${day}" data-time="${t}">${t}</button>`).join("");
  openSheet(`<h2 class="sheet-title">${isToday ? "Hoy" : "Mañana"} · ${esc(shortDay(day))}</h2>
    <p class="muted small">${mine ? "Cambia tu hora o bájate del plan." : "¿A qué hora vas? Así los demás se pueden unir."}</p>
    ${joins ? `<h3 class="ps-h">🤝 Únete a alguien</h3><div class="join-list">${joins}</div>` : ""}
    <h3 class="ps-h">🕐 Elige hora</h3>
    ${chips ? `<div class="hour-grid">${chips}</div>` : `<p class="muted small">Ya es tarde para elegir hora, pero puedes apuntarte sin hora.</p>`}
    <div class="ps-other"><input type="time" id="planTime" step="900" value="${esc(mine?.at_time || "")}" aria-label="Otra hora"><button class="btn ghost sm" data-plan-custom="${day}">Esta hora</button></div>
    <button class="btn ${mine ? "ghost" : "primary"} wide" data-plan-set="${day}" data-time="">${mine && !mine.at_time ? icon("check") + " " : ""}Voy, sin hora fija</button>
    ${mine ? `<button class="btn danger wide" style="margin-top:8px" data-plan-leave="${day}">${icon("ghost")} Me bajo del plan</button>
      <p class="muted xs center" style="margin-top:6px">${isToday ? "Si te bajas hoy después de 10 minutos, cuenta como rajada." : "Bajarse de mañana no cuenta como rajada."}</p>` : ""}
    <button class="btn ghost wide" style="margin-top:8px" data-close-sheet>Cancelar</button>`, "tall");
}

function challengeCard() {
  const mon = mondayOf(todayStr());
  const list = state.challenges.filter((c) => c.week_start === mon || c.week_start === addDays(mon, 7)).sort((a, b) => a.week_start.localeCompare(b.week_start));
  if (!list.length) {
    return `<button class="card next-ch empty" data-go="challenges"><span class="nc-ic">🏆</span><div><b>Retos semanales</b><div class="muted small">No hay ninguno esta semana. ¡Lanza uno al grupo!</div></div>${icon("chevron")}</button>`;
  }
  const c = list[0];
  const p = challengeProgress(c);
  const pct = p.goal ? (100 * p.value) / p.goal : 0;
  return `<button class="card next-ch" data-go="challenges"><span class="nc-ic">🏆</span><div class="nc-main">
      <div class="nc-k">${p.upcoming ? "Próximo reto" : "Reto de la semana"}${list.length > 1 ? ` · +${list.length - 1}` : ""}</div>
      <b>${esc(c.title)}</b>${progress(pct, p.success && c.kind !== "duel" ? "full" : "")}
      <div class="muted xs">${esc(p.line)}</div></div>${icon("chevron")}</button>`;
}

function activityCard() {
  const ev = activityEvents(new Date(Date.now() - 7 * 86400000).toISOString()).slice(0, 3);
  return `<div class="card activity-card"><div class="card-h"><h2>Actividad reciente</h2><button class="link" data-go="chat">Ver todo ${icon("chevron")}</button></div>
    ${ev.length ? ev.map((e) => `<div class="act-row" ${e.kind === "checkin" ? `data-photo-id="${esc(e.id)}"` : `data-profile="${esc(e.who)}"`}>
        ${avatar(e.who, 38)}<div class="act-txt"><b>${esc(e.who)}</b> ${esc(e.text)} ${e.emoji}<div class="muted xs">${esc(ago(e.ts))}</div></div>
        ${e.photo ? `<img class="act-thumb" src="${esc(e.photo)}" alt="" loading="lazy">` : ""}</div>`).join("")
      : '<p class="muted small">Esta semana todavía no se ha movido nadie. Sospechoso… 🤨</p>'}</div>`;
}

// Racha del grupo: semanas seguidas en que cumplen todos
function groupStreakRow() {
  const { today, stats } = state.stats;
  if (today > CONFIG.SEASON_END) return "";
  const g = groupStreak(), n = g.streak;
  let txt;
  if (preseasonTarget(today)) txt = `Semanas seguidas en que cumplís todos. Empieza a contar el ${shortDay(preseasonTarget(today))}.`;
  else {
    const daysLeft = 7 - ((parseDay(today).getUTCDay() + 6) % 7);
    const left = stats.map((s) => ({ name: s.name, need: s.weekGoal - s.week, can: daysLeft - (s.didToday ? 1 : 0) })).filter((x) => x.need > 0);
    const lost = left.filter((x) => x.need > x.can).map((x) => x.name), names = (l) => joinNames(l.map((x) => (x === state.me ? "tú" : x)));
    if (!left.length) txt = "Esta semana también. Cumplís todos.";
    else if (lost.length) txt = `Esta semana ya no puede ser: a ${names(lost)} no le${lost.length > 1 ? "s" : ""} da tiempo.`.replace("a tú no le da", "a ti no te da");
    else if (n) txt = `Esta semana faltan por cumplir ${names(left.map((x) => x.name))}.`.replace("faltan por cumplir tú.", "solo faltas tú.");
    else txt = g.broken ? `La ${g.broken.bad.length > 1 ? "rompieron" : "rompió"} ${joinNames(g.broken.bad)} la semana ${weekRange(g.broken.w)}.` : "Semanas seguidas en que cumplís todos. Esta puede ser la primera.";
  }
  return `<div class="gs ${n ? "on" : ""}"><b>${n}</b><div><strong>Racha del grupo${g.best > n ? `<small> · récord ${g.best}</small>` : ""}${g.perfect ? `<small> · ${plural(g.perfect, "semana perfecta", "semanas perfectas")}</small>` : ""}</strong><span>${esc(txt)}</span></div></div>`;
}

function groupWeekCard() {
  const rows = state.stats.stats.slice().sort((a, b) => b.week - a.week || a.name.localeCompare(b.name));
  return `<div class="card"><div class="card-h"><h2>La semana del grupo</h2></div>${groupStreakRow()}<div class="group-week">${rows.map((s) => {
    const goal = s.weekGoal;
    const pct = goal ? Math.min(100, (s.week / goal) * 100) : 100;
    return `<div class="gw ${s.name === state.me ? "me" : ""}">${avatar(s.name, 26)}<span class="gw-name">${esc(s.name)}</span>
      ${progress(pct, s.week >= goal ? "full" : "")}<span class="gw-n">${s.week}/${goal}${s.week >= goal ? " ✅" : ""}</span></div>`;
  }).join("")}</div></div>`;
}

/* ---------------- Fichar ---------------- */
export function openCheckin() {
  const me = state.stats.byName[state.me];
  if (allUploaded(me)) return;
  const today = todayStr(), late = lateNight(), pickYesterday = late && !me.didYesterday;
  state.photoBlob = null;
  state.photoDay = null;
  openSheet(`<form id="checkinForm" class="checkin">
    <h2 class="sheet-title">Demuéstralo 📸</h2>
    <p class="muted small">Foto en el gym, foto con algún compañero o captura de la entrada de Basic Fit, del mismo día del entreno. Se puede subir hasta las 2:00 de la madrugada. Decir que has ido no es demostrar que has ido.</p>
    ${late ? `<div class="seg day-pick">
      <label><input type="radio" name="day" value="${addDays(today, -1)}" ${pickYesterday ? "checked" : "disabled"}><span>Ayer, ${esc(niceDay(addDays(today, -1)))}</span></label>
      <label><input type="radio" name="day" value="${today}" ${me.didToday ? "disabled" : pickYesterday ? "" : "checked"}><span>Hoy, ${esc(niceDay(today))}</span></label>
    </div>` : `<input type="hidden" id="checkinDay" value="${today}">`}
    <div class="photo-drop" id="photoDrop" hidden><img id="photoPreview" alt="" hidden><span id="photoLabel"></span></div>
    ${photoButtons()}
    <p class="photo-warn" id="photoWarn" hidden></p>
    ${state.players.length > 1 ? `<div class="mates"><span class="muted small">¿Con quién has ido? (opcional)</span><div class="chips wrap">${state.players.filter((p) => p.name !== state.me).map((p) => `<label class="chip"><input type="checkbox" name="mates" value="${esc(p.name)}">${avatar(p.name, 22)}${esc(p.name)}</label>`).join("")}</div>
      <span class="muted xs">Le llegará un aviso. Etiquetar no cuenta como entreno: cada uno sube el suyo.</span></div>` : ""}
    <div class="row">
      <button type="button" class="btn ghost" data-close-sheet>Cancelar</button>
      <button type="submit" class="btn primary" id="submitCheckin" disabled>Subir</button>
    </div>
    <p class="error" id="checkinError"></p></form>`, "tall");
}

export async function onPhotoChosen(file) {
  if (!$("#checkinForm")) return;
  $("#photoDrop").hidden = false;
  $("#photoPreview").hidden = true;
  $("#photoLabel").hidden = false;
  $("#checkinError").textContent = "";
  $("#submitCheckin").disabled = true;
  state.photoBlob = null;
  $("#photoLabel").textContent = "Procesando foto…";
  try {
    state.photoDay = await photoDay(file); // antes de comprimir: luego se pierde la fecha
    updatePhotoWarn();
    state.photoBlob = await compressImage(file, DEMO ? 800 : 1400);
    $("#photoPreview").src = URL.createObjectURL(state.photoBlob);
    $("#photoPreview").hidden = false;
    $("#photoLabel").hidden = true;
    $("#submitCheckin").disabled = false;
  } catch (err) {
    $("#checkinError").textContent = errText(err);
    $("#photoDrop").hidden = true;
  }
}

// Aviso si la foto no es del día que se ficha (no bloquea: solo avisa)
// El día se fija al abrir la hoja: si dan las 0:00 mientras se sube la foto, no cambia
const chosenDay = () => document.querySelector("input[name=day]:checked")?.value || $("#checkinDay")?.value || todayStr();
export function updatePhotoWarn() {
  const el = $("#photoWarn");
  if (!el) return;
  const day = chosenDay();
  const pd = state.photoDay;
  let msg = "";
  if (pd && pd < day) {
    const ago = daysBetween(pd, day);
    msg = `⚠️ Esta foto es del <b>${esc(niceDay(pd))}</b>${ago > 1 ? ` (hace ${ago} días)` : ""} y el entreno es del <b>${esc(niceDay(day))}</b>. Si la subes, el grupo verá la fecha en el chat 👀`;
  }
  el.innerHTML = msg;
  el.hidden = !msg;
}

export async function submitCheckin(e) {
  e.preventDefault();
  if (!state.photoBlob) return;
  const day = chosenDay();
  const btn = $("#submitCheckin");
  btn.disabled = true;
  btn.textContent = "Subiendo…";
  try {
    const before = state.stats.byName[state.me];
    const wasDone = before.week >= before.weekGoal;
    const posBefore = before.pos;
    const medalsBefore = new Set(medalsFor(state.me).filter((m) => m.done).map((m) => m.id));
    await state.backend.addCheckin(state.me, state.token, day, state.photoBlob, state.photoDay,
      [...document.querySelectorAll("#checkinForm input[name=mates]:checked")].map((x) => x.value));
    state.photoBlob = null;
    closeSheet();
    await app.refresh();
    const after = state.stats.byName[state.me];
    const nowDone = after.week >= after.weekGoal;
    celebrate(nowDone && !wasDone);
    const newMedal = medalsFor(state.me).find((m) => m.done && !m.live && !medalsBefore.has(m.id));
    if (after.pos < posBefore) toast(`¡Subes al ${after.pos}.º puesto! 📈`, "good");
    else toast(nowDone && !wasDone ? "¡Semana cumplida! 🔥" : "¡Entreno subido! Un día más lejos de pagar la cena 💪", "good");
    if (newMedal) setTimeout(() => medalPopup(newMedal), 900);
    document.querySelector(".cta")?.classList.add("pop");
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#checkinError").textContent = errText(err);
    btn.disabled = false;
    btn.textContent = "Subir";
  }
}

/* ---------------- Justificar ---------------- */
const EXCUSE_KINDS = {
  dia: { t: "Un día", max: 14, ph: "Ej: viaje de trabajo, enfermo…", help: "Para hoy (hasta las 2:00 de la madrugada) o hasta dentro de 14 días." },
  vacaciones: { t: "Vacaciones", max: 60, ph: "Ej: me voy a la playa con la familia", help: "Hasta 14 días seguidos. Pídelas antes de irte: valen desde hoy hasta dentro de 60 días." },
  lesion: { t: "Lesión", max: 14, ph: "Ej: esguince de tobillo", help: "Sin máximo de días. Pon la fecha en la que calculas volver." },
};
const excuseKind = () => $("#excuseForm").elements.exKind.value;
export function openExcuse() {
  const first = firstOpenDay();
  openSheet(`<form id="excuseForm"><h2 class="sheet-title">Justificar</h2>
    <div class="seg ex-kind">${Object.entries(EXCUSE_KINDS).map(([k, x], i) => `<label><input type="radio" name="exKind" value="${k}" ${i ? "" : "checked"}><span>${x.t}</span></label>`).join("")}</div>
    <p class="muted small"><span id="excuseHelp"></span> El grupo lo vota una sola vez en el chat, durante ${CONFIG.JUDGE_HOURS ?? 48} h. Si lo rechazan, tienes un último recurso, hasta 4 días después de pedirlo.</p>
    <div class="ex-days"><label class="field"><span id="excuseFrom"></span> <input type="date" id="excuseDay" min="${first}" value="${first}"></label>
      <label class="field" id="excuseEndBox">Último día <input type="date" id="excuseEnd"></label></div>
    <p class="muted small" id="excuseCount"></p>
    <label class="field">Motivo <input id="excuseReason" maxlength="200"></label>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button type="submit" class="btn primary">Justificar</button></div>
    <p class="error" id="excuseError"></p></form>`);
  $("#excuseForm").onchange = paintExcuse;
  paintExcuse();
}
function paintExcuse() {
  const k = excuseKind(), x = EXCUSE_KINDS[k], many = k !== "dia", a = $("#excuseDay"), b = $("#excuseEnd");
  a.max = addDays(todayStr(), x.max);
  $("#excuseHelp").textContent = x.help;
  $("#excuseFrom").textContent = many ? "Primer día" : "Día";
  $("#excuseReason").placeholder = x.ph;
  $("#excuseEndBox").hidden = $("#excuseCount").hidden = !many;
  $("#excuseError").textContent = "";
  if (!many || !a.value) return;
  b.min = a.value;
  b.max = addDays(a.value, k === "vacaciones" ? 13 : 365);
  if (!b.value) b.value = addDays(a.value, 6);
  if (b.value < b.min) b.value = b.min;
  if (b.value > b.max) b.value = b.max;
  $("#excuseCount").textContent = `${plural(daysBetween(a.value, b.value) + 1, "día", "días")}. Cada uno baja en 1 el mínimo de su semana.`;
}

export async function submitExcuse(e) {
  e.preventDefault();
  const btn = $("#excuseForm .btn.primary");
  btn.disabled = true;
  try {
    await state.backend.addExcuse(state.me, state.token, $("#excuseDay").value, $("#excuseReason").value, excuseKind(), $("#excuseEnd").value);
    closeSheet();
    await app.refresh();
    toast("Justificación enviada a juicio ⚖️ Que no te la tumben 🤞");
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#excuseError").textContent = errText(err);
    btn.disabled = false;
  }
}

export async function onPlanClick(b) {
  const day = b.dataset.planSet || b.dataset.planLeave || b.dataset.planCustom;
  const going = !b.dataset.planLeave;
  let time = b.dataset.time || null;
  if (b.dataset.planCustom) {
    time = $("#planTime")?.value || "";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return toast("Elige una hora primero");
  }
  const wasIn = state.plans.some((p) => p.player === state.me && p.day === day && !p.cancelled_at);
  b.disabled = true;
  vibrate(going ? [12, 40, 18] : 10);
  try {
    await state.backend.setPlan(state.me, state.token, day, going, time);
    closeSheet();
    await app.refresh();
    const nb = document.querySelector(`[data-pt="${day}"] .go-btn`);
    nb?.classList.add("pop");
    if (going && !wasIn) {
      const t = document.querySelector(`[data-pt="${day}"]`);
      if (t && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const fx = document.createElement("div");
        fx.className = "burst";
        fx.innerHTML = ["💪", "🥦", "🔥", "💪", "🥦"].map((e, i) => `<i style="--dx:${(i - 2) * 22}px;--rot:${(i - 2) * 14}deg;animation-delay:${i * 40}ms">${e}</i>`).join("");
        t.appendChild(fx);
        setTimeout(() => fx.remove(), 1200);
      }
      toast(time ? `Apuntado a las ${time}. Ahora no te rajes` : "Apuntado. Ahora no te rajes");
    } else if (going) toast(time ? `Hora cambiada: ${time}` : "Ahora vas sin hora fija");
    else toast("Te has bajado del plan 👻");
  } catch (err) {
    app.fail(err);
    b.disabled = false;
  }
}

// Toque 🛋️ desde el perfil de otro
export async function onNudge(b) {
  const to = b.dataset.nudge;
  b.disabled = true;
  vibrate([20, 60, 20]);
  try {
    await state.backend.sendNudge(state.me, state.token, to);
    await app.refresh();
    toast(`Toque enviado a ${to} 🛋️ Sale en el chat`, "good");
  } catch (err) {
    app.fail(err);
    b.disabled = false;
  }
}

// Resumen "desde tu última visita" (se muestra arriba en Inicio)
export function buildNews() {
  const last = state.lastVisit;
  state.news = "";
  if (!last) return;
  const gym = [...new Set(state.checkins.filter((c) => c.created_at > last && c.player !== state.me).map((c) => c.player))];
  const msgs = state.messages.filter((m) => m.created_at > last && isNews(m, state.me)).length;
  const parts = [];
  if (gym.length) parts.push(`💪 ${esc(joinNames(gym))} ${gym.length === 1 ? "ha" : "han"} entrenado`);
  if (msgs) parts.push(`💬 ${plural(msgs, "mensaje nuevo", "mensajes nuevos")}`);
  if (parts.length) state.news = `<b>Desde tu última visita</b><br>${parts.join(" · ")}`;
}
