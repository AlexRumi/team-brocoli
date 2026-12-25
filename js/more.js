/* ------------------------------------------------------------------ */
/*  MÁS: Logros, Estadísticas, Retos, Calendario, Wrapped, Normas y     */
/*  Configuración                                                       */
/* ------------------------------------------------------------------ */
import { demoSeason } from "./home.js";
import { CONFIG } from "../config.js";
import { state, app, GOAL, DEMO, effectOn } from "./state.js";
import { $, esc, plural, joinNames, todayStr, addDays, mondayOf, niceDay, shortDay, monthName, monthShort, addMonths, parseDay, dowIndex, toast, vibrate, errText } from "./util.js";
import { askFace } from "./face.js";
import { icon } from "./icons.js";
import { avatar, avatarLook, avatarPreview, AV_COLORS, EMOJI_SETS, medalSvg, barChart, hBars, progress, openSheet, closeSheet } from "./ui.js";
import { vhead } from "./ranking.js";
import { medalsFor, yearSummary, monthlyCounts, challengeProgress, CHALLENGE_KINDS, wrappedData, heatLevel, SEASONS } from "./stats.js";
import { RULES_HTML } from "./rules-text.js";
import { CRAZY } from "./crazy.js";
import { bugsCard, loadBugs, openBugs } from "./bugs.js";
import { isIOS, PUSH_KINDS, pushStatus, pushSettings } from "./push.js";

const playerChips = (cur, attr, extra = []) => `<div class="chips scroll-x">${[...extra, ...state.players.map((p) => ({ key: p.name, label: p.name, av: true }))]
  .map((o) => `<button class="chip ${cur === o.key ? "active" : ""}" ${attr}="${esc(o.key)}">${o.av ? avatar(o.key, 22) : ""}${esc(o.label)}</button>`).join("")}</div>`;

/* ---------------- Menú Más ---------------- */
const WRAPPED_FROM = `${CONFIG.SEASON_END.slice(0, 4)}-12-01`;
// Hasta que empiece la temporada, cuándo abre
const soon = (d) => (todayStr() < CONFIG.SEASON_START ? `Abre el ${Number(CONFIG.SEASON_START.slice(8))} de ${monthName(CONFIG.SEASON_START.slice(0, 7))}` : d);
// Por secciones: de lo que decide la cena a lo que es solo por gusto
const GROUPS = () => [
  ["La competición", "trophy", "gold", "Temporadas, cena, fama y juicios", [
    { view: "seasons", ic: "trophy", t: "Temporadas", d: "Las tres del año y la media" },
    { view: "dinner", ic: "utensils", t: "La cena", d: state.dinner ? `El ${shortDay(state.dinner)}. Quién paga` : "La de Navidad y quién paga" },
    { view: "fame", ic: "crown", t: "Salón de la fama", d: "Y de la vergüenza, mes a mes" },
    { view: "court", ic: "gavel", t: "El Juzgado", d: "Juicios y antecedentes" },
  ]],
  ["Brocoins", "store", "green", "Tienda, duelos y semana loca", [
    { view: "shop", ic: "store", t: "Tienda", d: soon("Maldades y aspectos a cambio de brocoins"), wide: true },
    { view: "duels", ic: "swords", t: "Duelos", d: soon("Reta a otro y que pague quien pierda") },
    { view: "crazy", ic: "dices", t: "Semana loca", d: soon("Una regla rara, por sorteo") },
  ]],
  ["Retos y colección", "medal", "gold", "Logros, cromos y museo", [
    { view: "challenges", ic: "target", t: "Retos", d: "Retos semanales del grupo" },
    { view: "achievements", ic: "medal", t: "Logros", d: "Medallas y títulos" },
    { view: "cards", ic: "idcard", t: "Cromos", d: "Los del mes, los especiales y tu álbum" },
    { view: "museum", ic: "landmark", t: "Museo de las excusas", d: "Las mejores, para siempre" },
  ]],
  ["Crónica y números", "newspaper", "green", "Portada, datos y Wrapped", [
    { view: "press", ic: "newspaper", t: "La portada", d: "El periódico de cada lunes" },
    { view: "stats", ic: "chart", t: "Estadísticas", d: "Meses, medias y comparativas" },
    { view: "heatmap", ic: "calendar", t: "Calendario", d: "Mapa de calor del año" },
    todayStr() >= WRAPPED_FROM ? { wrapped: true, ic: "gift", t: "Wrapped", d: "El resumen del año" }
      : { locked: true, ic: "lock", t: "Wrapped", d: `Se abre el 1 de diciembre de ${WRAPPED_FROM.slice(0, 4)}` },
  ]],
];
const tile = (t, cls) => `<button class="tile ${cls} ${t.wide ? "wide" : ""} ${t.locked ? "locked" : ""}" ${t.locked ? "disabled" : t.wrapped ? "data-wrapped" : `data-go="${t.view}"`}><span class="tile-ic">${icon(t.ic)}</span><b>${t.t}</b><small>${esc(t.d)}</small></button>`;
// Solo una sección abierta a la vez. Se recuerda al volver de una pantalla
let openGroup = "";
document.addEventListener("toggle", (e) => {
  const d = e.target, key = d.dataset?.group;
  if (!key || !d.isConnected) return;
  if (!d.open) { if (openGroup === key) openGroup = ""; return; }
  if (openGroup === key) return;
  openGroup = key;
  document.querySelectorAll("#view-more details[data-group]").forEach((x) => { if (x !== d) x.open = false; });
  // Al cerrarse la de arriba, que la nueva no se quede fuera de la pantalla
  const r = d.getBoundingClientRect(), end = window.innerHeight - 90;
  if (r.top < 0 || r.height > end) d.scrollIntoView({ block: "start", behavior: "smooth" });
  else if (r.bottom > end) window.scrollBy({ top: r.bottom - end, behavior: "smooth" });
}, true);
export function renderMore() {
  $("#view-more").innerHTML = `${vhead("Más", icon("more", "green"), false, `<div class="vh-btns"><button class="icon-btn" data-go="rules" aria-label="Normas">${icon("book")}</button><button class="icon-btn" data-go="settings" aria-label="Configuración${openBugs() ? `, ${openBugs()} por revisar` : ""}">${icon("gear")}${openBugs() ? `<span class="badge">${openBugs()}</span>` : ""}</button></div>`)}
    <div class="tiles mg-me"><button class="tile wide" data-profile="${esc(state.me)}">${avatar(state.me, 52)}<b>Mi perfil</b><small>Tus números, medallas e historial</small>${icon("chevron")}</button></div>
    ${GROUPS().map(([t, ic, cls, sub, list]) => `<details class="card fold mg ${cls}" data-group="${t}" ${openGroup === t ? "open" : ""}><summary><span class="tile-ic">${icon(ic)}</span><span><h2>${t}</h2><small>${sub}</small></span>${icon("chevron")}</summary><div class="tiles">${list.map((x) => tile(x, cls)).join("")}</div></details>`).join("")}`;
}

/* ---------------- Logros ---------------- */
export function renderAchievements() {
  const name = state.medalsFor || state.me;
  const list = medalsFor(name);
  const won = list.filter((m) => m.done);
  const latest = won.filter((m) => m.date).sort((a, b) => b.date.localeCompare(a.date))[0];
  const hero = name === state.me
    ? `<div class="ach-hero">${medalSvg(latest || won[0] || list[0], 84)}<div><b>${won.length ? `¡Enhorabuena, ${esc(name)}!` : "Tu vitrina está vacía"}</b><span>${latest ? `Tu último logro: <b>${esc(latest.name)}</b>` : won.length ? `Ahora mismo: <b>${esc(won[0].name)}</b>` : "El primer entreno ya da medalla 😉"}</span></div></div>`
    : `<div class="ach-hero">${medalSvg(latest || list[0], 84)}<div><b>${esc(name)}</b><span>${plural(won.length, "medalla conseguida", "medallas conseguidas")} de ${list.length}</span></div></div>`;
  const sec = (t, arr) => arr.length ? `<h3 class="sec-h">${t}</h3><div class="medal-grid">${arr.map((m) => `
    <button class="medal-cell ${m.done ? "on" : ""} ${m.shame && m.done ? "shame" : ""}" data-medal="${m.id}">${medalSvg(m, 72)}<b>${esc(m.name)}</b>
      ${m.done ? `<span class="muted xs">${m.date ? esc(shortDay(m.date)) : m.live ? "Ahora mismo" : "Conseguido"}</span>` : m.target > 1 ? `${progress((100 * m.progress) / m.target)}<span class="muted xs">${m.progress}/${m.target}</span>` : `<span class="muted xs">${m.hidden ? "Oculta" : "Bloqueado"}</span>`}
    </button>`).join("")}</div>` : "";
  $("#view-achievements").innerHTML = `${vhead("Logros y medallas", icon("medal", "gold"), true)}
    ${playerChips(name, "data-medals-for")}
    ${hero}
    ${sec("Entrenamientos", list.filter((m) => m.n))}
    ${sec("Constancia", list.filter((m) => !m.n && !m.live && !m.secret))}
    ${sec("Ocultas", list.filter((m) => m.secret))}
    ${sec("Títulos en juego", list.filter((m) => m.live))}
    <p class="muted xs">Las ocultas se destapan para todos cuando alguien gana la primera. Los títulos en juego cambian de dueño según la clasificación. Las medallas no cambian el reglamento ni la cena: son por orgullo.</p>`;
}

