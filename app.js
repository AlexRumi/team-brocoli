/* ================================================================== */
/*  TEAM BRÓCOLI · v2                                                   */
/*  Arranque, navegación, sesión y eventos. La lógica de cada pantalla  */
/*  está en la carpeta js/.                                             */
/* ================================================================== */
import { CONFIG } from "./config.js";
import { state, app, DEMO, KEYS } from "./js/state.js";
import { $, esc, toast, keepDrafts, isOffline, errText } from "./js/util.js";
import { icon } from "./js/icons.js";
import { makeSupabaseBackend, makeDemoBackend } from "./js/backend.js";
import { computeStats, medalsFor, weeklySummary, summaryText } from "./js/stats.js";
import { avatar, mascot, openSheet, closeSheet } from "./js/ui.js";
import { openCourt, SUMMARY_SEEN, renderHome, openBell, openCheckin, onPhotoChosen, updatePhotoWarn, submitCheckin, openExcuse, submitExcuse, onPlanClick, openPlanSheet, onNudge, onTag, onPushAsk, togglePreseason, buildNews } from "./js/home.js";
import { renderRanking, renderProfile, rankDelta } from "./js/ranking.js";
import { renderChat, onChatClick, sendChat, onChatPhoto, clearChatPhoto, refreshChat, gotoJuicio, onJuicioSubmit, markChatSeen, updateChatBadge, scrollChatBottom } from "./js/chat.js";
import { openLightbox, openPhotoUrl, closeLightbox, lbStep, toggleKudos, deleteFromLightbox, bindSwipe } from "./js/gallery.js";
import {
  openRename, submitRename, submitInvite, uninvite, resetPin, renderMore, renderAchievements, openMedal, renderStats, renderChallenges, openNewChallenge, onChallengeKind, applyTemplate, submitChallenge,
  deleteChallenge, renderHeatmap, openWrapped, wrStep, closeWrapped, renderRules, renderSettings, copyLink, downloadBackup, downloadReminder, onAvatarChosen, openAvatarEditor, avatarEditorPick, saveAvatarStyle,
} from "./js/more.js";
import { openStories, closeStories, storiesOpen, step as storyStep, pickStories, sendStories } from "./js/stories.js";
import { renderCourt } from "./js/court.js";
import { openReport, submitReport } from "./js/trials.js";
import { renderBets, loadBets, clearBets, onBetsClick, slipWin, submitPower } from "./js/bets.js";
import { pickPhoto, askFrom, photoPickOpen, closePhotoPick } from "./js/photo.js";
import { futWin } from "./js/futures.js";
import { renderSeasons, onSeasonClick } from "./js/seasons.js";
import { renderFame, renderDinner, onBill, openDinnerDate, saveDinner } from "./js/fame.js";
import { openMine, showPre, forgetPacks, renamePacks, renderCards, onCardClick } from "./js/cards.js";
import { renderDuels, renderCrazy, onDuelClick, onDuelInput, submitDuel } from "./js/duels.js";
import { renderShop, onShopClick, submitShop, onShopInput, setShop } from "./js/shop.js";
import { renderMuseum, onMuseumClick } from "./js/museum.js";
import { faceOpen, closeFace, askFace } from "./js/face.js";
import { packOpen, closePack } from "./js/pack.js";
import { renderPress, onCoverClick, maybeCover, coverOpen, closeCover } from "./js/cover.js";
import { noteError, onBugClick, onBugShot, submitBug, submitIdea, loadBugsAdmin, clearBugs } from "./js/bugs.js";
import { startLive, stopLive } from "./js/live.js";
import { setPushOn, setPushPref, refreshPush, testPush, clearPushLocal, renamePushLocal } from "./js/push.js";

/* ------------------------------------------------------------------ */
/*  Navegación                                                          */
/* ------------------------------------------------------------------ */
const TABS = [
  { view: "home", ic: "home", label: "Inicio" },
  { view: "ranking", ic: "trophy", label: "Ranking" },
  { view: "chat", ic: "chat", label: "Chat" },
  { view: "bets", ic: "ticket", label: "Apuestas" },
  { view: "more", ic: "more", label: "Más" },
];
const SUB_OF = { achievements: "more", stats: "more", challenges: "more", court: "more", fame: "more", seasons: "more", dinner: "more", press: "more", cards: "more", shop: "more", duels: "more", crazy: "more", museum: "more", heatmap: "more", rules: "more", settings: "more" };
const RENDER = {
  home: renderHome, ranking: renderRanking, profile: renderProfile, chat: renderChat, bets: renderBets, more: renderMore,
  achievements: renderAchievements, stats: renderStats, challenges: renderChallenges, court: renderCourt, fame: renderFame, seasons: renderSeasons, dinner: renderDinner, press: renderPress, cards: renderCards, shop: renderShop, duels: renderDuels, crazy: renderCrazy, museum: renderMuseum, heatmap: renderHeatmap, rules: renderRules, settings: renderSettings,
};
const stack = [];
// Apartados que no están en index.html
for (const v of ["fame", "seasons", "dinner", "press", "cards", "museum", "shop", "duels", "crazy"]) $("#app").insertAdjacentHTML("beforeend", `<section id="view-${v}" class="view" hidden></section>`);
let curTab = "home";

