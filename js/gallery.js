/* ------------------------------------------------------------------ */
/*  VISOR: foto de un fichaje o del chat a pantalla completa            */
/* ------------------------------------------------------------------ */
import { state, app } from "./state.js";
import { $, esc, joinNames, niceDay, toast } from "./util.js";
import { avatar } from "./ui.js";
import { canReport } from "./trials.js";

/* ---------------- Vista ampliada ---------------- */
export function openLightbox(id, list) {
  const all = list || (state.allCheckins.filter((c) => c.url || String(c.id) === String(id)).sort((a, b) => b.day.localeCompare(a.day)));
  const i = all.findIndex((c) => String(c.id) === String(id));
  if (i < 0) return;
  state.lightbox = { list: all, i };
  showLb();
  $("#lightbox").hidden = false;
  document.body.classList.add("noscroll");
}

export function openPhotoUrl(url, info) {
  state.lightbox = null;
  if ($("#lbReport")) $("#lbReport").hidden = true;
  $("#lbImg").src = url;
  $("#lbInfo").innerHTML = esc(info || "");
  $("#lbDelete").hidden = $("#lbKudos").hidden = $("#lbPrev").hidden = $("#lbNext").hidden = true;
  $("#lightbox").hidden = false;
  document.body.classList.add("noscroll");
}

function showLb() {
  const lb = state.lightbox;
  if (!lb) return;
  const c = lb.list[lb.i];
  $("#lbImg").src = c.url || "mascot.webp";
  $("#lbPrev").hidden = lb.i <= 0;
  $("#lbNext").hidden = lb.i >= lb.list.length - 1;
  const givers = state.kudos.filter((k) => k.checkin_id === c.id).map((k) => k.player);
  $("#lbInfo").innerHTML = `${avatar(c.player, 30)}<div><b>${esc(c.player)}</b><span>${esc(niceDay(c.day))}${c.url ? "" : " · la foto ya ha caducado"}${givers.length ? ` · 💪 ${esc(joinNames(givers))}` : ""}</span></div>`;
  const del = $("#lbDelete");
  del.hidden = c.player !== state.me;
  del.dataset.armed = "";
  del.textContent = "Borrar fichaje";
  const kb = $("#lbKudos");
  kb.hidden = c.player === state.me;
  const mine = givers.includes(state.me);
  kb.textContent = mine ? "💪 Ánimo dado · quitar" : "💪 Dar ánimo";
  kb.className = "btn " + (mine ? "ghost" : "primary");
  let rep = $("#lbReport");
  if (!rep) { rep = document.createElement("button"); rep.id = "lbReport"; rep.className = "btn ghost"; rep.textContent = "Denunciar"; $(".lb-actions").append(rep); }
  rep.hidden = !canReport(c);
  rep.dataset.report = c.id;
}

export function lbStep(d) {
  const lb = state.lightbox;
  if (!lb) return;
  const ni = lb.i + d;
  if (ni < 0 || ni >= lb.list.length) return;
  lb.i = ni;
  showLb();
}

export function closeLightbox() {
  $("#lightbox").hidden = true;
  state.lightbox = null;
  document.body.classList.remove("noscroll");
}

export async function toggleKudos() {
  const c = state.lightbox?.list[state.lightbox.i];
  if (!c) return;
  const on = !state.kudos.some((k) => k.checkin_id === c.id && k.player === state.me);
  $("#lbKudos").disabled = true;
  try {
    await state.backend.giveKudos(state.me, state.token, c.id, on);
    await app.refresh();
    showLb();
    if (on) toast("Ánimo enviado 💪");
  } catch (err) {
    app.fail(err);
  } finally {
    $("#lbKudos").disabled = false;
  }
}

export async function deleteFromLightbox() {
  const c = state.lightbox?.list[state.lightbox.i];
  if (!c) return;
  const btn = $("#lbDelete");
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1";
    btn.textContent = "¿Seguro? Toca otra vez";
    return;
  }
  btn.disabled = true;
  try {
    await state.backend.deleteCheckin(state.me, state.token, c.id);
    closeLightbox();
    await app.refresh();
    toast("Fichaje borrado");
  } catch (err) {
    app.fail(err);
  } finally {
    btn.disabled = false;
  }
}

// Deslizar el dedo para pasar fotos
export function bindSwipe() {
  let x0 = null;
  const st = $(".lb-stage");
  st.addEventListener("touchstart", (e) => (x0 = e.touches[0].clientX), { passive: true });
  st.addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 50) lbStep(dx < 0 ? 1 : -1);
    x0 = null;
  });
}