export function openMedal(id) {
  const name = state.medalsFor || state.me;
  const m = medalsFor(name).find((x) => x.id === id);
  if (!m) return;
  openSheet(`<div class="medal-detail">${medalSvg(m, 120)}<h2>${esc(m.name)}</h2><p class="muted">${esc(m.desc)}</p>
    <p>${m.done ? (m.date ? `Conseguida el <b>${esc(niceDay(m.date))}</b>` : m.live ? `<b>${esc(name)}</b> la tiene ahora mismo` : "Conseguida") : m.target > 1 ? `Progreso: <b>${m.progress}/${m.target}</b>` : "Aún no conseguida"}</p>
    <button class="btn ghost wide" data-close-sheet>Cerrar</button></div>`);
}

/* ---------------- Estadísticas ---------------- */
const statYears = () => {
  const ys = new Set(state.checkins.map((c) => c.day.slice(0, 4)));
  ys.add(todayStr().slice(0, 4)); ys.add(CONFIG.SEASON_START.slice(0, 4));
  return [...ys].filter((y) => y <= todayStr().slice(0, 4)).sort().reverse();
};
export function renderStats() {
  const years = statYears();
  if (!state.statsYear || !years.includes(state.statsYear)) state.statsYear = years[0];
  const y = state.statsYear;
  const who = state.statsFor || state.me;
  const team = who === "__team";
  const lastYm = todayStr().slice(0, 4) === y ? todayStr().slice(0, 7) : y + "-12";
  let body = "";
  if (!team) {
    const s = yearSummary(who, y);
    const cum = []; let acc = 0;
    for (const m of s.months) { acc += m.n; cum.push({ ...m, acc }); }
    body = `<div class="kpi-grid">
        <div class="kpi"><span>Entrenos ${y}</span><b>${s.total}</b></div>
        <div class="kpi"><span>Media semanal</span><b>${s.avgWeek.toFixed(1)}</b></div>
        <div class="kpi"><span>Cumplimiento</span><b>${s.pct === null ? "–" : s.pct + "%"}</b></div>
        <div class="kpi"><span>Mejor mes</span><b>${s.best && s.best.n ? `${s.best.n} <small>${monthShort(s.best.ym)}</small>` : "–"}</b></div>
        <div class="kpi"><span>Peor mes</span><b>${s.worst ? `${s.worst.n} <small>${monthShort(s.worst.ym)}</small>` : "–"}</b></div>
        <div class="kpi"><span>Mejor racha</span><b>${s.bestStreak} <small>sem.</small></b></div>
      </div>
      <p class="muted xs">Mejor y peor mes: solo meses cerrados. Cumplimiento y racha: semanas cerradas del periodo dentro de ${y}.</p>
      <div class="card"><div class="card-h"><h2>Entrenamientos mensuales</h2></div>
        ${barChart(s.months.map((m) => ({ label: monthShort(m.ym).slice(0, 3), value: m.n, hi: m.ym === lastYm, title: `${monthName(m.ym)}: ${plural(m.n, "entreno", "entrenos")}` })), { goalLine: Math.round(GOAL * 4.3) })}</div>
      <div class="card"><div class="card-h"><h2>Evolución anual</h2><span class="muted xs">acumulado</span></div>${lineChart(cum)}</div>`;
  } else {
    const months = monthlyCounts(null, y + "-01", lastYm);
    body = `<div class="card"><div class="card-h"><h2>Entrenos del equipo por mes</h2></div>
      ${barChart(months.map((m) => ({ label: monthShort(m.ym).slice(0, 3), value: m.n, hi: m.ym === lastYm, title: `${monthName(m.ym)}: ${plural(m.n, "entreno", "entrenos")}` })))}</div>`;
  }
  const metric = state.statsMetric || "total";
  const METRICS = { total: "Entrenos", avgWeek: "Media", pct: "%", faltas: "Faltas", bestStreak: "Racha" };
  const rows = state.players.map((p) => { const s = yearSummary(p.name, y); return { name: p.name, value: s[metric] }; })
    .sort((a, b) => (metric === "faltas" ? (a.value ?? 0) - (b.value ?? 0) : (b.value ?? -1) - (a.value ?? -1)));
  $("#view-stats").innerHTML = `${vhead("Estadísticas", icon("chart", "green"), true, years.length > 1 ? `<label class="select sm"><select id="statsYear">${years.map((x) => `<option ${x === y ? "selected" : ""}>${x}</option>`).join("")}</select></label>` : `<span class="count-pill">${y}</span>`)}
    ${playerChips(who, "data-stats-for", [{ key: "__team", label: "Equipo" }])}
    ${body}
    <div class="card"><div class="card-h"><h2>Comparativa</h2></div>
      <div class="seg sm">${Object.entries(METRICS).map(([k, l]) => `<button class="${metric === k ? "active" : ""}" data-metric="${k}">${l}</button>`).join("")}</div>
      ${hBars(rows, { fmt: (v) => (metric === "avgWeek" ? v.toFixed(1) : metric === "pct" ? v + "%" : v), max: metric === "pct" ? 100 : undefined })}
    </div>`;
}