function renderView(name) {
  if (!state.stats || name === "login") return;
  RENDER[name]?.();
}

function show(name) {
  hideSplash();
  state.view = name;
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== `view-${name}`));
  if (TABS.some((t) => t.view === name)) curTab = name;
  else if (SUB_OF[name]) curTab = SUB_OF[name];
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === curTab));
  document.body.dataset.view = name;
}

// Pestañas: borran el historial. Subpantallas (perfil, logros…): se apilan.
function go(name, { push = true } = {}) {
  const isTab = TABS.some((t) => t.view === name);
  if (isTab) stack.length = 0;
  else if (push && state.view !== name) stack.push(state.view);
  renderView(name);
  show(name);
  if (name === "chat") { markChatSeen(); updateChatBadge(); requestAnimationFrame(scrollChatBottom); }
  else window.scrollTo(0, 0);
}

function back() {
  const prev = stack.pop() || curTab || "home";
  renderView(prev);
  show(prev);
  window.scrollTo(0, 0);
}

/* ---------------- Botón "atrás" del móvil ---------------- */
// Un paso atrás dentro de la app: cierra lo que esté abierto, vuelve de la subpantalla o va a Inicio
function appBack() {
  if (photoPickOpen()) return closePhotoPick();
  if (storiesOpen()) return closeStories();
  if (faceOpen()) return closeFace();
  if (packOpen()) return closePack();
  if (coverOpen()) return closeCover();
  if (!$("#lightbox").hidden) return closeLightbox();
  if (!$("#medalPop").hidden) return ($("#medalPop").hidden = true);
  if (!$("#sheet").hidden) return closeSheet();
  if (!$("#wrapped").hidden) return closeWrapped();
  if (!state.me) return;
  if (stack.length) return back();
  if (state.view !== "home") go("home");
}
const somethingOpen = () => photoPickOpen() || storiesOpen() || packOpen() || faceOpen() || ["#lightbox", "#sheet", "#wrapped", "#medalPop"].some((s) => !$(s).hidden);
// El móvil cierra la app cuando no quedan pasos en el historial, así que se guardan unos cuantos de
// reserva y se reponen con cada toque (Chrome ignora los que se añaden sin que el usuario toque nada).
// En una pestaña normal del navegador solo se guardan los justos, para no atrapar a nadie.
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
function keepSteps() {
  const open = photoPickOpen() || storiesOpen() || coverOpen() || packOpen() || faceOpen() || ["#lightbox", "#sheet", "#wrapped"].some((s) => !$(s).hidden);
  const want = installed ? 15 : (open ? 1 : 0) + stack.length + (curTab === "home" ? 0 : 1);
  for (let n = history.state?.step || 0; n < want; n++) history.pushState({ step: n + 1 }, "");
}

function openProfile(name) {
  state.profileName = name;
  closeSheet();
  if (state.view === "profile") { renderProfile(); window.scrollTo(0, 0); return; }
  go("profile");
}

function renderAll() {
  if (!state.me) return;
  state.stats = computeStats();
  keepDrafts($(`#view-${state.view}`), () => renderView(state.view));
  updateChatBadge();
}

/* ------------------------------------------------------------------ */
/*  Sesión: se guarda un token, nunca el PIN                            */
/* ------------------------------------------------------------------ */
let loginName = null;

function renderLogin() {
  $("#whoGrid").innerHTML = state.players.map((p) =>
    `<button class="who ${loginName === p.name ? "sel" : ""}" data-name="${esc(p.name)}">${avatar(p.name, 52)}<b>${esc(p.name)}</b><small>${p.has_pin ? "Con PIN" : "Primera vez"}</small></button>`).join("");
}

