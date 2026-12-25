/* ------------------------------------------------------------------ */
/*  RANKING con podio y filtros · PERFILES personales                   */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, GOAL, effectOn } from "./state.js";
import { esc, plural, joinNames, niceDay, shortDay, addMonths, monthShort, todayStr } from "./util.js";
import { icon } from "./icons.js";
import { avatar, medalSvg, barChart } from "./ui.js";
import { awayOn, verdict, excuseLabel, trialVerdict, rankingFor, RANK_FILTERS, medalsFor, monthlyCounts, fmtAvg, seasonName } from "./stats.js";
import { moteOf, betTitles } from "./bets.js";
import { idleDays, NUDGE_MIN_DAYS, nudgedToday } from "./home.js";

const vhead = (title, ic, back = false, extra = "") => `<header class="vhead">${back ? `<button class="icon-btn" data-back aria-label="Volver">${icon("back")}</button>` : ""}<h1>${ic ? `<span class="h-ic">${ic}</span>` : ""}${title}</h1>${extra}</header>`;
export { vhead };

const deltaHtml = (d) => d == null ? '<span class="delta flat">–</span>' : d > 0 ? `<span class="delta up">${icon("up")}${d}</span>` : d < 0 ? `<span class="delta down">${icon("down")}${-d}</span>` : '<span class="delta flat">=</span>';

