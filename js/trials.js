/* ------------------------------------------------------------------ */
/*  JUICIOS A FICHAJES: denunciar, votar y recurrir                     */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, app, APPEAL_MS } from "./state.js";
import { $, esc, niceDay, shortDay, whenFmt, toast, errText } from "./util.js";
import { icon } from "./icons.js";
import { openSheet, closeSheet } from "./ui.js";
import { withMates, trialVerdict, trialsToVote } from "./stats.js";
import { loadBets } from "./bets.js";

export const TRIAL_KINDS = { antigua: "La foto es antigua", sospechosa: "La foto es sospechosa", gym: "Eso no es el gym", otro: "Otro motivo" };
export const trialOf = (checkinId) => state.trials.find((t) => t.checkin_id === checkinId);
const reasonText = (t) => (t.kind === "otro" ? t.reason : TRIAL_KINDS[t.kind] + (t.reason ? `. ${t.reason}` : ""));
const canAppeal = (t, v) => v.status === "guilty" && !t.appeal_at && Date.now() < Date.parse(t.created_at) + APPEAL_MS;

// Se puede denunciar un fichaje ajeno mientras su foto dure 24 h y no haya pasado ya por un juicio
export const canReport = (c) => state.hasTrials && c.player !== state.me && !!c.url && Date.now() - Date.parse(c.created_at) < 86400000 && !trialOf(c.id);

export function openReport(id) {
  const c = state.allCheckins.find((x) => String(x.id) === String(id));
  if (!c) return;
  const old = c.photo_day && c.photo_day !== c.day;
  openSheet(`<form id="reportForm" data-id="${esc(c.id)}"><h2 class="sheet-title">Denunciar a ${esc(c.player)}</h2>
    <div class="rp-c"><img src="${esc(c.url)}" alt=""><p>Entreno del ${esc(niceDay(c.day))}.${old ? ` <b class="sv-old">La foto es del ${esc(shortDay(c.photo_day))}.</b>` : ""}</p></div>
    <div class="rp-k">${Object.entries(TRIAL_KINDS).map(([k, t], i) => `<label><input type="radio" name="rk" value="${k}" ${(old ? k === "antigua" : !i) ? "checked" : ""}><span>${t}</span></label>`).join("")}</div>
    <label class="field">Explícalo (opcional) <input id="reportText" maxlength="200" autocomplete="off" placeholder="Ej: lleva la misma camiseta que el jueves"></label>
    ${c.day >= CONFIG.SEASON_START ? '<p class="rp-warn">Si sale inocente, le pagas <b>100 brocoins</b>, o los que tengas.</p>' : ""}
    <div class="row"><button type="button" class="btn ghost" data-close-sheet>Cancelar</button><button class="btn danger">Denunciar</button></div>
    <p class="error" id="reportError"></p></form>`, "tall");
}

export async function submitReport(e) {
  e.preventDefault();
  const f = e.target, btn = f.querySelector(".btn.danger");
  btn.disabled = true;
  try {
    await state.backend.openTrial(state.me, state.token, f.dataset.id, f.querySelector("[name=rk]:checked").value, $("#reportText").value.trim());
    closeSheet();
    await app.refresh();
    toast("Denuncia presentada. Que decida el jurado", "good");
  } catch (err) {
    if (err.auth) return app.fail(err);
    $("#reportError").textContent = errText(err);
    btn.disabled = false;
  }
}