function pickLoginName(name) {
  loginName = name;
  renderLogin();
  const p = state.players.find((x) => x.name === name);
  $("#pinMsg").innerHTML = p.has_pin
    ? `Hola <b>${esc(name)}</b>, mete tu PIN de 4 cifras.`
    : `Hola <b>${esc(name)}</b>, es tu primera vez: <b>elige un PIN de 4 cifras</b> y no lo olvides.`;
  $("#pinError").textContent = "";
  $("#pinForm").hidden = false;
  $("#pinInput").value = "";
  $("#pinInput").focus();
}

function saveSession() {
  // En modo compatible (sin migración) el PIN solo vive en memoria
  if (state.legacy) localStorage.removeItem(KEYS.session);
  else localStorage.setItem(KEYS.session, JSON.stringify({ me: state.me, token: state.token }));
}

const LOGIN_ERR = {
  bad_pin: "El PIN tienen que ser 4 números.",
  wrong: "PIN incorrecto. ¿Seguro que eres tú? 🤨",
  unknown: "Ese nombre no está en la base de datos.",
  locked: "Demasiados intentos fallidos. Espera 15 minutos o, si lo has olvidado, pídele a ADMIN que te lo borre.",
};

// La primera vez: su foto y, después, el sobre, que ya sale con ella
async function firstTime(openCard) {
  if (!state.players.find((p) => p.name === state.me)?.avatar) { const w = askFace(); keepSteps(); await w; }
  if (state.me) { openCard(); keepSteps(); }
}

async function submitLogin(e) {
  e.preventDefault();
  const pin = $("#pinInput").value.trim();
  const btn = $("#pinForm .btn");
  btn.disabled = true;
  try {
    const res = await state.backend.login(loginName, pin);
    if (LOGIN_ERR[res.status]) { $("#pinError").textContent = LOGIN_ERR[res.status].replace("ADMIN", state.players.find((p) => p.admin)?.name || "quien lleva la app"); return; }
    state.me = loginName;
    state.token = res.token;
    state.legacy = !!res.legacy;
    saveSession();
    $("#pinInput").value = "";
    if (res.status === "created") forgetPacks(loginName);
    await enterApp();
    if (res.status === "created") { if (somethingOpen() || coverOpen()) toast("PIN guardado. ¡Bienvenido al Team Brócoli!", "good"); else firstTime(openMine); }
  } catch (err) {
    state.me = state.token = null;
    $("#pinError").textContent = isOffline(err) ? errText(err) : "Error: " + err.message;
  } finally {
    btn.disabled = false;
  }
}

// Cambia quién soy en este móvil sin cerrar la sesión
function setMe(name) {
  if (!name || name === state.me) return false;
  renamePushLocal(state.me, name);
  renamePacks(state.me, name);
  state.me = name;
  saveSession();
  loadBets(true);
  return true;
}
// Si me he cambiado el nombre desde otro móvil, la sesión sabe cómo me llamo ahora
async function followRename() {
  if (!state.me || state.players.some((p) => p.name === state.me)) return false;
  return setMe(await state.backend.whoami(state.token).catch(() => null));
}

async function fail(err) {
  if (err?.auth) {
    state.players = await state.backend.players().catch(() => state.players);
    if (await followRename()) { await refresh().catch(() => {}); return toast(`Ahora te llamas ${state.me}. Prueba otra vez`); }
    toast(err.message, "bad");
    localStorage.removeItem(KEYS.session);
    return logout(false);
  }
  const msg = err?.message || String(err);
  noteError(err);
  if (isOffline(err)) { $("#netBanner").hidden = false; return toast("Sin conexión. Inténtalo de nuevo en un momento.", "bad"); }
  toast("Error: " + msg, "bad");
}

async function logout(remote = true, all = false) {
  if (remote && state.me && state.token) await state.backend.logout(state.me, state.token, all);
  localStorage.removeItem(KEYS.session);
  clearPushLocal();
  stopLive();
  state.me = state.token = null;
  state.stats = null;
  state.shop = null;
  loginName = null;
  $("#tabs").hidden = true;
  $("#pinForm").hidden = true;
  closeSheet(); closeLightbox(); closeWrapped(); closeStories(); closePack(); closeCover(); clearBets(); clearBugs();
  state.players = await state.backend.players().catch(() => state.players);
  renderLogin();
  show("login");
}

