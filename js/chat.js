/* ------------------------------------------------------------------ */
/*  CHAT: mensajes, respuestas, fijados, reacciones, juicios y eventos  */
/* ------------------------------------------------------------------ */
import { effectOn, state, app, APPEAL_MS, REACTIONS, DEMO, KEYS } from "./state.js";
import { $, esc, todayStr, dayOfTs, niceDay, shortDay, timeFmt, whenFmt, compressImage, toast, addDays, keepDrafts, errText, isNews } from "./util.js";
import { icon } from "./icons.js";
import { avatar, mascot } from "./ui.js";
import { withMates, verdict, excuseWhat, canAppealExcuse, juiciosToVote, trialsToVote, medalsFor, SUMMARY_TAG } from "./stats.js";
import { trialCard, trialInChat, onTrialClick } from "./trials.js";
import { BETS_TAG, moteOf } from "./bets.js";

export function juicioCard(e) {
  const v = verdict(e);
  const mine = e.player === state.me;
  const myVote = v.cur.yes.some((x) => x.voter === state.me) ? "yes" : v.cur.no.some((x) => x.voter === state.me) ? "no" : "";
  const names = (arr) => arr.map((x) => x.voter).join(", ");
  const statusText = {
    pending: `⏳ ${v.round === 2 ? "Recurso en votación" : "En votación"} hasta ${whenFmt(v.cur.endsAt)} · deciden ${v.cur.need} votos`,
    accepted: v.round === 2 ? `✅ Aceptada en el recurso: ${e.day_end ? "esos días bajan el mínimo" : "no cuenta como falta"}` : `✅ Aceptada: ${e.day_end ? "esos días bajan el mínimo" : "no cuenta como falta"}`,
    rejected: v.round === 2 ? `❌ Rechazada en el recurso: ${e.day_end ? "esos días cuentan como siempre" : `ese día no baja ${mine ? "tu" : "su"} mínimo`}` : `❌ Rechazada: ${e.day_end ? "esos días cuentan como siempre" : `ese día no baja ${mine ? "tu" : "su"} mínimo`}${!canAppealExcuse(e, v) ? "" : mine ? `. Puedes recurrir hasta ${whenFmt(Date.parse(e.created_at) + APPEAL_MS)}` : ". Puede recurrir"}`,
  }[v.status];
  let actions = "";
  if (!mine && myVote) {
    actions = `<div class="j-voted ${myVote}">🗳️ Has votado: ${myVote === "yes" ? "✅ Aceptar" : "❌ Rechazar"}</div>`;
  } else if (!mine && !v.cur.closed && v.status === "pending") {
    actions = `<div class="j-actions">
      <button class="btn ghost yes" data-jvote="${esc(e.id)}" data-accept="1">${icon("check")} Aceptar</button>
      <button class="btn ghost no" data-jvote="${esc(e.id)}" data-accept="0">${icon("x")} Rechazar</button></div>
      <div class="muted small j-hint">El voto es definitivo: piénsalo bien.</div>`;
  } else if (mine && canAppealExcuse(e, v)) {
    actions = state.appealOpen === e.id
      ? `<form class="j-form" data-jappeal-form="${esc(e.id)}"><textarea maxlength="500" placeholder="Tu alegato final para convencer al jurado…"></textarea>
          <div class="j-actions"><button type="button" class="btn ghost" data-jappeal-cancel>Cancelar</button><button class="btn primary">Presentar recurso</button></div></form>`
      : `<div class="j-actions"><button class="btn primary" data-jappeal="${esc(e.id)}">${icon("megaphone")} Último recurso</button></div>`;
  } else if (mine && v.round === 1 && v.status === "pending" && !v.cur.yes.length && !v.cur.no.length) {
    actions = `<div class="j-actions"><button class="btn ghost" data-jdel="${esc(e.id)}">Retirar justificación</button></div>`;
  }
  return `<div class="juicio ${v.status}" id="juicio-${esc(e.id)}">
    <div class="j-head">${icon("gavel")} <span>Juicio · <b>${esc(e.player)}</b> · ${esc(excuseWhat(e).replace(/^las? /, ""))}</span></div>
    <div class="j-reason">“${esc(e.reason)}”</div>
    ${e.appeal ? `<div class="j-appeal">🗣️ <b>Recurso:</b> “${esc(e.appeal)}”${v.r1 ? `<div class="muted small">1ª votación: ✅ ${v.r1.yes.length} · ❌ ${v.r1.no.length}</div>` : ""}</div>` : ""}
    <div class="j-votes">✅ ${v.cur.yes.length}${v.cur.yes.length ? ` <span>(${esc(names(v.cur.yes))})</span>` : ""} · ❌ ${v.cur.no.length}${v.cur.no.length ? ` <span>(${esc(names(v.cur.no))})</span>` : ""}</div>
    <div class="j-status ${v.status}">${esc(statusText)}</div>
    ${actions}
  </div>`;
}