export function renderRanking() {
  const { awards, byName } = state.stats;
  const { rows, note } = rankingFor(state.rankFilter);
  const official = state.rankFilter === "season", general = state.rankFilter === "general" && !state.stats.preseason;
  const loserSet = new Set(general ? state.stats.dinnerWho : state.stats.loserWho);
  const nOf = (r) => (r.avg ? fmtAvg(r.avgN) : r.n), fOf = (r) => (r.avg ? fmtAvg(r.avgF) : r.faltas);
  const pct = (r) => (r.pct === null ? "–" : r.pct + "%");
  const podium = rows.slice(0, 3);
  const order = [podium[1], podium[0], podium[2]].filter(Boolean);
  const fake = (n) => !!effectOn(n, "corona"), fakes = rows.filter((r) => fake(r.name)).map((r) => r.name); // corona de pega, de la tienda
  const flat = podium.every((r) => !r.n); // aún no ha ido nadie: sin oro ni corona
  const podiumHtml = `<div class="podium ${flat ? "flat" : ""}">${order.map((r) => `
    <button class="pod p${podium.indexOf(r) + 1} ${r.pos === 1 && r.n ? "first" : ""}" data-profile="${esc(r.name)}">
      ${(r.pos === 1 && r.n) || fake(r.name) ? '<span class="crown">👑</span>' : ""}
      <span class="pod-av">${avatar(r.name, r === podium[0] && !flat ? 76 : 60)}<i class="pod-n">${r.pos}</i></span>
      <span class="pod-name">${esc(r.name)}</span>${moteOf(r.name) ? `<i class="mote pod-mote">«${esc(moteOf(r.name))}»</i>` : ""}
      <span class="pod-block"><b>${nOf(r)}</b><span>${r.avg ? "de media" : r.n === 1 ? "entreno" : "entrenos"}</span><span class="pod-x">${pct(r)}${r.weekMode ? "" : ` · ${fOf(r)} ${fOf(r) == 1 ? "falta" : "faltas"}`}</span>${deltaHtml(r.delta)}</span>
    </button>`).join("")}</div>`;

  const list = rows.slice(3).map((r) => `
    <li class="${r.name === state.me ? "me" : ""} ${(official || general) && loserSet.has(r.name) ? "last" : ""}" data-profile="${esc(r.name)}">
      <span class="r-pos">${r.pos}</span>${avatar(r.name, 38)}
      <div class="r-main"><b>${fake(r.name) ? "👑 " : ""}${esc(r.name)}</b>${moteOf(r.name) ? `<i class="mote r-mote">«${esc(moteOf(r.name))}»</i>` : ""}<span class="r-title">${esc(general ? r.title : byName[r.name]?.title || "")}</span></div>
      <div class="r-nums"><span class="r-pct">${pct(r)}</span><span class="r-mini"><i class="ok">${icon("check")}${nOf(r)}</i>${r.weekMode ? "" : `<i class="ko">${icon("x")}${fOf(r)}</i>`}</span></div>
      ${deltaHtml(r.delta)}
    </li>`).join("");

  document.querySelector("#view-ranking").innerHTML = `
    ${vhead("Ranking", icon("trophy", "gold"))}
    <div class="seg filters" role="tablist">${RANK_FILTERS.map((f) => `<button role="tab" class="${state.rankFilter === f.key ? "active" : ""}" data-rank="${f.key}">${f.label}</button>`).join("")}</div>
    ${podiumHtml}
    <ol class="ranking">${list}</ol>
    ${general && state.stats.dinnerWho.length && state.stats.dinnerWho.length < rows.length ? `<button class="card wg-end bad" style="margin-top:14px" data-go="seasons"><span class="tile-ic">${icon("skull")}</span><span><b>Fucking Loser máximo${todayStr() > CONFIG.SEASON_END ? "" : ", de momento"}</b><small>${esc(joinNames(state.stats.dinnerWho))}. ${todayStr() > CONFIG.SEASON_END ? (state.stats.dinnerWho.length > 1 ? "Pagan" : "Paga") : state.stats.dinnerWho.length > 1 ? "Pagarían" : "Pagaría"} ${state.stats.dinnerWho.length > 2 ? "la cena" : "la mitad de la cena"} de Navidad.</small></span>${icon("chevron")}</button>` : ""}
    ${fakes.length ? `<p class="muted xs">👑 La corona de ${esc(joinNames(fakes))} es de pega: la ha comprado en la tienda.</p>` : ""}
    <p class="muted xs rank-note">${esc(note)} ${official ? `Ordenado por asistencias; si empatan, menos faltas; si siguen igual, comparten puesto. Cada semana cerrada por debajo de ${GOAL} suma faltas.` : general ? "Quien más faltas tenga de media al acabar las tres paga la mitad de la cena de Navidad." : "Los títulos se reparten con la de Temporada."}</p>
    <div class="card awards"><div class="card-h"><h2>${icon("star", "gold")} Premios especiales</h2><span class="muted xs">${state.stats.preseason ? "" : esc(seasonName(state.stats.season))}</span></div>
      <div class="award-grid">${awards.map((a) => `
        <div class="award ${a.key}"><div class="a-emoji">${a.emoji}</div><div class="a-name">${esc(a.name)}</div>
          <div class="a-who">${a.who.length ? esc(a.label || joinNames(a.who)) : '<span class="muted">Sin dueño</span>'}</div>
          ${a.who.length ? `<div class="a-unit">${esc(a.unit(byName[a.who[0]]))}</div>` : ""}
        </div>`).join("")}</div>
      <details class="award-help"><summary>¿Cómo se gana cada premio?</summary>${awards.map((a) => `<p><b>${a.emoji} ${esc(a.name)}:</b> ${esc(a.desc)}</p>`).join("")}</details>
    </div>`;
}

// Puestos ganados/perdidos en la clasificación oficial (para Inicio)
export function rankDelta(name) {
  const r = rankingFor("season").rows.find((x) => x.name === name);
  return r?.delta || 0;
}

/* ---------------- Perfil personal ---------------- */
// Botón del toque 🛋️: solo si lleva 3 días o más sin fichar (o nunca ha fichado)
function nudgeBtn(name) {
  const idle = idleDays(name);
  if (idle !== null && idle < NUDGE_MIN_DAYS) return "";
  const away = awayOn(name, todayStr());
  if (away) return `<div class="nudge-box done"><span class="muted xs">${away.kind === "lesion" ? "Lesión" : "Vacaciones"} hasta el ${esc(shortDay(away.day_end))}: no se le puede dar un toque.</span></div>`;
  if (state.stats.byName[name].justified.has(todayStr())) return '<div class="nudge-box done"><span class="muted xs">Hoy tiene el día justificado: no se le puede dar un toque.</span></div>';
  const why = idle === null ? "Aún no ha entrenado nunca" : `Lleva ${idle} días sin ir`;
  if (nudgedToday(state.me, name)) return `<div class="nudge-box done"><button class="btn ghost sm" disabled>${icon("sofa")} Toque dado hoy</button><span class="muted xs">${why}. Mañana puedes volver a dárselo.</span></div>`;
  return `<div class="nudge-box"><button class="btn nudge sm" data-nudge="${esc(name)}">${icon("sofa")} Dar un toque</button><span class="muted xs">${why}. Saldrá en el chat.</span></div>`;
}