/* ------------------------------------------------------------------ */
/*  Datos                                                               */
/* ------------------------------------------------------------------ */
// Lo que lleva puesto cada uno. Va aparte: si falla, la app sigue igual
const askShop = (me, token) => state.backend.loadShop(me, token).catch((err) => { console.warn("tienda", err); });
let shopReq = null;
async function refreshShop() {
  const s = await askShop(state.me, state.token);
  if (s !== undefined && state.me) { setShop(s); renderAll(); }
}
// first: lo que ya se pidió al arrancar, para no pedirlo dos veces
async function refresh(first = null) {
  let shop = shopReq || (state.me && askShop(state.me, state.token));
  shopReq = null;
  const [players, data] = first || await Promise.all([state.backend.players(), state.backend.loadAll()]);
  const before = state.players.map((p) => p.name).join();
  state.players = players;
  await followRename();
  if (players.map((p) => p.name).join() !== before) {
    // Alguien ha cambiado de nombre, ha entrado o se ha ido: nada puede seguir apuntando al nombre viejo
    const known = (n) => n === "__team" || players.some((p) => p.name === n);
    for (const k of ["profileName", "medalsFor", "statsFor", "heatFor"]) if (state[k] && !known(state[k])) state[k] = null;
    if (state.bets) loadBets(true);
    if (before && state.me) shop = askShop(state.me, state.token);
    if (before) Object.assign(data, await state.backend.loadMessages({ full: true })); // los mensajes guardados llevan el nombre viejo
  }
  shop = await shop;
  if (shop !== undefined && state.me) setShop(shop);
  Object.assign(state, data);
  $("#netBanner").hidden = true;
  renderAll();
}

// Microinteracciones al abrir: cambio de puesto, nuevo título, medallas
function openingNotices() {
  const me = state.stats.byName[state.me];
  if (!me) return;
  const key = "brocoli-last-pos-" + state.me;
  const prev = JSON.parse(localStorage.getItem(key) || "null");
  localStorage.setItem(key, JSON.stringify({ pos: me.pos, title: me.title, season: state.stats.season.n }));
  if (prev && (prev.season || 1) === state.stats.season.n) { // al empezar otra temporada se parte de cero
    if (me.title !== prev.title && /Rey del Gym/.test(me.title)) toast("¡Ahora eres el Rey del Gym! 👑", "gold");
    else if (me.title !== prev.title && /Fucking Loser/.test(me.title)) toast("Cuidado: ahora mismo eres el Fucking Loser 💀", "bad");
    else if (me.pos < prev.pos) toast(`Has subido al ${me.pos}.º puesto 📈`, "good");
    else if (me.pos > prev.pos) toast(`Has bajado al ${me.pos}.º puesto. ¡A remontar! 💪`);
  }
  const seenKey = KEYS.medalsSeen + "-" + state.me;
  const done = medalsFor(state.me).filter((m) => m.done && !m.live).map((m) => m.id);
  localStorage.setItem(seenKey, JSON.stringify(done));
}

// El logo se queda al menos SPLASH_MIN (si no, es un parpadeo) y se desvanece mientras aparece la app
const nativeSplash = () => { try { return !!window.BrocoliApp?.logoShown && window.BrocoliApp.logoShown(); } catch { return false; } };
const SPLASH_MIN = 1100, SPLASH_FADE = 700;
let splashFrom = 0;
function hideSplash() {
  const s = $("#splash");
  if (!s || s.dataset.bye) return;
  s.dataset.bye = "1";
  // En la app de Android (1.1) el logo lo tiene puesto la propia app desde el principio: lo quita ella
  if (nativeSplash()) {
    s.remove();
    // Se avisa cuando Inicio ya está dibujado; el temporizador, por si el móvil no pinta mientras está tapado
    let done = false;
    const ready = () => { if (!done) { done = true; window.BrocoliApp.ready(); } };
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ready, 30)));
    setTimeout(ready, 1500);
    return;
  }
  setTimeout(() => {
    s.classList.add("off");
    setTimeout(() => s.remove(), SPLASH_FADE);
  }, Math.max(0, SPLASH_MIN - (performance.now() - splashFrom)));
}

async function enterApp(first) {
  state.lastVisit = localStorage.getItem(KEYS.lastVisit);
  await refresh(first);
  $("#tabs").hidden = false;
  loadBets(true);
  buildNews();
  localStorage.setItem(KEYS.lastVisit, new Date().toISOString());
  go("home");
  const qs = new URLSearchParams(location.search), linked = qs.has("go") || qs.has("juicio");
  if (linked) {
    openDeepLink(location.href);
    qs.delete("go"); qs.delete("juicio");
    history.replaceState(history.state, "", location.pathname + (qs.toString() ? "?" + qs : ""));
  }
  openingNotices();
  maybeCover(linked);
  if (coverOpen()) keepSteps(); // que el botón atrás la cierre y no saque de la app
  refreshPush();
  loadBugsAdmin();
  postWeeklySummary().catch((err) => console.warn("resumen", err));
  startLive();
  // Limpieza de fotos huérfanas (como mucho una vez por hora, en segundo plano)
  const last = Number(localStorage.getItem(KEYS.cleanup) || 0);
  if (Date.now() - last > 3600000) {
    localStorage.setItem(KEYS.cleanup, String(Date.now()));
    state.backend.cleanupOrphans().catch(() => {});
  }
}