const msgById = (id) => state.messages.find((m) => m.id === id) || (state.pinnedMessage?.id === id ? state.pinnedMessage : null);
const snippet = (m) => (m ? (m.body ? m.body.slice(0, 90) : "📷 Foto") : "Mensaje antiguo");

export function renderChatHead() {
  const p = state.pinnedMessage, paid = state.shop?.orders.find((o) => o.kind === "fijar" && effectOn(o.target, "fijar") === o);
  $("#chatHead").innerHTML = `<h1><span class="h-ic">${icon("chat", "green")}</span>Chat</h1>
    ${paid ? `<div class="pinned paid">${avatar(paid.player, 30)}<div><b>${esc(paid.player)} ha pagado por esto</b><span>${esc(paid.body)}</span></div></div>` : ""}
    ${p ? `<button class="pinned" data-jump="${esc(p.id)}">${icon("pin", "gold")}<div><b>Mensaje fijado</b><span>${esc(p.player)}: ${esc(snippet(p))}</span></div>
      ${state.backend.v2 ? `<span class="icon-btn sm" data-unpin="${esc(p.id)}" role="button" aria-label="Quitar fijado">${icon("x")}</span>` : ""}</button>` : ""}`;
}

export function renderChat() {
  renderChatHead();
  let lastDay = null;
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const oldest = state.messages.length >= 300 ? state.messages[0].created_at : since;
  const from = oldest > since ? oldest : since;
  const medalEvents = [];
  for (const p of state.players) for (const m of medalsFor(p.name)) if (m.done && m.at && m.at >= from) medalEvents.push({ kind: "ev", created_at: m.at, cls: "medal", text: `🏅 ${p.name} ha desbloqueado «${m.name}»` });
  const events = [
    ...state.allCheckins.filter((c) => c.created_at >= from).map((c) => ({ kind: "ev", created_at: c.created_at, text: `💪 ${c.player} ha entrenado${withMates(c)}${c.day !== dayOfTs(c.created_at) ? " (ayer)" : ""}${c.photo_day && c.photo_day !== c.day ? ` · 📅 foto del ${shortDay(c.photo_day)}` : ""}`, cls: c.photo_day && c.photo_day !== c.day ? "suspect" : "", photoId: c.id })),
    ...medalEvents,
    ...state.trials.filter((t) => trialInChat(t, from)).map((t) => ({ kind: "trial", t, created_at: t.appeal_at || t.created_at })),
    ...state.excuses.map((e) => ({ kind: "juicio", e, created_at: e.appeal_at && e.appeal_at > e.created_at ? e.appeal_at : e.created_at }))
      .filter((x) => x.created_at >= from || verdict(x.e).status === "pending" || (x.e.player === state.me && canAppealExcuse(x.e))),
  ];
  const items = [...state.messages, ...events].sort((a, b) => a.created_at.localeCompare(b.created_at) || (a.cls === "medal") - (b.cls === "medal"));
  const v2 = state.backend.v2;
  let prevAuthor = null;
  const html = items.map((m) => {
    const d = dayOfTs(m.created_at);
    const sep = d !== lastDay ? `<div class="chat-day"><span>${esc(d === todayStr() ? "Hoy" : d === addDays(todayStr(), -1) ? "Ayer" : niceDay(d))}</span></div>` : "";
    if (sep) prevAuthor = null;
    lastDay = d;
    if (m.kind === "ev") { prevAuthor = null; return `${sep}<div class="chat-event ${m.cls || ""}" ${m.photoId ? `data-photo-id="${esc(m.photoId)}"` : ""}>${esc(m.text)} · ${esc(timeFmt.format(new Date(m.created_at)))}</div>`; }
    if (m.kind === "trial") { prevAuthor = null; return sep + trialCard(m.t); }
    if (m.kind === "juicio") { prevAuthor = null; return sep + juicioCard(m.e); }
    if (m.body && [SUMMARY_TAG, BETS_TAG, "⚔️ Duelos", "🎲 Semana loca"].some((t) => m.body.startsWith(t))) { prevAuthor = null; return `${sep}<div class="chat-summary"><div class="cs-h">${mascot(28)}<b>Team Brócoli</b><span>${esc(timeFmt.format(new Date(m.created_at)))}</span></div><div class="cs-body">${esc(m.body)}</div></div>`; }
    const mine = m.player === state.me;
    const cont = prevAuthor === m.player;
    prevAuthor = m.player;
    const reacts = state.reactions.filter((r) => r.message_id === m.id);
    const groups = REACTIONS.map((emo) => ({ emo, who: reacts.filter((r) => r.emoji === emo).map((r) => r.player) })).filter((g) => g.who.length);
    const reply = m.reply_to ? msgById(m.reply_to) : null;
    const open = state.reactOpen === m.id;
    return `${sep}<div class="msg-row ${mine ? "mine" : ""} ${cont ? "cont" : ""}">
      ${mine ? "" : `<span class="msg-av" data-profile="${esc(m.player)}">${cont ? "" : avatar(m.player, 32)}</span>`}
      <div class="msg ${m.pinned_at ? "is-pinned" : ""} ${open ? "open" : ""}" data-msg="${esc(m.id)}" id="msg-${esc(m.id)}">
        ${mine || cont ? "" : `<div class="m-who">${esc(m.player)}${moteOf(m.player) ? ` <i class="mote">«${esc(moteOf(m.player))}»</i>` : ""}</div>`}
        ${m.reply_to ? `<button class="m-quote" data-jump="${esc(m.reply_to)}"><b>${esc(reply?.player || "")}</b>${esc(snippet(reply))}</button>` : ""}
        ${m.url ? `<img class="m-photo" src="${esc(m.url)}" alt="Foto de ${esc(m.player)}" loading="lazy" data-photo="${esc(m.url)}" data-photo-info="${esc(m.player + " · " + niceDay(d))}">` : ""}
        ${m.body ? `<div class="m-body">${esc(m.body)}</div>` : ""}
        <div class="m-time">${m.pinned_at ? icon("pin") : ""}${esc(timeFmt.format(new Date(m.created_at)))}</div>
        ${groups.length ? `<div class="m-reacts">${groups.map((g) => `<button type="button" class="${g.who.includes(state.me) ? "mine" : ""}" data-react="${esc(m.id)}" data-emoji="${g.emo}" title="${esc(g.who.join(", "))}">${g.emo} ${g.who.length}</button>`).join("")}</div>` : ""}
      </div></div>
      ${open ? `<div class="m-actions ${mine ? "mine" : ""}"><div class="m-picker">${REACTIONS.map((emo) => `<button type="button" data-react="${esc(m.id)}" data-emoji="${emo}">${emo}</button>`).join("")}</div>
        ${v2 ? `<div class="m-acts"><button type="button" data-reply="${esc(m.id)}">${icon("reply")} Responder</button><button type="button" data-pin="${esc(m.id)}" data-on="${m.pinned_at ? "0" : "1"}">${icon("pin")} ${m.pinned_at ? "Desfijar" : "Fijar"}</button></div>` : ""}</div>` : ""}`;
  }).join("");
  const list = $("#chatList");
  keepDrafts(list, () => (list.innerHTML = items.length ? html : '<div class="empty-mascot"><img src="mascot.webp" alt=""></div><p class="muted center empty-chat">Nadie ha dicho nada aún. Empieza tú: ¿quién va hoy? 🥦</p>'));
  renderReplyBar();
  updateChatBadge();
}