function lineChart(points) {
  if (!points.length) return '<p class="muted small">Sin datos todavía.</p>';
  const W = 320, H = 130, l = 26, r = 10, t = 12, b = 22;
  const max = Math.max(1, ...points.map((p) => p.acc));
  const x = (i) => l + (points.length === 1 ? (W - l - r) / 2 : (i * (W - l - r)) / (points.length - 1));
  const yv = (v) => H - b - ((H - t - b) * v) / max;
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${yv(p.acc).toFixed(1)}`).join("");
  const last = points.at(-1);
  return `<svg class="chart line" viewBox="0 0 ${W} ${H}" role="img">
    <line x1="${l}" x2="${W - r}" y1="${H - b}" y2="${H - b}" class="axis"/>
    <text x="${l - 6}" y="${yv(max) + 4}" text-anchor="end" class="bl">${max}</text><text x="${l - 6}" y="${H - b + 4}" text-anchor="end" class="bl">0</text>
    <path d="${d}L${x(points.length - 1)},${H - b}L${x(0)},${H - b}z" class="area"/><path d="${d}" class="ln"/>
    ${points.map((p, i) => `<g><title>${monthName(p.ym)}: ${p.acc} acumulados</title><circle cx="${x(i)}" cy="${yv(p.acc)}" r="${i === points.length - 1 ? 4.5 : 3}" class="pt"/><rect x="${x(i) - 12}" y="${t}" width="24" height="${H - t - b}" fill="transparent"/>
      <text x="${x(i)}" y="${H - 6}" text-anchor="middle" class="bl">${monthShort(p.ym).slice(0, 1).toUpperCase()}</text></g>`).join("")}
    <text x="${x(points.length - 1)}" y="${yv(last.acc) - 9}" text-anchor="end" class="bv">${last.acc}</text></svg>`;
}

/* ---------------- Retos ---------------- */
const TEMPLATES = [
  { title: "4 entrenos en una semana", kind: "each", target: 4 },
  { title: "Que todos cumplan 3", kind: "all", target: 3 },
  { title: "Competición de asistencia", kind: "duel", target: 1 },
  { title: "Reto de constancia: 3 días seguidos", kind: "streak", target: 3 },
  { title: "Entre todos, 15 entrenos", kind: "total", target: 15 },
];

function challengeCardHtml(c) {
  const p = challengeProgress(c);
  const k = CHALLENGE_KINDS[c.kind];
  const pct = p.goal ? (100 * p.value) / p.goal : 0;
  const status = p.upcoming ? `<span class="tag">Empieza el ${esc(shortDay(p.from))}</span>`
    : p.finished ? (p.success ? `<span class="tag green">✅ ${c.kind === "duel" ? "Ganador" : "Conseguido"}</span>` : '<span class="tag red">❌ No conseguido</span>')
    : `<span class="tag gold">En juego · hasta el ${esc(shortDay(p.to))}</span>`;
  const canDel = c.created_by === state.me && (p.upcoming || Date.now() - new Date(c.created_at) < 3600000);
  const people = c.kind === "total" ? "" : `<div class="ch-people">${p.per.slice().sort((a, b) => (c.kind === "streak" ? b.run - a.run : b.n - a.n)).map((x) => {
    const v = c.kind === "streak" ? x.run : x.n;
    const ok = c.kind === "duel" ? p.winners.includes(x.name) : v >= c.target;
    return `<span class="chp ${ok ? "ok" : ""} ${x.name === state.me ? "me" : ""}">${avatar(x.name, 24)}${v}${c.kind === "duel" ? "" : `/${c.target}`}${ok ? (c.kind === "duel" ? " 👑" : " ✅") : ""}</span>`;
  }).join("")}</div>`;
  return `<div class="card challenge ${p.finished ? "done" : ""}">
    <div class="ch-top"><span class="ch-ic">${c.kind === "duel" ? "⚔️" : c.kind === "streak" ? "🔥" : c.kind === "total" ? "🤝" : c.kind === "all" ? "🥦" : "🎯"}</span>
      <div><b>${esc(c.title)}</b><div class="muted xs">${esc(k.label)} · creado por ${esc(c.created_by)}</div></div>${status}</div>
    ${p.upcoming ? "" : progress(pct, p.success && c.kind !== "duel" ? "full" : "")}
    <div class="muted small">${esc(p.finished && c.kind === "duel" && p.winners.length ? `Ganó ${joinNames(p.winners)} con ${p.value}` : p.line)}</div>
    ${people}
    ${canDel ? `<button class="link danger" data-ch-del="${esc(c.id)}">${icon("trash")} Borrar reto</button>` : ""}</div>`;
}

export function renderChallenges() {
  const mon = mondayOf(todayStr());
  const cur = state.challenges.filter((c) => c.week_start === mon);
  const next = state.challenges.filter((c) => c.week_start === addDays(mon, 7));
  const past = state.challenges.filter((c) => c.week_start < mon).sort((a, b) => b.week_start.localeCompare(a.week_start)).slice(0, 12);
  const can = state.backend.v2;
  $("#view-challenges").innerHTML = `${vhead("Retos semanales", icon("target", "green"), true)}
    <p class="muted small">Retos para picarse entre semana. No cambian faltas, premios ni la cena.</p>
    ${can ? `<button class="cta slim" data-ch-new>${icon("plus")}<span class="cta-txt"><b>CREAR RETO</b><small>Para esta semana o la siguiente</small></span></button>`
      : '<p class="nudge">Para crear retos hay que ejecutar <b>migracion-v2.sql</b> en Supabase.</p>'}
    <h3 class="sec-h">Esta semana</h3>${cur.length ? cur.map(challengeCardHtml).join("") : '<p class="muted small">No hay retos esta semana.</p>'}
    ${next.length ? `<h3 class="sec-h">La semana que viene</h3>${next.map(challengeCardHtml).join("")}` : ""}
    ${past.length ? `<h3 class="sec-h">Anteriores</h3>${past.map(challengeCardHtml).join("")}` : ""}`;
}

export function openNewChallenge(tpl) {
  const t = tpl || TEMPLATES[0];
  const mon = mondayOf(todayStr());
  openSheet(`<form id="chForm"><h2 class="sheet-title">${icon("target")} Nuevo reto</h2>
    <div class="chips wrap">${TEMPLATES.map((x, i) => `<button type="button" class="chip" data-ch-tpl="${i}">${esc(x.title)}</button>`).join("")}</div>
    <label class="field">Nombre del reto <input id="chTitle" maxlength="80" value="${esc(t.title)}"></label>
    <label class="field">Tipo <select id="chKind">${Object.entries(CHALLENGE_KINDS).map(([k, v]) => `<option value="${k}" ${k === t.kind ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select></label>
    <p class="muted small" id="chHelp">${esc(CHALLENGE_KINDS[t.kind].help)}</p>
    <label class="field" id="chTargetWrap" ${CHALLENGE_KINDS[t.kind].needsTarget ? "" : "hidden"}>Objetivo (N) <input id="chTarget" type="number" inputmode="numeric" min="1" max="99" value="${t.target}"></label>
    <div class="seg"><label><input type="radio" name="chWeek" value="${mon}" checked><span>Esta semana</span></label><label><input type="radio" name="chWeek" value="${addDays(mon, 7)}"><span>La próxima</span></label></div>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary">Lanzar reto</button></div>
    <p class="error" id="chError"></p></form>`);
}

export function onChallengeKind() {
  const k = CHALLENGE_KINDS[$("#chKind").value];
  $("#chHelp").textContent = k.help;
  $("#chTargetWrap").hidden = !k.needsTarget;
}
export function applyTemplate(i) {
  const t = TEMPLATES[i];
  $("#chTitle").value = t.title; $("#chKind").value = t.kind; $("#chTarget").value = t.target;
  onChallengeKind();
}

export async function submitChallenge(e) {
  e.preventDefault();
  const btn = $("#chForm .btn.primary");
  btn.disabled = true;
  try {
    await state.backend.createChallenge(state.me, state.token, {
      title: $("#chTitle").value, kind: $("#chKind").value, target: Number($("#chTarget").value) || 1,
      week: document.querySelector("input[name=chWeek]:checked").value,
    });
    closeSheet();
    await app.refresh();
    toast("Reto lanzado. Que empiece el pique 🔥", "good");
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#chError").textContent = errText(err);
    btn.disabled = false;
  }
}

export async function deleteChallenge(id) {
  try { await state.backend.deleteChallenge(state.me, state.token, id); await app.refresh(); toast("Reto borrado"); }
  catch (err) { app.fail(err); }
}

/* ---------------- Calendario anual (mapa de calor) ---------------- */
export function renderHeatmap() {
  const years = statYears();
  if (!state.heatYear || !years.includes(state.heatYear)) state.heatYear = years[0];
  const y = state.heatYear;
  const who = state.heatFor || state.me;
  const team = who === "__team";
  const today = todayStr();
  const n = state.players.length;
  const lvl = (c) => (c <= 0 ? 0 : Math.min(4, Math.ceil((4 * c) / Math.max(1, n))));
  let total = 0;
  const months = Array.from({ length: 12 }, (_, i) => {
    const ym = `${y}-${String(i + 1).padStart(2, "0")}`;
    const first = ym + "-01";
    const pad = dowIndex(first);
    const days = new Date(Date.UTC(+y, i + 1, 0)).getUTCDate();
    let cells = "<i></i>".repeat(pad);
    for (let d = 1; d <= days; d++) {
      const day = `${ym}-${String(d).padStart(2, "0")}`;
      const v = day > today ? null : heatLevel(day, who);
      if (v > 0) total += team ? v : 1;
      const cls = v === null ? "fut" : team ? `l${lvl(v)}` : v === 1 ? "l4" : v === -1 ? "j" : "l0";
      const out = day < CONFIG.SEASON_START || day > CONFIG.SEASON_END ? "out" : "";
      cells += `<i class="${cls} ${out} ${day === today ? "now" : ""}" title="${esc(niceDay(day))}${v > 0 ? (team ? ` · ${v} entrenos` : " · entreno") : v === -1 ? " · justificada" : ""}"></i>`;
    }
    return `<div class="hm-month"><b>${esc(monthShort(ym))}</b><div class="hm-grid">${cells}</div></div>`;
  }).join("");
  $("#view-heatmap").innerHTML = `${vhead("Calendario anual", icon("calendar", "green"), true, years.length > 1 ? `<label class="select sm"><select id="heatYear">${years.map((x) => `<option ${x === y ? "selected" : ""}>${x}</option>`).join("")}</select></label>` : `<span class="count-pill">${y}</span>`)}
    ${playerChips(who, "data-heat-for", [{ key: "__team", label: "Equipo" }])}
    <div class="hm-total"><b>${total}</b> ${team ? "entrenos del equipo" : "entrenos"} en ${y}</div>
    <div class="hm-wd"><span>L</span><span>M</span><span>X</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
    <div class="heatmap">${months}</div>
    <div class="hm-legend">${team ? `<span>Menos</span><i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l4"></i><span>Más</span>` : `<i class="l4"></i><span>Entreno</span><i class="j"></i><span>Justificada</span><i class="l0 out"></i><span>Fuera del periodo</span>`}</div>`;
}

/* ---------------- Team Brócoli Wrapped ---------------- */
let wr = null;
export function openWrapped(year) {
  if (todayStr() < WRAPPED_FROM) return;
  const years = statYears();
  const y = year || (todayStr() >= CONFIG.SEASON_START ? CONFIG.SEASON_START.slice(0, 4) : years[0]);
  const d = wrappedData(y);
  const who = (w) => (w.who.length ? esc(joinNames(w.who)) : "Nadie todavía");
  const slides = [];
  slides.push(`<div class="ws intro"><img class="ws-mascot" src="mascot.webp" alt=""><div class="ws-k">Team Brócoli</div><div class="ws-big">WRAPPED<br><span>${y}</span></div><p>${d.final ? "El año, en datos. Sin trampas." : "Edición provisional: se va completando con cada entreno."}</p>${years.length > 1 ? `<div class="ws-years">${years.map((x) => `<button class="${x === y ? "on" : ""}" data-wr-year="${x}">${x}</button>`).join("")}</div>` : ""}</div>`);
  if (!d.total) {
    slides.push(`<div class="ws"><div class="ws-k">${y}</div><div class="ws-big">0</div><p>Todavía no hay entrenos registrados en ${y}. El Wrapped se rellena solo a medida que entrenéis. 🥦</p></div>`);
  } else {
    slides.push(`<div class="ws"><div class="ws-k">Entre todos</div><div class="ws-big">${d.total}</div><p>entrenamientos en ${y}</p><div class="ws-row"><div><b>${d.activeDays}</b><span>días con alguien en el gym</span></div><div><b>${d.togetherDays}</b><span>días con 2 o más brócolis</span></div></div></div>`);
    slides.push(`<div class="ws gold"><div class="ws-k">👑 Rey del Gym ${y}</div><div class="ws-av">${d.rey.who.map((n) => avatar(n, 96)).join("")}</div><div class="ws-name">${who(d.rey)}</div><p>${plural(d.rey.value, "entreno", "entrenos")} en el año</p></div>`);
    slides.push(`<div class="ws red"><div class="ws-k">💀 Fucking Loser ${y}</div>${d.loser.who.length ? `<div class="ws-av">${d.loser.who.map((n) => avatar(n, 96)).join("")}</div><div class="ws-name">${who(d.loser)}</div><p>${plural(d.loser.value, "falta", "faltas")} injustificadas en ${y}${d.final ? "" : " (de momento)"}</p>` : `<div class="ws-name">Nadie</div><p>Ni una falta en ${y}. Increíble pero cierto.</p>`}<p class="xs muted">El que paga la cena es el de la clasificación oficial del periodo.</p></div>`);
    slides.push(`<div class="ws"><div class="ws-k">🔥 Mayor racha</div><div class="ws-big">${d.streak.value || 0}</div><p>semanas seguidas cumpliendo · <b>${who(d.streak)}</b></p>
      <div class="ws-k sm">📈 Mayor remontada</div><p>${d.remontada.who.length ? `<b>${esc(joinNames(d.remontada.who))}</b> ${d.remontada.who.length > 1 ? "escalaron" : "escaló"} ${plural(d.remontada.value, "puesto", "puestos")}` : "Sin remontadas (todavía)"}</p></div>`);
    if (d.recordMonth) slides.push(`<div class="ws"><div class="ws-k">💪 Mes récord</div><div class="ws-big">${d.recordMonth.n}</div><p>entrenos de <b>${esc(d.recordMonth.name)}</b> en ${esc(monthName(d.recordMonth.ym))}</p>
      <div class="ws-k sm">Más entrenamientos</div>${hBars(d.players.map((p) => ({ name: p.name, value: p.total })).sort((a, b) => b.value - a.value))}</div>`);
    if (d.me) {
      const pos = 1 + d.players.filter((p) => p.total > d.me.total).length;
      slides.push(`<div class="ws green"><div class="ws-k">Tu ${y}, ${esc(state.me)}</div><div class="ws-av">${avatar(state.me, 88)}</div>
        <div class="ws-grid"><div><b>${d.me.total}</b><span>entrenos</span></div><div><b>${pos}.º</b><span>del año</span></div><div><b>${d.me.pct === null ? "–" : d.me.pct + "%"}</b><span>cumplimiento</span></div><div><b>${d.me.best && d.me.best.n ? monthShort(d.me.best.ym) : "–"}</b><span>tu mejor mes</span></div><div><b>${d.me.avgWeek.toFixed(1)}</b><span>media semanal</span></div><div><b>${d.me.bestStreak}</b><span>mejor racha</span></div></div></div>`);
    }
  }
  slides.push(`<div class="ws outro"><img class="ws-logo" src="logo.webp" alt="Team Brócoli"><div class="ws-big sm">LA CONSTANCIA SE DEMUESTRA.</div><p>Las excusas se registran.</p><button class="btn primary" data-wr-close>Cerrar</button></div>`);
  wr = { i: 0, n: slides.length };
  const el = $("#wrapped");
  el.innerHTML = `<div class="wr-bars">${slides.map((_, i) => `<i data-i="${i}"><b></b></i>`).join("")}</div>
    <button class="icon-btn wr-x" data-wr-close aria-label="Cerrar">${icon("x")}</button>
    <div class="wr-track">${slides.map((s, i) => `<section class="wr-slide" data-slide="${i}">${s}</section>`).join("")}</div>
    <p class="wr-hint">Toca a la derecha para avanzar · a la izquierda para volver</p>`;
  el.hidden = false;
  document.body.classList.add("noscroll");
  wrShow();
}
function wrShow() {
  document.querySelectorAll(".wr-slide").forEach((s, i) => s.classList.toggle("on", i === wr.i));
  document.querySelectorAll(".wr-bars i").forEach((b, i) => b.classList.toggle("done", i <= wr.i));
}
export function wrStep(d) {
  if (!wr) return;
  const ni = wr.i + d;
  if (ni >= wr.n) return closeWrapped();
  wr.i = Math.max(0, ni);
  vibrate(10);
  wrShow();
}
export function closeWrapped() { $("#wrapped").hidden = true; document.body.classList.remove("noscroll"); wr = null; }

/* ---------------- Normas ---------------- */
const RULE_SECTIONS = () => {
  const J = CONFIG.JUDGE_HOURS ?? 48;
  return [
    { ic: "📸", t: "Cómo subir un entreno", h: `<ul><li>Botón <b>Subir entreno</b> en Inicio → foto en el gym, con un compañero o captura de la entrada de Basic Fit → <b>Subir</b>.</li><li>Sin foto no vale. Las pruebas tienen que ser del día del entreno.</li><li>Se sube <b>el mismo día</b>, con margen hasta las <b>2:00 de la madrugada</b>. Después se pierde. Uno por día.</li><li>Decir que has ido al gimnasio no equivale a demostrar que has ido.</li><li>Si te equivocas, puedes borrar tu entreno: ábrelo en tu story o en Últimos registros de tu perfil. Si te lo han denunciado, ya no.</li><li>La foto sale en tu story y se borra a las 24 h. El entreno se queda.</li></ul>` },
    { ic: "✅", t: "Asistencias y faltas", h: `<ul><li>Mínimo: <b>${GOAL} entrenamientos por semana</b> (lunes a domingo).</li><li>Al cerrar la semana, cada entreno que falte para llegar al mínimo es <b>1 falta</b>.</li><li>La semana en curso no cuenta hasta que termina.</li><li>Hay <b>tres temporadas al año</b>: ${SEASONS.map((s) => `la ${s.n}.ª, del ${esc(shortDay(s.from))} al ${esc(shortDay(s.to))}`).join("; ")}. Al empezar cada una, las faltas y el ranking vuelven a cero. Las rachas, no.</li><li>Lo de antes del ${esc(shortDay(CONFIG.SEASON_START))} es pretemporada y no suma faltas.</li><li>Quien entre con la temporada empezada cuenta desde el día en que se une.</li><li>Se puede entrenar solo o en grupo: las dos cosas valen.</li></ul>` },
    { ic: "📝", t: "Justificaciones", h: `<ul><li>Botón <b>Justificar</b> en Inicio: el mismo día (hasta las 2:00 de la madrugada) o hasta 14 días antes, con motivo. Se puede retirar mientras no haya votos.</li><li><b>Vacaciones:</b> hasta 14 días seguidos en una sola petición, que se vota una vez. Se piden como tarde el primer día y hasta 60 días antes.</li><li><b>Lesión:</b> igual, pero sin máximo de días.</li><li>Cada día justificado baja el mínimo de esa semana en 1.</li><li>Las faltas justificadas no cuentan para el ranking de ausencias.</li><li>Las excusas no justificadas no eliminan una falta.</li></ul>` },
    { ic: "⚖️", t: "Juicios y votaciones", h: `<ul><li>Cada justificación abre un juicio en el chat y se vota ✅/❌ durante <b>${J} h</b>.</li><li>Decide la mayoría de los compañeros. Si al cerrar no la hay, gana quien tenga más votos; el empate se acepta.</li><li>El voto es definitivo y nadie vota en su propio juicio.</li><li>Mientras se vota, no cuenta como falta.</li><li>Si sale rechazada, el acusado tiene <b>un último recurso</b>, hasta 4 días después de pedirla: escribe su alegato y se vota otra vez. Si lo pierde, es definitivo.</li><li><b>Denunciar un entreno:</b> desde la story o la foto, durante las primeras 24 h. No votan ni el acusado ni quien denuncia, y el empate es inocente.</li><li>Si es <b>culpable</b>, el entreno no cuenta y puede recurrir una vez, hasta 4 días después de la denuncia.</li><li>Si es <b>inocente</b>, quien denunció le paga <b>100 brocoins</b>. Si no llega, paga los que tenga y el resto lo pone la casa: <b>nadie baja de cero</b>. Antes de la temporada no se paga nada.</li></ul>` },
    { ic: "👋", t: "Quién va hoy", h: `<ul><li>Di si vas <b>hoy o mañana</b> y a qué hora, para que se apunte quien quiera.</li><li>Bajarte el mismo día suma para <b>El Fantasma</b>. Tienes 10 minutos para corregir un error.</li><li>A quien lleve <b>3 días sin ir</b> se le puede dar un toque, salvo que esté de vacaciones, lesionado o con el día justificado. Uno al día por persona.</li><li><b>Entrenar juntos:</b> al subir la foto puedes marcar con quién has ido. Le llega un aviso y puede quitarse. No le cuenta como entreno: cada uno sube el suyo.</li></ul>` },
    { ic: "⭕", t: "Stories y chat", h: `<ul><li>Las fotos de los entrenos salen en tu story. También puedes subir otras: no cuentan como entreno.</li><li>Las stories duran <b>24 h</b>. Si hay un juicio abierto, la foto se guarda hasta que termine.</li><li>Puedes reaccionar a las stories de los demás, no a las tuyas.</li></ul>` },
    { ic: "🏆", t: "Premios", h: `<ul><li><b>👑 Rey del Gym:</b> más asistencias válidas.</li><li><b>💀 Fucking Loser:</b> más faltas injustificadas.</li><li><b>🔥 El Más Constante:</b> mejor racha de semanas seguidas cumpliendo el mínimo.</li><li><b>👻 El Fantasma:</b> excusas que no colaron en el juicio + planes de "Hoy voy" cancelados el mismo día (hay 10 minutos para deshacer un error). Olvidarse de la app no cuenta.</li><li><b>🚀 El Comeback:</b> el que más mejora del penúltimo al último mes cerrado.</li><li><b>📣 El Motivador:</b> más ánimos 💪 dados en fotos ajenas.</li><li><b>🤝 La Parejita:</b> los dos que más días han entrenado juntos. Solo cuentan los días en que los dos suben su entreno.</li></ul><p class="muted small">El ranking se ordena por asistencias; si hay empate, gana quien tenga menos faltas y, si siguen igual, comparten puesto.</p>` },
    { ic: "💀", t: "Fucking Loser y la cena", h: `<p>Quien acumule más faltas injustificadas en una temporada es su <b>FUCKING LOSER</b>. Al acabar las tres, quien tenga la <b>media de faltas más alta</b> es el <b>FUCKING LOSER MÁXIMO</b>.</p><ul><li>Solo hay una cena: la de <b>Navidad</b>. La fecha la pone el administrador en <b>Más → La cena</b>. Si es antes de acabar la última temporada, cuentan las semanas cerradas hasta ese día.</li><li>El Fucking Loser máximo paga <b>la mitad</b>; la otra mitad se reparte entre el resto.</li><li>Sin presupuesto máximo.</li><li>La cena deberá organizarse de común acuerdo.</li><li>En <b>Más → La cena</b> ves quién pagaría hoy y cuánto toca a cada uno. En <b>Más → Temporadas</b>, cómo va la media.</li><li>Empate: cada implicado paga la mitad de la cena. Si empatan más de dos, pagan entre ellos la cena entera a partes iguales.</li><li>Si empatáis todos o nadie tiene faltas, la cena se paga entre todos a partes iguales.</li><li>Quien abandone el grupo a mitad de temporada sigue contando para la cena con las faltas que tenga ese día.</li></ul>` },
    { ic: "🎰", t: "Apuestas", h: `<ul><li>Se apuesta con <b>brocoins</b>, la moneda del grupo. No valen nada fuera de aquí: empiezas con <b>1.000</b> y recibes <b>100 cada lunes</b> si jugaste la semana anterior (apuesta o porra).</li><li>Apuesta mínima: <b>10 brocoins</b>.</li><li>Se apuesta de lunes a <b>martes a las 23:59</b>. Hasta entonces nadie ve las apuestas de los demás y puedes retirar las tuyas.</li><li>Las <b>cuotas</b> salen de las últimas 8 semanas de cada uno.</li><li>En una <b>combinada</b> se multiplican las cuotas (máximo 100), pero hay que acertarlas todas. Cada jugador solo puede salir una vez.</li><li>No puedes apostar sobre ti, ni a favor ni en contra.</li><li>Se paga desde el <b>martes siguiente a las 12:00</b>, cuando no queden juicios ni recursos de esa semana.</li><li><b>Porra:</b> es gratis. Adivina cuántos entrenos hará cada uno; quien más acierte gana <b>500 brocoins</b>, y si empatan, quien menos se equivoque. Si siguen igual, se reparten. Tienen que jugar al menos dos.</li><li><b>Poder del mes:</b> quien más brocoins gane, sin contar los regalados (la porra sí cuenta), elige una cosa: un mote de una semana para el último, un reto para todos o una sentencia para el último. Se usa una vez.</li><li><b>A futuro:</b> también se apuesta al mes (durante su primera semana) y al año entero, con las tres temporadas (hasta el 30 de septiembre). De 10 a 500 brocoins cada una, y se ven las de todos. Las cuotas cambian cada noche, pero conservas la tuya. Hasta una semana antes del final puedes hacer <b>Cash Out</b>: cierras la apuesta y cobras ya, ganando o perdiendo según cómo vaya la cosa. En las semanales no hay. Se pagan solas al terminar y no cuentan para los títulos ni para el poder del mes.</li><li>Si alguien está 3 días o más de la semana de vacaciones o lesionado, las apuestas de esa semana sobre él se devuelven.</li><li>No cambian las faltas, el ranking ni la cena.</li></ul>` },
    { ic: "😈", t: "Tienda de brocoins", h: `<p>En <b>Más → Tienda</b> te gastas los brocoins. Abre con la temporada.</p><ul><li><b>Maldades:</b> cambiarle el avatar a otro 24 h (300), ponerle un mote 3 días (250), cambiarle el cromo una semana (200), mandarle un reto (200) o dedicarle un titular en la portada del lunes (200).</li><li>A cada uno solo le puede caer <b>una maldad a la vez</b>. Los titulares van aparte: uno por persona y semana.</li><li><b>Retos:</b> hay 3 días para cumplirlos y lo confirma quien lo mandó. Si se cumple, el retado se lleva 200 brocoins. Si no, sale como «Gallina» 3 días más.</li><li><b>Escudo</b> (150): una semana sin que te puedan hacer nada nuevo. No quita lo que ya lleves encima.</li><li><b>Devolverla</b> (350): la última maldad que te han hecho pasa a quien te la hizo. Hay 7 días y una devolución no se puede devolver.</li><li><b>Para ti:</b> una corona de pega en el ranking (200) o tu mensaje fijado en el chat (150), 24 h cada una.</li><li><b>Aspectos:</b> cambian el dibujo de tu cromo de cada mes, nunca los números. Se quedan para siempre. Los de fecha solo se venden en su época.</li><li>Lo comprado no se devuelve. Gastar no resta para los títulos ni para el poder del mes, y nada de esto cambia las faltas, el ranking ni la cena.</li></ul>` },
    { ic: "⚔️", t: "Duelos", h: `<p>En <b>Más → Duelos</b> retas a otro: gana quien entrene <b>más días esa semana</b>. Abren con la temporada.</p><ul><li>Os jugáis <b>brocoins</b> (de 10 a 500 cada uno) o <b>lo que escribáis</b>.</li><li>De lunes a martes se reta para esa semana, contando lo que ya llevéis. De miércoles a domingo, para la siguiente.</li><li>El otro tiene que aceptar, como tarde el <b>martes a las 23:59</b>. Se puede decir que no, pero sale en el chat.</li><li>Los brocoins se apartan al retar y al aceptar. Vuelven si no acepta, si lo retiras o si empatáis.</li><li>Un duelo por pareja y semana.</li><li>Se cierra el <b>martes siguiente a las 12:00</b>, cuando no queden juicios ni recursos de esa semana.</li><li>Si alguno está 3 días o más de vacaciones o lesionado, se anula.</li><li>Si os jugabais otra cosa, quien gane marca cuándo se lo han pagado.</li></ul>` },
    { ic: "🎲", t: "Semana loca", h: `<p>Cada 2, 3 o 4 semanas, por sorteo, hay una regla que da brocoins. Nadie sabe cuál ni cuándo hasta ese <b>lunes a las 9:00</b>, que sale en el chat.</p><ul>${Object.values(CRAZY).map((r) => `<li><b>${r.t}:</b> ${r.d.charAt(0).toLowerCase() + r.d.slice(1)}.</li>`).join("")}<li>Se paga el martes siguiente a las 12:00, igual que las apuestas.</li><li>La primera semana del año no puede tocar.</li><li>Ni los duelos ni la semana loca cuentan para los títulos o el poder del mes, y no cambian las faltas, el ranking ni la cena.</li></ul>` },
    { ic: "🎯", t: "Retos y logros", h: `<p>Los <b>retos semanales</b>, las <b>medallas</b>, las <b>estadísticas</b> y el <b>Wrapped</b> son para picarse y reírse: no cambian las faltas, los premios del reglamento ni quién paga la cena.</p><ul><li>Hay <b>medallas ocultas</b>. Salen como «???» hasta que alguien gana la primera.</li><li>El <b>Salón de la fama</b> guarda quién fue el mejor y el peor de cada mes. Las faltas cuentan en el mes en que termina la semana.</li><li><b>La portada:</b> el periódico del grupo. Sale la primera vez que abres la app cada lunes, y los números anteriores están en Más.</li><li><b>Cromos:</b> cada mes tenéis una carta con vuestra media. Casi la mitad es la asistencia; el resto, racha, palabra, labia, ánimo y equipo. Al acabar el mes te espera en Inicio, dentro de un sobre.</li><li><b>Cromos especiales:</b> uno para el mejor de cada semana, otro para la mejor media del mes, uno defectuoso para quien más falte y tres iconos, a los 50, 100 y 150 entrenos. De la semana y del mes solo hay un ganador. Si hay empate, deciden, en este orden, los ánimos recibidos, la mejor racha, quién lleva más tiempo sin ganarlo y quién llegó antes. En el defectuoso, al revés: el que peor lo haya hecho. Se guardan en tu álbum, en <b>Más → Cromos</b>.</li><li><b>Racha del grupo:</b> semanas seguidas en que cumplís todos. Sale en Inicio, con quién la rompió.</li><li><b>Museo de las excusas:</b> las justificaciones ya juzgadas, para siempre. Se votan las más ridículas. Las lesiones no se exponen.</li></ul>` },
    { ic: "🐞", t: "Fallos e ideas", h: `<ul><li>Si algo no funciona, dilo en <b>Configuración → Reportar un fallo</b>.</li><li>Avísalo el mismo día: un fallo no justifica una falta por sí solo.</li><li>¿Echas algo en falta? <b>Configuración → Proponer una novedad</b>.</li></ul>` },
  ];
};

export function renderRules() {
  const q = (state.rulesQuery || "").trim().toLowerCase();
  const strip = (h) => h.replace(/<[^>]+>/g, " ").toLowerCase();
  const secs = RULE_SECTIONS();
  const all = [{ ic: "📜", t: "Reglamento oficial completo (v1.0)", h: RULES_HTML(), official: true }, ...secs];
  const shown = all.filter((s) => !q || strip(s.t + " " + s.h).includes(q));
  $("#view-rules").innerHTML = `${vhead("Normas", icon("book", "green"), true)}
    <div class="rules-hero"><img src="logo.webp" alt="Team Brócoli"></div>
    <label class="search">${icon("search")}<input id="rulesSearch" type="search" placeholder="Buscar una norma (cena, juicio, foto…)" value="${esc(state.rulesQuery || "")}" autocomplete="off"></label>
    <div class="accordion">${shown.map((s) => `<details class="acc ${s.official ? "official" : ""}" ${q ? "open" : ""}><summary><span class="acc-ic">${s.ic}</span><b>${esc(s.t)}</b>${icon("chevron")}</summary><div class="acc-body ${s.official ? "rules" : ""}">${s.h}</div></details>`).join("")}
    ${shown.length ? "" : '<p class="muted center">No hay ninguna norma con esa palabra.</p>'}</div>`;
}

/* ---------------- Configuración ---------------- */
let qrDone = false;
export function appUrl() { return location.origin + location.pathname.replace(/index\.html$/, ""); }
// El QR y "Copiar enlace" llevan a la página de bienvenida (normas, instalación y acceso a la app)
export function welcomeUrl() { return (DEMO ? "https://teambrocoli.es/" : appUrl()) + "bienvenida.html"; }

/* ---------------- Cambiar de nombre ---------------- */
export function openRename() {
  openSheet(`<form id="renameForm"><h2 class="sheet-title">Cambiar nombre</h2>
    <p class="muted small">Se cambia para todos y en todo: ranking, chat, apuestas y juicios. Tu PIN sigue siendo el mismo.</p>
    <label class="field">Nombre nuevo <input id="renameText" maxlength="14" autocomplete="off" value="${esc(state.me)}"></label>
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn primary">Cambiar</button></div>
    <p class="muted xs">Entre 2 y 14 letras o números, sin emojis. Se anuncia en el chat.</p><p class="error" id="renameError"></p></form>`);
  $("#renameText").select();
}
export async function submitRename(e) {
  e.preventDefault();
  const btn = e.target.querySelector(".btn.primary"), nw = $("#renameText").value.trim();
  if (nw === state.me) return closeSheet();
  btn.disabled = true;
  try {
    app.setMe(await state.backend.rename(state.me, state.token, nw));
    closeSheet();
    await app.refresh();
    toast(`Ahora te llamas ${state.me}`, "good");
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#renameError").textContent = errText(err);
    btn.disabled = false;
  }
}

// Bloque plegado; si estaba abierto, sigue abierto al repintar
const fold = (id, ic, title, body, attrs = "") => `<details class="card fold" id="${id}" ${$("#" + id)?.open ? "open" : ""} ${attrs}><summary><h2>${icon(ic, "green")} ${title}</h2>${icon("chevron")}</summary>${body}</details>`;

export function renderSettings() {
  const v2 = state.backend.v2, isAdmin = state.players.find((p) => p.name === state.me)?.admin;
  $("#view-settings").innerHTML = `${vhead("Configuración", icon("gear"), true)}
    <div class="card set-profile">${avatar(state.me, 64)}<div><b>${esc(state.me)}</b><span class="muted small">Tu avatar: un emoji o una foto</span></div>
      <div class="row-btns"><button class="btn primary sm" data-edit-avatar>Cambiar avatar</button><button class="btn primary sm" data-rename>Cambiar nombre</button></div></div>
    ${v2 ? "" : '<p class="nudge">Falta ejecutar <b>migracion-v2.sql</b> en Supabase: hasta entonces la foto de perfil, los retos, responder y fijar mensajes no están disponibles, y la app te pedirá el PIN cada vez que la abras.</p>'}
    ${pushCardHtml()}
    ${fold("setRem", "clock", "Recordatorio diario", `<p class="muted small">Añade un aviso diario al calendario de tu móvil para no olvidarte de subir el entreno los días que vas. No hace falta tener la app abierta.</p>
      <label class="field">Hora <input type="time" id="remTime" value="${esc(CONFIG.REMINDER_TIME || "21:30")}"></label>
      <button class="btn primary wide" id="remBtn">Añadir al calendario</button>`)}
    ${isAdmin ? inviteCard() + pinCard() : ""}
    ${bugsCard()}
    ${isAdmin ? backupCard() : ""}
    <div class="card"><h2>Sesión</h2>
      <p class="muted small">Tu PIN no se guarda en el móvil: solo una llave de sesión que caduca a los 180 días sin uso.</p>
      <button class="btn ghost wide" id="logoutBtn">${icon("logout")} Cerrar sesión</button>
      ${v2 && !DEMO ? `<button class="btn ghost wide danger-t" id="logoutAllBtn">Cerrar mi sesión en todos mis móviles</button>` : ""}</div>
    ${DEMO ? `<div class="card"><h2>Demo</h2><p class="muted small">Borra todo lo que hayas hecho en este navegador y vuelve a los datos de ejemplo${CONFIG.DEMO_SAMPLE_DATA ? "" : " (vacío)"}.</p><p class="muted small">Cómo se ve Inicio según el momento:</p><div class="seg sm">${[["", "Pretemporada"], ["start", "Primer día"], ["on", "En temporada"]].map(([k, t]) => `<button class="${demoSeason() === k ? "active" : ""}" data-demo-season="${k}">${t}</button>`).join("")}</div><button class="btn ghost wide" data-demo-first>Ver la primera entrada</button><button class="btn ghost wide" data-demo-reset>Reiniciar demo</button></div>` : ""}
    <p class="muted xs center">Team Brócoli · v1.0${DEMO ? " · modo demo" : ""}</p>`;
  qrDone = false;
  renderQr();
  loadBugs();
}

const sw = (attr, on, extra = "") => `<label class="switch"><input type="checkbox" ${attr} ${on ? "checked" : ""} ${extra}><span></span></label>`;
function pushCardHtml() {
  const st = pushStatus();
  const card = (body) => fold("setPush", "bell", "Notificaciones", body);
  if (st === "ios-install") return card(`<p class="muted small">En iPhone los avisos solo llegan con la app instalada: pulsa <b>Compartir</b> y luego <b>Añadir a pantalla de inicio</b>, ábrela desde ahí y vuelve aquí.</p>`);
  if (st === "unsupported") return card(`<p class="muted small">Este navegador no admite notificaciones. Prueba con Chrome o instalando la app.</p>`);
  if (st === "denied") return card(`<p class="muted small">Has bloqueado los avisos de Team Brócoli. Actívalos en los ajustes del móvil (en iPhone: <b>Ajustes → Notificaciones → Team Brócoli</b>) y vuelve aquí.</p>`);
  if (st === "not-configured") return card(`<p class="muted small">Las notificaciones aún no están configuradas en el servidor.</p>`);
  const { on, prefs } = pushSettings();
  return card(`    <div class="set-row"><div><b>Activar en este móvil</b><span class="muted xs">Te avisamos aunque la app esté cerrada</span></div>${sw("data-push-on", on)}</div>
    <div class="push-kinds ${on ? "" : "off"}">${PUSH_KINDS.filter((k) => !k.admin || state.players.find((p) => p.name === state.me)?.admin).map((k) => `<div class="set-row"><div><b>${esc(k.t)}</b><span class="muted xs">${esc(k.d)}</span></div>${sw(`data-push-kind="${k.key}"`, prefs[k.key], on ? "" : "disabled")}</div>`).join("")}</div>
    ${isIOS() || DEMO ? `<p class="muted small"><b>¿Tienes iPhone y no ves salir los avisos en pantalla?</b> En <b>Ajustes → Notificaciones → Team Brócoli</b>, marca <b>Tiras</b>, <b>Pantalla bloqueada</b> y <b>Sonidos</b>, y comprueba que no tienes puesto <b>No molestar</b>.</p>` : ""}
    ${DEMO ? `<button class="btn ghost wide" data-push-test>Probar notificación</button>` : ""}`);
}

/* ---------------- Copia de seguridad (solo el administrador) ---------------- */
const BACKUP_KEY = "brocoli-last-backup";
function backupCard() {
  let last = null;
  try { last = localStorage.getItem(BACKUP_KEY); } catch {}
  const app = !!globalThis.BrocoliApp && !BrocoliApp.save;
  return fold("setBackup", "download", "Copia de seguridad", `<p class="muted small"><b>Cada lunes se guarda una copia sola</b> en tu repositorio privado de GitHub. Si quieres otra, descárgala aquí.</p>
    <p class="muted small">Es un archivo con todos los datos: entrenos, faltas, juicios, chat y apuestas. Guárdalo en el ordenador o en Drive. No lleva los PIN ni las fotos, y las apuestas abiertas de los demás no salen.</p>
    ${app ? '<div class="nudge">Esta versión de la app de Android no sabe guardar archivos. Instala la nueva desde <b>teambrocoli.es/bienvenida.html</b> o saca la copia desde el navegador:<br><b>1.</b> Abre Chrome, en el móvil o en el ordenador, y entra en <b>teambrocoli.es</b> con tu PIN.<br><b>2.</b> Ve a <b>Más → Configuración → Copia de seguridad</b> y pulsa <b>Descargar copia</b>.<br><b>3.</b> El archivo se queda en Descargas.</div>' : `<button class="btn primary wide" id="backupBtn">${icon("download")} Descargar copia</button>`}
    <p class="muted xs">${last ? `Última copia desde aquí: ${esc(shortDay(last))}. ` : ""}No hace falta que lo hagas tú: es por si quieres tener otra a mano.</p>`);
}
export async function downloadBackup() {
  if (DEMO) return toast("En la demo no se puede descargar. En la app publicada sí funciona.");
  const btn = $("#backupBtn");
  btn.disabled = true;
  try {
    const data = await state.backend.backup(state.me, state.token);
    const name = `team-brocoli-copia-${todayStr()}.json`;
    if (globalThis.BrocoliApp?.save) { // en la app de Android la guarda la propia app
      if (!BrocoliApp.save(name, JSON.stringify(data))) throw new Error("No se ha podido guardar la copia en el móvil");
    } else {
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    try { localStorage.setItem(BACKUP_KEY, todayStr()); } catch {}
    toast("Copia guardada en Descargas", "good");
  } catch (err) { app.fail(err); }
  btn.disabled = false;
}

/* ---------------- Invitar (solo el administrador) ---------------- */
function inviteCard() {
  const waiting = state.players.filter((p) => !p.has_pin);
  return fold("setInvite", "users", "Invitar a un brócoli", `<form id="inviteForm"><p class="muted small"><b>1.</b> Añade su nombre. Le saldrá en «¿Quién eres?» y elegirá su PIN al entrar por primera vez.</p>
      <div class="inv-row"><input id="inviteName" maxlength="14" autocomplete="off" placeholder="Nombre" aria-label="Nombre del nuevo brócoli"><button class="btn primary">Añadir</button></div><p class="error" id="inviteError"></p></form>
    ${waiting.length ? `<div class="inv-wait"><span class="muted xs">Aún no han entrado</span>${waiting.map((p) => `<div>${avatar(p.name, 28)}<b>${esc(p.name)}</b><button class="link danger" data-uninvite="${esc(p.name)}">Quitar</button></div>`).join("")}</div>` : ""}
    <p class="muted small"><b>2.</b> Que escanee este QR o mándale la invitación. Ahí tiene las normas, cómo instalar la app y el botón para entrar.</p>
    <div class="qr" id="qrBox"></div><p class="muted xs center" id="qrUrl"></p>
    <button class="btn ghost wide" id="copyLink">${icon("share")} Compartir invitación</button>`);
}
export async function submitInvite(e) {
  e.preventDefault();
  const btn = e.target.querySelector(".btn");
  btn.disabled = true;
  try {
    const who = await state.backend.addPlayer(state.me, state.token, $("#inviteName").value);
    $("#inviteName").value = "";
    await app.refresh();
    toast(`${who} ya puede entrar`, "good");
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#inviteError").textContent = errText(err);
    btn.disabled = false;
  }
}
// Alguien ha olvidado su PIN: se borra y elige otro al entrar. Sus datos no se tocan
function pinCard() {
  const list = state.players.filter((p) => p.has_pin && p.name !== state.me);
  return list.length ? fold("setPins", "lock", "PIN olvidado", `<p class="muted small">Borra el PIN de quien no se acuerde. Se cierra su sesión en todos sus móviles y elige uno nuevo al entrar. No pierde nada.</p>
    <div class="inv-wait">${list.map((p) => `<div>${avatar(p.name, 28)}<b>${esc(p.name)}</b><button class="link danger" data-pin-reset="${esc(p.name)}">Borrar PIN</button></div>`).join("")}</div>
    <p class="muted xs">Que entre enseguida: hasta entonces, cualquiera que toque su nombre puede ponerle uno.</p>`) : "";
}
export async function resetPin(b) {
  if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "¿Seguro?"; return; }
  b.disabled = true;
  try { await state.backend.resetPin(state.me, state.token, b.dataset.pinReset); await app.refresh(); toast(`PIN borrado. ${b.dataset.pinReset} ya puede elegir otro`, "good"); }
  catch (err) { app.fail(err); b.disabled = false; }
}
export async function uninvite(b) {
  if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "¿Seguro?"; return; }
  b.disabled = true;
  try { await state.backend.removePlayer(state.me, state.token, b.dataset.uninvite); await app.refresh(); toast("Invitación quitada"); }
  catch (err) { app.fail(err); }
}