/* ------------------------------------------------------------------ */
/*  Eventos (delegados)                                                 */
/* ------------------------------------------------------------------ */
const pickFile = (onFile) => pickPhoto((files) => onFile(files[0]));

async function onClick(e) {
  const t = e.target;
  const q = (sel) => t.closest(sel);
  let b;
  if ((b = q("[data-close-pop]"))) { $("#medalPop").hidden = true; return; }
  if (q("#wrapped") && !q("button")) return wrStep(e.clientX < window.innerWidth * 0.33 ? -1 : 1);
  if (q("#chatForm label")) { e.preventDefault(); return pickFile(onChatPhoto); }
  if (q("#view-chat, #view-court") && !q("[data-back]")) {
    if ((b = q("[data-profile]"))) return openProfile(b.dataset.profile);
    if ((b = q("[data-photo-id]"))) return openLightbox(b.dataset.photoId);
    return onChatClick(e);
  }
  if ((b = q("[data-close-sheet]"))) return closeSheet();
  if (onCoverClick(q)) return;
  if (onBetsClick(t)) return;
  if (onShopClick(q) || onDuelClick(q) || onSeasonClick(q)) return;
  if (onMuseumClick(q) || onCardClick(q)) return;
  if ((b = q("[data-goto-juicio]"))) { closeSheet(); return gotoJuicio(b.dataset.gotoJuicio); }
  if ((b = q("[data-back]"))) return back();
  if ((b = q("[data-bell]"))) return openBell();
  if (q("[data-court]")) return openCourt();
  if ((b = q("[data-pk-row] [data-pk]"))) return askFrom(b, (files) => onPhotoChosen(files[0]));
  if (q("[data-bug-shot]")) return pickFile(onBugShot);
  if ((b = q("[data-bug-img]"))) return openPhotoUrl(b.dataset.bugImg, "Captura del fallo");
  if (q("[data-bug-new], [data-idea-new], [data-bug-copy], [data-bug-done], [data-bug-del]")) return onBugClick(q);
  if (q("[data-rename]")) return openRename();
  if ((b = q("[data-uninvite]"))) return uninvite(b);
  if ((b = q("[data-pin-reset]"))) return resetPin(b);
  if ((b = q("[data-push-ask]"))) return onPushAsk(b);
  if ((b = q("[data-demo-season]"))) { localStorage.setItem("brocoli-demo-season", b.dataset.demoSeason); return go("home"); }
  if ((b = q("[data-checkin]"))) return openCheckin();
  if ((b = q("[data-excuse]"))) return openExcuse();
  if ((b = q("[data-tag-ok], [data-tag-no]"))) return onTag(b);
  if ((b = q("[data-plan-open]"))) return openPlanSheet(b.dataset.planOpen);
  if ((b = q("[data-plan-set], [data-plan-leave], [data-plan-custom]"))) return onPlanClick(b);
  if ((b = q("[data-nudge]"))) return onNudge(b);
  if ((b = q("[data-ps-toggle]"))) return togglePreseason();
  if ((b = q("[data-news-x]"))) { state.news = ""; return renderHome(); }
  if ((b = q("[data-rank]"))) { state.rankFilter = b.dataset.rank; return renderRanking(); }
  if ((b = q("[data-medals]"))) { state.medalsFor = b.dataset.medals; return go("achievements"); }
  if ((b = q("[data-report]"))) { const id = b.dataset.report; closeLightbox(); return openReport(id); }
  if ((b = q("[data-story-add]"))) return pickStories();
  if ((b = q("[data-story-send]"))) return sendStories(b);
  if ((b = q("[data-story]"))) return openStories(b.dataset.story);
  if ((b = q("[data-photo-id]"))) {
    const c = state.checkins.find((x) => String(x.id) === b.dataset.photoId);
    const list = state.view === "profile" && c ? state.checkins.filter((x) => x.player === c.player).sort((a, z) => z.day.localeCompare(a.day)) : null;
    return openLightbox(b.dataset.photoId, list);
  }
  if ((b = q("[data-profile]"))) return openProfile(b.dataset.profile);
  if (q("[data-demo-first]")) { go("home"); const w = askFace(); keepSteps(); w.then(() => { showPre(); keepSteps(); }); return; }
  if (q("[data-dinner-edit]")) return openDinnerDate();
  if (q("[data-dinner-clear]")) return saveDinner(true);
  if ((b = q("[data-edit-avatar]"))) return openAvatarEditor();
  if ((b = q("[data-ae-emoji]"))) return avatarEditorPick("emoji", b.dataset.aeEmoji);
  if ((b = q("[data-ae-color]"))) return avatarEditorPick("color", b.dataset.aeColor);
  if ((b = q("[data-ae-save]"))) return saveAvatarStyle(b);
  if ((b = q("[data-ae-photo]"))) return pickPhoto((files) => onAvatarChosen(files[0]), { selfie: true });
  if ((b = q("[data-avatar-remove]"))) return onAvatarChosen(null, true);
  if ((b = q("[data-go]"))) { closeSheet(); return go(b.dataset.go); }
  if ((b = q("[data-wrapped]"))) return openWrapped();
  if ((b = q("[data-wr-year]"))) return openWrapped(b.dataset.wrYear);
  if ((b = q("[data-wr-close]"))) return closeWrapped();
  if ((b = q("[data-wr-step]"))) return wrStep(Number(b.dataset.wrStep));
  if ((b = q("[data-medals-for]"))) { state.medalsFor = b.dataset.medalsFor; return renderAchievements(); }
  if ((b = q("[data-medal]"))) return openMedal(b.dataset.medal);
  if ((b = q("[data-stats-for]"))) { state.statsFor = b.dataset.statsFor; return renderStats(); }
  if ((b = q("[data-metric]"))) { state.statsMetric = b.dataset.metric; return renderStats(); }
  if ((b = q("[data-heat-for]"))) { state.heatFor = b.dataset.heatFor; return renderHeatmap(); }
  if ((b = q("[data-ch-new]"))) return openNewChallenge();
  if ((b = q("[data-ch-tpl]"))) return applyTemplate(Number(b.dataset.chTpl));
  if ((b = q("[data-ch-del]"))) return deleteChallenge(b.dataset.chDel);
  if ((b = q("[data-demo-reset]"))) {
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "¿Seguro? Toca otra vez"; return; }
    try { localStorage.clear(); } catch {}
    return location.reload();
  }
  if ((b = q("[data-push-test]"))) return testPush();
  if ((b = q("[data-summary-toggle]"))) { state.summaryOpen = !state.summaryOpen; return renderHome(); }
  if ((b = q("[data-summary-x]"))) { localStorage.setItem(SUMMARY_SEEN, b.dataset.summaryX); return renderHome(); }
  if (q("#backupBtn")) return downloadBackup();
  if ((b = q("#remBtn"))) return downloadReminder();
  if ((b = q("#copyLink"))) return copyLink();
  if ((b = q("#logoutBtn"))) return logout(true);
  if ((b = q("#logoutAllBtn"))) {
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "¿Seguro? Toca otra vez"; return; }
    return logout(true, true);
  }
}