export function unreadCount() {
  const seen = localStorage.getItem(KEYS.chatSeen) || "";
  if (state.view === "chat") return 0;
  return state.messages.filter((m) => isNews(m, state.me) && m.created_at > seen).length;
}

export function updateChatBadge() {
  const n = juiciosToVote().length + trialsToVote().length + unreadCount();
  const dot = document.querySelector("#chatDot");
  if (!dot) return;
  dot.textContent = n > 9 ? "9+" : String(n);
  dot.hidden = n === 0;
  if (state.view === "chat") markChatSeen();
}

export function markChatSeen() {
  const last = state.messages[state.messages.length - 1];
  if (last) localStorage.setItem(KEYS.chatSeen, last.created_at);
}

function renderReplyBar() {
  const bar = $("#chatReply");
  const m = state.replyTo ? msgById(state.replyTo) : null;
  bar.hidden = !m;
  if (m) bar.innerHTML = `${icon("reply", "green")}<div><b>Respondiendo a ${esc(m.player)}</b><span>${esc(snippet(m))}</span></div><button type="button" class="icon-btn sm" data-reply-x aria-label="Cancelar">${icon("x")}</button>`;
}

export function scrollChatBottom() { window.scrollTo(0, document.body.scrollHeight); }

function jumpTo(id) {
  const el = document.getElementById("msg-" + id);
  if (!el) return toast("Ese mensaje es muy antiguo para mostrarlo aquí");
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 1600);
}