// Con quién entrena más
function matesCard(name) {
  const list = state.stats.pairs.filter((p) => p.a === name || p.b === name).map((p) => ({ who: p.a === name ? p.b : p.a, n: p.n }));
  return list.length ? `<div class="card"><div class="card-h"><h2>Con quién entrena más</h2></div>
    ${list.map((m) => `<div class="fm-row" data-profile="${esc(m.who)}">${avatar(m.who, 32)}<div><b>${esc(m.who)}</b></div><span class="fm-n">${plural(m.n, "día", "días")}</span></div>`).join("")}</div>` : "";
}

export function renderProfile() {
  const name = state.profileName || state.me;
  const s = state.stats.byName[name];
  const el = document.querySelector("#view-profile");
  if (!s) { el.innerHTML = vhead("Perfil", "", true); return; }
  const mine = name === state.me;
  const today = todayStr();
  const lastYm = today.slice(0, 7);
  const firstYm = addMonths(lastYm, -5);
  const months = monthlyCounts(name, firstYm, lastYm);
  const bestMonth = [...months].filter((m) => m.ym < lastYm).sort((a, b) => b.n - a.n)[0];
  const medals = medalsFor(name);
  const won = medals.filter((m) => m.done);
  const photos = state.checkins.filter((c) => c.player === name).sort((a, b) => b.day.localeCompare(a.day));
  const isRey = state.stats.reyWho.includes(name), isLoser = state.stats.loserWho.includes(name);
  const weeks = s.weeks.slice().reverse().slice(0, 26);
  const activity = [
    ...state.checkins.filter((c) => c.player === name).map((c) => ({ day: c.day, text: "✅ Asistencia" })),
    ...state.trials.filter((t) => t.player === name && trialVerdict(t).status === "guilty").map((t) => ({ day: t.day, text: "⚖️ Entreno anulado en juicio" })),
    ...state.excuses.filter((e) => e.player === name).map((e) => {
      const st = verdict(e).status;
      return { day: e.day, text: `⚖️ ${st === "rejected" ? "Excusa rechazada 👻" : st === "pending" ? "Excusa en juicio" : "Justificada"}${excuseLabel(e) ? ` · ${excuseLabel(e)}${e.day_end ? ` hasta el ${shortDay(e.day_end)}` : ""}` : ""}: ${e.reason}` };
    }),
    ...state.plans.filter((p) => p.player === name && p.cancelled_at && !s.days.has(p.day)).map((p) => ({ day: p.day, text: "👻 Se bajó del plan el mismo día" })),
  ].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 40);

  el.innerHTML = `
    ${vhead("", "", true, mine ? `<button class="icon-btn" data-go="settings" aria-label="Configuración">${icon("gear")}</button>` : "")}
    <div class="prof-hero ${isRey ? "rey" : ""} ${isLoser ? "loser" : ""}">
      <div class="prof-av" ${mine ? "data-edit-avatar role=\"button\" aria-label=\"Cambiar avatar\"" : ""}>${avatar(name, 112)}${mine ? '<span class="prof-edit">✏️</span>' : ""}${isRey ? '<span class="prof-crown">👑</span>' : isLoser ? '<span class="prof-crown">💀</span>' : ""}</div>
      <h1 class="prof-name">${esc(name)}</h1>${moteOf(name) ? `<div class="mote">«${esc(moteOf(name))}»</div>` : ""}
      <div class="prof-sub"><span class="title-pill ${isLoser ? "red" : isRey ? "gold" : ""}">${esc(s.title)}</span><span class="prof-pos">${s.pos}.º en el ranking</span>${betTitles(name).map((t) => `<span class="title-pill">${esc(t)}</span>`).join("")}</div>
      ${s.badges.length ? `<div class="prof-badges">${s.badges.join(" ")}</div>` : ""}
      ${mine ? "" : nudgeBtn(name)}
      <div class="prof-btns">${mine ? `<button class="btn ghost sm" data-edit-avatar>${icon("userpen")} Cambiar avatar</button>` : ""}<button class="btn ghost sm" data-card="${esc(name)}" data-now>${icon("idcard")} Ver ${mine ? "mi" : "su"} cromo</button></div>
    </div>
    <div class="kpi3">
      <div class="kpi">${icon("dumbbell", "green")}<span>Entrenamientos</span><b>${s.attendance}</b></div>
      <div class="kpi">${icon("x", "red")}<span>Faltas</span><b>${s.sea.faltas}</b></div>
      <div class="kpi"><span class="pct-ic">%</span><span>Cumplimiento</span><b>${s.sea.pct === null ? "–" : s.sea.pct + "%"}</b></div>
    </div>
    ${state.stats.preseason ? "" : `<p class="muted xs center">${esc(seasonName(state.stats.season))}.${state.stats.season.n > 1 ? ` En todo el año, ${plural(s.total, "entreno", "entrenos")} y ${plural(s.faltas, "falta", "faltas")}.` : ""}</p>`}
    <div class="kpi2">
      <div class="kpi row">🔥<div><span>Racha actual</span><b>${plural(s.streak, "semana", "semanas")}</b></div></div>
      <div class="kpi row">${icon("up", "green")}<div><span>Mejor mes</span><b>${bestMonth && bestMonth.n ? `${bestMonth.n} <small>${monthShort(bestMonth.ym)}</small>` : "–"}</b></div></div>
    </div>
    <div class="card"><div class="card-h"><h2>Evolución mensual</h2><span class="muted xs">entrenos/mes</span></div>
      ${barChart(months.map((m) => ({ label: monthShort(m.ym), value: m.n, hi: m.ym === lastYm, title: `${monthShort(m.ym)}: ${plural(m.n, "entreno", "entrenos")}` })), { goalLine: Math.round(GOAL * 4.3) })}
      <p class="muted xs">La línea marca el mínimo aproximado de un mes (${GOAL}/semana).</p></div>
    <div class="card"><div class="card-h"><h2>Medallas conseguidas (${won.length})</h2><button class="link" data-medals="${esc(name)}">Ver todas ${icon("chevron")}</button></div>
      ${won.length ? `<div class="medal-row">${won.map((m) => `<span title="${esc(m.name)}">${medalSvg(m, 52)}</span>`).join("")}</div>` : '<p class="muted small">Aún ninguna. El primer entreno ya da medalla 😉</p>'}</div>
    ${matesCard(name)}
    <div class="card"><div class="card-h"><h2>Últimos registros</h2><span class="muted xs">las fotos duran 24 h</span></div>
      ${photos.length ? `<div class="photo-strip">${photos.slice(0, 8).map((c) => `<button data-photo-id="${esc(c.id)}" class="${c.url ? "" : "no-photo"}">${c.url ? `<img src="${esc(c.url)}" alt="" loading="lazy">` : icon("check")}<span>${esc(shortDay(c.day))}</span></button>`).join("")}</div>` : '<p class="muted small">Ningún entreno todavía.</p>'}</div>
    <details class="card fold"><summary><h2>Semanas</h2>${icon("chevron")}</summary>
      ${weeks.length ? `<table class="weeks"><tr><th>Semana</th><th>Entrenos</th><th>Justif.</th><th>Faltas</th></tr>
        ${weeks.map((w) => `<tr><td>${esc(shortDay(w.w))}</td><td class="${w.missing ? "" : "ok"}">${w.n}/${w.goal}</td><td>${w.j || ""}</td><td class="${w.missing ? "bad" : ""}">${w.missing || ""}</td></tr>`).join("")}</table>`
        : '<p class="muted small">Aún no ha terminado ninguna semana de la temporada.</p>'}</details>
    <details class="card fold"><summary><h2>Historial de actividad</h2>${icon("chevron")}</summary>
      ${activity.length ? `<ul class="activity">${activity.map((a) => `<li><b>${esc(niceDay(a.day))}</b> · ${esc(a.text)}</li>`).join("")}</ul>` : '<p class="muted small">Sin actividad.</p>'}
      <div class="muted xs">Mejor racha: ${plural(s.bestStreak, "semana", "semanas")} · Espantadas 👻: ${s.cancels} · Ánimos dados: ${s.kudosGiven}</div></details>`;
}