function onChange(e) {
  const t = e.target;
  if (t.id === "avatarInput" && t.files[0]) return onAvatarChosen(t.files[0]);
  if (t.id === "statsYear") { state.statsYear = t.value; return renderStats(); }
  if (t.id === "heatYear") { state.heatYear = t.value; return renderHeatmap(); }
  if (t.id === "chKind") return onChallengeKind();
  if (t.name === "day" && t.closest("#checkinForm")) return updatePhotoWarn();
  if (t.matches("[data-push-on]")) return pushToggle(t, () => setPushOn(t.checked));
  if (t.matches("[data-push-kind]")) return pushToggle(t, () => setPushPref(t.dataset.pushKind, t.checked));
}

async function pushToggle(t, fn) {
  t.disabled = true;
  try { await fn(); } catch (err) { fail(err); }
  if (state.view === "settings") renderSettings();
}

// Solo demo: en la app real el resumen lo manda la base de datos los lunes a las 12:00
async function postWeeklySummary() {
  if (!DEMO || !state.stats) return;
  const s = weeklySummary();
  if (!s.team && !s.faltas.length) return;
  const text = summaryText(s), title = text.split("\n")[0]; // con el mes: hay semanas "1–7" en febrero y en marzo
  if (state.messages.some((m) => m.body?.startsWith(title))) return;
  if (await state.backend.postSummary(state.me, state.token, s.mon, text)) await refreshChat();
}

// Abrir la pantalla que indica el aviso: ./?go=chat&juicio=ID
function openDeepLink(href) {
  let url;
  try { url = new URL(href, location.href); } catch { return; }
  const view = url.searchParams.get("go"), juicio = url.searchParams.get("juicio");
  if (juicio) gotoJuicio(juicio);
  else if (view && view !== state.view) go(view);
}