export async function onChatClick(e) {
  const t = e.target;
  const photo = t.closest("[data-photo]");
  if (photo) return app.openPhotoUrl(photo.dataset.photo, photo.dataset.photoInfo);
  const unpin = t.closest("[data-unpin]");
  if (unpin) { e.stopPropagation(); return pinMsg(Number(unpin.dataset.unpin), false); }
  const jump = t.closest("[data-jump]");
  if (jump) return jumpTo(jump.dataset.jump);
  const replyX = t.closest("[data-reply-x]");
  if (replyX) { state.replyTo = null; return renderReplyBar(); }
  const reply = t.closest("[data-reply]");
  if (reply) { state.replyTo = Number(reply.dataset.reply); state.reactOpen = null; renderChat(); $("#chatInput").focus(); return; }
  const pin = t.closest("[data-pin]");
  if (pin) { state.reactOpen = null; return pinMsg(Number(pin.dataset.pin), pin.dataset.on === "1"); }
  const r = t.closest("[data-react]");
  if (r) {
    const id = isNaN(Number(r.dataset.react)) ? r.dataset.react : Number(r.dataset.react);
    const on = !state.reactions.some((x) => x.message_id === id && x.player === state.me && x.emoji === r.dataset.emoji);
    state.reactOpen = null;
    try { await state.backend.reactMessage(state.me, state.token, id, r.dataset.emoji, on); await refreshChat(true, { msgs: false }); }
    catch (err) { app.fail(err); }
    return;
  }
  if (await onTrialClick(t)) return;
  if (await onJuicioClick(e)) return;
  const m = t.closest("[data-msg]");
  if (m && !t.closest("button, textarea, input, form, a")) {
    const id = isNaN(Number(m.dataset.msg)) ? m.dataset.msg : Number(m.dataset.msg);
    state.reactOpen = state.reactOpen === id ? null : id;
    renderChat();
  } else if (state.reactOpen && !t.closest(".m-actions")) {
    state.reactOpen = null;
    renderChat();
  }
}

async function pinMsg(id, on) {
  try {
    await state.backend.pinMessage(state.me, state.token, id, on);
    await refreshChat(true, { reacts: false });
    toast(on ? "Mensaje fijado 📌" : "Mensaje desfijado");
  } catch (err) { app.fail(err); }
}

export async function sendChat(e) {
  e.preventDefault();
  const input = $("#chatInput");
  const typed = input.value, body = typed.trim();
  if (!body && !state.chatPhoto) return;
  $("#chatSend").disabled = true;
  try {
    await state.backend.sendMessage(state.me, state.token, body, state.chatPhoto, state.replyTo);
    // Lo que se haya escrito mientras se enviaba se queda
    input.value = input.value.startsWith(typed) ? input.value.slice(typed.length).trimStart() : input.value;
    state.replyTo = null;
    clearChatPhoto();
    await refreshChat(true, { reacts: false });
    scrollChatBottom();
  } catch (err) {
    app.fail(err);
  } finally {
    $("#chatSend").disabled = false;
  }
}