/* ---------------- Tarjeta en el chat ---------------- */
export function trialCard(t) {
  const v = trialVerdict(t);
  const accused = t.player === state.me, accuser = t.accuser === state.me;
  const c = state.allCheckins.find((x) => x.id === t.checkin_id);
  const my = [...v.cur.guilty, ...v.cur.innocent].find((x) => x.voter === state.me);
  const names = (a) => (a.length ? ` <span>(${esc(a.map((x) => x.voter).join(", "))})</span>` : "");
  const st = {
    pending: `${v.round === 2 ? "Recurso en votación" : "En votación"} hasta ${whenFmt(v.cur.endsAt)} · deciden ${v.cur.need} votos`,
    guilty: v.round === 2 ? "Culpable en el recurso: el entreno no cuenta" : `Culpable: el entreno no cuenta${accused && canAppeal(t, v) ? ". Te queda el recurso" : ""}`,
    innocent: `Inocente: el entreno cuenta${t.day < CONFIG.SEASON_START ? "" : (t.fee ?? 100) >= 100 ? `. ${t.accuser} le paga 100 brocoins` : `. ${t.accuser} ${t.fee ? `solo tenía ${t.fee} brocoins` : "no tenía ni un brocoin"}: ${t.fee ? "el resto lo" : "los 100 los"} pone la casa`}`,
  }[v.status];
  let act = "";
  if (v.status === "pending" && !accused && !accuser) {
    act = my ? `<div class="j-voted">Has votado: ${my.guilty ? "culpable" : "inocente"}</div>`
      : `<div class="j-actions"><button class="btn ghost yes" data-tvote="${esc(t.id)}" data-guilty="0">Inocente</button><button class="btn ghost no" data-tvote="${esc(t.id)}" data-guilty="1">Culpable</button></div><div class="muted small j-hint">El voto es definitivo: piénsalo bien.</div>`;
  } else if (accuser && v.status === "pending" && v.round === 1 && !v.cur.guilty.length && !v.cur.innocent.length) {
    act = `<div class="j-actions"><button class="btn ghost" data-tdel="${esc(t.id)}">Retirar denuncia</button></div>`;
  } else if (accused && canAppeal(t, v)) {
    act = state.appealOpen === t.id
      ? `<form class="j-form" data-trial data-jappeal-form="${esc(t.id)}"><textarea maxlength="500" placeholder="Tu alegato final para convencer al jurado…"></textarea><div class="j-actions"><button type="button" class="btn ghost" data-jappeal-cancel>Cancelar</button><button class="btn primary">Presentar recurso</button></div></form>`
      : `<div class="j-actions"><button class="btn primary" data-jappeal="${esc(t.id)}">Recurrir</button></div>`;
  }
  return `<div class="juicio trial ${v.status === "guilty" ? "rejected" : v.status === "innocent" ? "accepted" : "pending"}" id="juicio-${esc(t.id)}">
    <div class="j-head">${icon("gavel")} <span><b>${esc(t.accuser)}</b> denuncia a <b>${esc(t.player)}</b> · entreno del ${esc(niceDay(t.day))}</span></div>
    <div class="tr-b">${c?.url ? `<img src="${esc(c.url)}" alt="Foto del entreno" data-photo="${esc(c.url)}" data-photo-info="${esc(`${t.player} · ${niceDay(t.day)}`)}">` : ""}<div><div class="j-reason">“${esc(reasonText(t))}”</div>${c?.photo_day && c.photo_day !== c.day ? `<div class="sv-old small">La foto es del ${esc(shortDay(c.photo_day))}</div>` : ""}${c?.mates?.length ? `<div class="muted small">Dice que fue${esc(withMates(c))}</div>` : ""}</div></div>
    ${t.appeal ? `<div class="j-appeal"><b>Recurso:</b> “${esc(t.appeal)}”<div class="muted small">1ª votación: ${v.r1.guilty.length} culpable · ${v.r1.innocent.length} inocente</div></div>` : ""}
    <div class="j-votes">Inocente ${v.cur.innocent.length}${names(v.cur.innocent)} · Culpable ${v.cur.guilty.length}${names(v.cur.guilty)}</div>
    <div class="j-status ${v.status === "guilty" ? "rejected" : v.status === "innocent" ? "accepted" : "pending"}">${esc(st)}</div>${act}</div>`;
}

export const trialInChat = (t, from) => {
  const v = trialVerdict(t);
  return (t.appeal_at || t.created_at) >= from || v.status === "pending" || (t.player === state.me && canAppeal(t, v));
};

// Avisos de Inicio: votar, estás acusado o puedes recurrir
export function trialAlerts() {
  const out = trialsToVote().map((t) => ({ id: t.id, cls: "", text: `<b>${esc(t.accuser)} denuncia a ${esc(t.player)}</b> por el entreno del ${esc(niceDay(t.day))}. Falta tu voto.`, btn: "Votar" }));
  for (const t of state.trials.filter((x) => x.player === state.me)) {
    const v = trialVerdict(t);
    if (v.status === "pending") out.push({ id: t.id, cls: "mine", text: `<b>${v.round === 2 ? "Tu recurso está en votación" : `${esc(t.accuser)} te ha denunciado`}</b> (entreno del ${esc(niceDay(t.day))}). Culpable ${v.cur.guilty.length} · inocente ${v.cur.innocent.length}`, btn: "Ver" });
    else if (canAppeal(t, v)) out.push({ id: t.id, cls: "bad", text: `<b>Te han declarado culpable.</b> Tu entreno del ${esc(niceDay(t.day))} no cuenta, pero puedes recurrir.`, btn: "Recurrir" });
  }
  return out;
}

export async function onTrialClick(t) {
  const vote = t.closest("[data-tvote]"), del = t.closest("[data-tdel]"), b = vote || del;
  if (!b) return false;
  b.disabled = true;
  try {
    if (vote) await state.backend.voteTrial(state.me, state.token, vote.dataset.tvote, vote.dataset.guilty === "1");
    else await state.backend.deleteTrial(state.me, state.token, del.dataset.tdel);
    await app.refresh();
    if (vote && trialVerdict(state.trials.find((x) => x.id === vote.dataset.tvote)).status === "innocent") loadBets(true); // cambian los brocoins
    toast(vote ? `Has votado: ${vote.dataset.guilty === "1" ? "culpable" : "inocente"}` : "Denuncia retirada");
  } catch (err) { app.fail(err); b.disabled = false; }
  return true;
}