function onSubmit(e) {
  const f = e.target;
  if (f.id === "checkinForm") return submitCheckin(e);
  if (f.id === "excuseForm") return submitExcuse(e);
  if (f.id === "inviteForm") return submitInvite(e);
  if (f.id === "bugForm") return submitBug(e);
  if (f.id === "ideaForm") return submitIdea(e);
  if (f.id === "renameForm") return submitRename(e);
  if (f.id === "reportForm") return submitReport(e);
  if (f.id === "shopForm") return submitShop(e);
  if (f.id === "duelForm") return submitDuel(e);
  if (f.id === "dinnerForm") { e.preventDefault(); return saveDinner(); }
  if (f.id === "powerForm") return submitPower(e);
  if (f.id === "chForm") return submitChallenge(e);
  if (f.id === "pinForm") return submitLogin(e);
  if (f.id === "chatForm") return sendChat(e);
  if (f.closest("[data-jappeal-form]")) return onJuicioSubmit(e);
}

function bindEvents() {
  document.addEventListener("click", (e) => onClick(e).catch?.(fail));
  window.addEventListener("click", () => setTimeout(keepSteps), true);
  document.addEventListener("change", onChange);
  document.addEventListener("submit", onSubmit);
  document.addEventListener("input", (e) => {
    if (e.target.id === "betStake") return slipWin();
    if (e.target.id === "shopText") return onShopInput();
    if (["duelStake", "duelPrize"].includes(e.target.id)) return onDuelInput();
    if (e.target.id === "futStake") return futWin();
    if (e.target.id === "dinnerBill") return onBill(e.target.value);
    if (e.target.id === "rulesSearch") {
      state.rulesQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderRules();
      const inp = $("#rulesSearch"); inp.focus(); inp.setSelectionRange(pos, pos);
    }
  });
  $("#whoGrid").addEventListener("click", (e) => { const b = e.target.closest("[data-name]"); if (b) pickLoginName(b.dataset.name); });
  $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-view]"); if (b) go(b.dataset.view); });
  $("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
  $("#chatPreviewX").addEventListener("click", clearChatPhoto);
  $("#lbClose").addEventListener("click", closeLightbox);
  $("#lbPrev").addEventListener("click", () => lbStep(-1));
  $("#lbNext").addEventListener("click", () => lbStep(1));
  $("#lbDelete").addEventListener("click", deleteFromLightbox);
  $("#lbKudos").addEventListener("click", toggleKudos);
  $("#lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox" || e.target.classList.contains("lb-stage")) closeLightbox(); });
  bindSwipe();
  document.addEventListener("keydown", (e) => {
    if (storiesOpen()) return e.key === "Escape" ? closeStories() : e.key === "ArrowLeft" ? storyStep(-1) : e.key === "ArrowRight" ? storyStep(1) : undefined;
    if (e.key === "Escape") { if (faceOpen()) return closeFace(); if (packOpen()) return closePack(); closeCover(); closeSheet(); closeLightbox(); closeWrapped(); $("#medalPop").hidden = true; }
    if (!$("#lightbox").hidden && (e.key === "ArrowLeft" || e.key === "ArrowRight")) lbStep(e.key === "ArrowLeft" ? -1 : 1);
    if (!$("#wrapped").hidden && (e.key === "ArrowLeft" || e.key === "ArrowRight")) wrStep(e.key === "ArrowLeft" ? -1 : 1);
  });
  window.addEventListener("popstate", appBack);
  // Al volver a la app, traer lo nuevo de los demás
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.me) refresh().then(() => maybeCover(somethingOpen())).catch(() => {});
  });
  window.addEventListener("online", () => { $("#netBanner").hidden = true; if (state.me) refresh().catch(() => {}); });
  window.addEventListener("offline", () => ($("#netBanner").hidden = false));
}

function buildChrome() {
  $("#tabs").innerHTML = TABS.map((t) => `<button data-view="${t.view}" class="${t.view === "home" ? "active" : ""}">
    <span class="tab-ic">${icon(t.ic)}${t.view === "chat" ? '<i class="badge" id="chatDot" hidden></i>' : ""}</span>${t.label}</button>`).join("");
  $("#chatPhotoIcon").innerHTML = icon("plus");
  $("#chatSend").innerHTML = icon("send");
  $("#lbClose").innerHTML = icon("x");
  $("#lbPrev").innerHTML = icon("left");
  $("#lbNext").innerHTML = icon("chevron");
}