export async function onChatPhoto(file) {
  try {
    state.chatPhoto = await compressImage(file, DEMO ? 800 : 1200);
    $("#chatPreviewImg").src = URL.createObjectURL(state.chatPhoto);
    $("#chatPreview").hidden = false;
    $("#chatInput").focus();
  } catch (err) { toast(errText(err)); }
}

export function clearChatPhoto() {
  state.chatPhoto = null;
  $("#chatPhoto").value = "";
  $("#chatPreview").hidden = true;
}

// Cada parte lleva su turno: si llega tarde una respuesta antigua, no pisa a la nueva
const turn = { chat: 0, game: 0 };
export async function refreshChat(force = false, { msgs = true, reacts = true, game = false } = {}) {
  const chat = msgs || reacts;
  const t = { chat: chat && ++turn.chat, game: game && ++turn.game };
  const [c, g] = await Promise.all([chat ? state.backend.loadMessages({ msgs, reacts }) : null, game ? state.backend.loadGame() : null]);
  if (!state.me) return;
  // Alguien se ha cambiado el nombre: hay que recargar también los jugadores
  const known = new Set(state.players.map((p) => p.name));
  if ([...(c?.messages || []), ...(g?.allCheckins || [])].some((x) => !known.has(x.player))) return app.refresh();
  const newChat = c && t.chat === turn.chat, newGame = g && t.game === turn.game;
  if (!newChat && !newGame) return;
  const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
  if (newGame) Object.assign(state, g);
  const { messages, messageCounts, reactions, pinnedMessage } = newChat ? c : state;
  const changed = force || messages.length !== state.messages.length || messages.at(-1)?.id !== state.messages.at(-1)?.id
    || reactions.length !== state.reactions.length || (pinnedMessage?.id ?? null) !== (state.pinnedMessage?.id ?? null);
  const had = new Set(state.messages.map((m) => m.id)), prank = messages.some((m) => /^(😈 (Maldad|Reto)|⚔️ Duelo|🎲 Semana loca)/u.test(m.body || "") && !had.has(m.id));
  Object.assign(state, { messages, messageCounts, reactions, pinnedMessage });
  if (messages.some((m) => (m.body || "").startsWith("🍽️ Cena de Navidad") && !had.has(m.id))) app.refresh?.().catch((err) => console.warn("cena", err));
  if (prank) app.refreshShop?.(); // que se vea al momento
  if (changed) {
    app.renderAll();
    if (state.view === "chat" && nearBottom) scrollChatBottom();
  }
}

export function gotoJuicio(id) {
  app.go("chat");
  requestAnimationFrame(() => {
    const el = document.getElementById("juicio-" + id);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1600);
  });
}

// Devuelve true si el clic era de un juicio
async function onJuicioClick(e) {
  const vote = e.target.closest("[data-jvote]");
  const appeal = e.target.closest("[data-jappeal]");
  const cancel = e.target.closest("[data-jappeal-cancel]");
  const del = e.target.closest("[data-jdel]");
  if (cancel) { state.appealOpen = null; app.renderAll(); return true; }
  if (appeal) { state.appealOpen = appeal.dataset.jappeal; app.renderAll(); return true; }
  if (!vote && !del) return false;
  const b = vote || del;
  b.disabled = true;
  try {
    if (vote) await state.backend.voteExcuse(state.me, state.token, vote.dataset.jvote, vote.dataset.accept === "1");
    else await state.backend.deleteExcuse(state.me, state.token, del.dataset.jdel);
    await app.refresh();
    if (vote) toast(vote.dataset.accept === "1" ? "Voto registrado: ✅ aceptada" : "Voto registrado: ❌ rechazada");
  } catch (err) {
    app.fail(err);
    b.disabled = false;
  }
  return true;
}

export async function onJuicioSubmit(e) {
  const form = e.target.closest("[data-jappeal-form]");
  if (!form) return;
  e.preventDefault();
  const btn = form.querySelector(".btn.primary");
  btn.disabled = true;
  try {
    await state.backend[form.dataset.trial === undefined ? "appealExcuse" : "appealTrial"](state.me, state.token, form.dataset.jappealForm, form.querySelector("textarea").value);
    state.appealOpen = null;
    await app.refresh();
    toast("Recurso presentado. Que el jurado se apiade de ti 🙏");
  } catch (err) {
    app.fail(err);
    btn.disabled = false;
  }
}