function renderQr() {
  const box = $("#qrBox");
  if (!box || qrDone) return;
  $("#qrUrl").textContent = welcomeUrl();
  const draw = () => { if (qrDone || !$("#qrBox")) return; new window.QRCode($("#qrBox"), { text: welcomeUrl(), width: 200, height: 200, colorDark: "#000000", colorLight: "#ffffff" }); qrDone = true; };
  if (window.QRCode) return draw();
  const s = document.createElement("script");
  s.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";
  s.onload = draw;
  s.onerror = () => { if ($("#qrBox")) $("#qrBox").hidden = true; };
  document.head.appendChild(s);
}

export async function copyLink() {
  const text = `Te esperamos en Team Brócoli. Entra aquí, busca tu nombre y elige un PIN de 4 cifras: ${welcomeUrl()}`;
  if (globalThis.BrocoliApp) return BrocoliApp.share(text);   // app de Android
  if (navigator.share) {
    try { return await navigator.share({ text }); } catch (err) { if (err.name === "AbortError") return; } // cancelado
  }
  try { await navigator.clipboard.writeText(text); toast("Invitación copiada"); }
  catch { toast(welcomeUrl()); }
}

export function downloadReminder() {
  if (DEMO) return toast("En la demo no se puede descargar. En la app publicada sí funciona.");
  const time = ($("#remTime").value || CONFIG.REMINDER_TIME || "21:30").replace(":", "");
  const day = todayStr().replace(/-/g, "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const url = appUrl();
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Team Brocoli//ES", "CALSCALE:GREGORIAN",
    "BEGIN:VTIMEZONE", "TZID:Europe/Madrid",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
    "END:VTIMEZONE",
    "BEGIN:VEVENT", `UID:brocoli-${Date.now()}@team-brocoli`, `DTSTAMP:${stamp}`,
    `DTSTART;TZID=Europe/Madrid:${day}T${time}00`, "DURATION:PT5M", "RRULE:FREQ=DAILY",
    "SUMMARY:🥦 ¿Has subido tu entreno?", `DESCRIPTION:Si hoy has ido al gym\\, sube la foto: ${url}`, `URL:${url}`,
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:¿Has subido tu entreno de hoy a Team Brócoli?", "TRIGGER:PT0M", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  if (globalThis.BrocoliApp) return BrocoliApp.calendar(ics);  // app de Android: abre el calendario
  const a = document.createElement("a");
  a.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
  a.download = "team-brocoli-recordatorio.ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast("Abre el archivo y añádelo a tu calendario ⏰");
}

export async function onAvatarChosen(file, remove = false) {
  if (!state.backend.v2) return toast("Primero hay que ejecutar migracion-v2.sql en Supabase");
  if (!remove) { if (await askFace(file)) { closeSheet(); toast("Foto de perfil actualizada", "good"); } return; }
  try {
    await state.backend.setAvatar(state.me, state.token, null);
    state.players = await state.backend.players();
    closeSheet();
    app.renderAll();
    toast("Foto quitada: vuelves a tu emoji", "good");
  } catch (err) { app.fail(err); }
}

/* ---------------- Editor de avatar: emoji + color ---------------- */
let avDraft = null;
export function openAvatarEditor() {
  avDraft = { ...avatarLook(state.me, true) };
  renderAvatarEditor();
}
function renderAvatarEditor() {
  const hasPhoto = !!state.players.find((p) => p.name === state.me)?.avatar;
  const { emoji, color } = avDraft, prank = effectOn(state.me, "avatar");
  openSheet(`<div class="av-edit">
    <h2 class="sheet-title">Tu avatar</h2>
    <div class="ae-prev" id="aePrev">${avatarPreview(emoji, color, 96)}</div>
    <p class="muted xs">${prank ? `Ahora llevas el que te ha puesto ${esc(prank.player)}. El que elijas aquí se verá cuando se le acabe. ` : ""}${hasPhoto ? "Ahora mismo usas una foto. Si guardas un emoji, sustituye a la foto." : "Elige tu emoji y el color de fondo."}</p>
    <div class="ae-colors">${AV_COLORS.map((c) => `<button type="button" class="${c === color ? "sel" : ""}" style="--c:${c}" data-ae-color="${c}" aria-label="Color ${c}"></button>`).join("")}</div>
    <div class="ae-sets">${EMOJI_SETS.map((set) => `<div class="ae-set"><h3>${esc(set.name)}</h3><div class="ae-grid">${set.list.map((e) => `<button type="button" class="${e === emoji ? "sel" : ""}" data-ae-emoji="${e}">${e}</button>`).join("")}</div></div>`).join("")}</div>
    <button class="btn primary wide" data-ae-save>Guardar avatar</button>
    <div class="ae-photo"><button type="button" class="btn ghost sm" data-ae-photo>${icon("camera")} Usar una foto</button>${hasPhoto ? '<button type="button" class="btn ghost sm" data-avatar-remove>Quitar foto</button>' : ""}</div>
    <button class="btn ghost wide" style="margin-top:10px" data-close-sheet>Cancelar</button></div>`, "tall");
}
export function avatarEditorPick(kind, value) {
  if (!avDraft) return;
  avDraft[kind] = value;
  vibrate(8);
  $("#aePrev").innerHTML = avatarPreview(avDraft.emoji, avDraft.color, 96);
  const attr = kind === "emoji" ? "data-ae-emoji" : "data-ae-color";
  document.querySelectorAll(`[${attr}]`).forEach((b) => b.classList.toggle("sel", b.getAttribute(attr) === value));
}
export async function saveAvatarStyle(btn) {
  if (!avDraft) return;
  btn.disabled = true;
  try {
    await state.backend.setAvatarStyle(state.me, state.token, avDraft.emoji, avDraft.color);
    state.players = await state.backend.players();
    closeSheet();
    app.renderAll();
    toast(`Nuevo avatar: ${avDraft.emoji}`, "good");
  } catch (err) {
    btn.disabled = false;
    app.fail(err);
  }
}