/* ------------------------------------------------------------------ */
/*  Arranque                                                            */
/* ------------------------------------------------------------------ */
Object.assign(app, { refreshShop, setMe, gotoJuicio, refresh, renderAll, go, back, fail, openProfile, openLightbox, openPhotoUrl, rankDelta });

function noConnection(err) {
  console.warn("arranque", err);
  hideSplash();
  state.me = null;
  $("#app").innerHTML = `<div class="card fatal"><h2>No se puede conectar 😵</h2><p class="muted">Comprueba que tienes internet y vuelve a intentarlo. No has perdido nada.</p><button class="btn primary wide" onclick="location.reload()">Reintentar</button><p class="muted xs center">${isOffline(err) ? "" : esc(err?.message || "")}</p></div>`;
  window.addEventListener("online", () => location.reload(), { once: true });
}

// Ha llegado una versión nueva: se recarga sola si la app se acaba de abrir y aún no la has tocado, o al
// volver después de un buen rato. Nunca a mitad de algo (hoja abierta, texto a medias, foto por elegir).
function watchUpdates() {
  const sw = navigator.serviceWorker;
  if (!sw?.controller) return; // primera vez: no hay nada viejo que cambiar
  let fresh = false, touched = false, hiddenAt = 0;
  const idle = () => !photoPickOpen() && !coverOpen() && !packOpen() && !faceOpen() && ["#sheet", "#lightbox", "#wrapped"].every((x) => $(x).hidden) && !storiesOpen() && !$("#chatInput").value && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  addEventListener("pointerdown", () => (touched = true), { capture: true, once: true });
  sw.addEventListener("controllerchange", () => { fresh = true; if (!touched && performance.now() < 15000 && idle()) location.reload(); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (fresh && Date.now() - hiddenAt > 300000 && idle()) location.reload();
  });
}

async function init() {
  splashFrom = performance.now();
  watchUpdates();
  buildChrome();
  bindEvents();
  // Aviso pulsado con la app ya abierta: el service worker nos dice adónde ir
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if (e.data?.type === "open" && state.me) { closeSheet(); openDeepLink(e.data.url); }
  });
  // Lo mismo en la app de Android, que llama a esta función
  window.brocoliOpen = (url) => { if (state.me) { closeSheet(); openDeepLink(url); } };
  $("#demoBanner").hidden = !DEMO;
  let saved = null, data = null;
  try {
    if (DEMO && CONFIG.DEMO_SAMPLE_DATA) {
      await (await import("./js/demo-seed.js")).ensureSeed();
      $("#demoBanner").textContent = "Demo con datos de ejemplo · PIN de todos: 1234 · solo se guarda en este navegador";
    }
    state.backend = DEMO ? makeDemoBackend() : await makeSupabaseBackend();
    try { saved = JSON.parse(localStorage.getItem(KEYS.session) || "null"); } catch {}
    // Con la sesión iniciada se pide todo a la vez: así Inicio sale antes
    data = saved?.token ? state.backend.loadAll() : null;
    if (saved?.token) shopReq = askShop(saved.me, saved.token);
    data?.catch(() => {}); // si falla, se ve más abajo
    state.players = await state.backend.players();
  } catch (err) {
    return noConnection(err);
  }
  if (saved?.token && !state.players.some((p) => p.name === saved.me)) {
    const now = await state.backend.whoami(saved.token).catch(() => null); // se cambió el nombre desde otro móvil
    if (now) { renamePushLocal(saved.me, now); renamePacks(saved.me, now); saved.me = now; localStorage.setItem(KEYS.session, JSON.stringify({ me: now, token: saved.token })); }
  }
  if (saved && state.players.some((p) => p.name === saved.me && p.has_pin)) {
    try {
      if (saved.pin) {
        // Sesión de la versión anterior (PIN en claro): se cambia por un token y se borra el PIN
        localStorage.removeItem(KEYS.session);
        const res = await state.backend.login(saved.me, saved.pin);
        if (res.status === "ok") {
          state.me = saved.me; state.token = res.token; state.legacy = !!res.legacy;
          saveSession();
          await enterApp();
          return;
        }
      } else if (saved.token) {
        state.me = saved.me; state.token = saved.token; state.legacy = false;
        await enterApp([state.players, await data]);
        return;
      }
    } catch (err) {
      // La sesión sigue valiendo: es la conexión la que falla, no hay que pedir el PIN
      if (!err?.auth) return noConnection(err);
      state.me = state.token = null;
    }
  } else if (saved) localStorage.removeItem(KEYS.session);
  renderLogin();
  show("login");
}

(window.brocoliAlAbrir || ((fn) => fn()))(init); // cierre.js: espera al día del estreno
