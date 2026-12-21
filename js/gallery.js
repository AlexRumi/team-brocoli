/* ------------------------------------------------------------------ */
/*  GALERÍA: álbum de recuerdos, Hall of Fame y vista ampliada          */
/* ------------------------------------------------------------------ */
import { state, app } from "./state.js";
import { $, esc, plural, joinNames, niceDay, shortDay, monthName, toast } from "./util.js";
import { icon } from "./icons.js";
import { avatar } from "./ui.js";
import { vhead } from "./ranking.js";

// Las fotos duran 24 h: después el fichaje sigue, pero sin foto
const withPhoto = () => state.checkins.filter((c) => c.url);
const kudosOf = (id) => state.kudos.filter((k) => k.checkin_id === id).length;

function filtered() {
  const f = state.galleryFilter, mo = state.galleryMonth;
  return withPhoto()
    .filter((c) => (f === "all" || c.player === f) && (mo === "all" || c.day.startsWith(mo)))
    .sort((a, b) => b.day.localeCompare(a.day) || b.created_at.localeCompare(a.created_at));
}

export function renderGallery() {
  const names = state.players.map((p) => p.name);
  const f = state.galleryFilter;
  const months = [...new Set(withPhoto().map((c) => c.day.slice(0, 7)))].sort().reverse();
  if (state.galleryMonth !== "all" && !months.includes(state.galleryMonth)) state.galleryMonth = "all";
  const items = filtered();
  const fame = withPhoto().map((c) => ({ c, k: kudosOf(c.id) })).filter((x) => x.k > 0)
    .sort((a, b) => b.k - a.k || b.c.day.localeCompare(a.c.day)).slice(0, 8);

  // Agrupado por mes
  const groups = [];
  for (const c of items) {
    const ym = c.day.slice(0, 7);
    if (!groups.length || groups.at(-1).ym !== ym) groups.push({ ym, list: [] });
    groups.at(-1).list.push(c);
  }

  $("#view-gallery").innerHTML = `
    ${vhead("Galería", icon("image", "green"), false, `<span class="count-pill">${plural(withPhoto().length, "foto", "fotos")}</span>`)}
    <div class="chips scroll-x">${["all", ...names].map((n) => `<button class="chip ${f === n ? "active" : ""}" data-filter="${esc(n)}">${n === "all" ? "Todos" : avatar(n, 22) + esc(n)}</button>`).join("")}</div>
    <div class="g-tools">
      <label class="select">${icon("calendar")}<select id="galleryMonth" aria-label="Filtrar por mes">
        <option value="all">Todas las fechas</option>${months.map((m) => `<option value="${m}" ${state.galleryMonth === m ? "selected" : ""}>${esc(monthName(m))} ${m.slice(0, 4)}</option>`).join("")}
      </select></label>
      ${f !== "all" || state.galleryMonth !== "all" ? `<span class="muted small">${plural(items.length, "foto", "fotos")}</span>` : ""}
    </div>
    ${f === "all" && state.galleryMonth === "all" ? `<div class="card fame"><div class="card-h"><h2>🏆 Hall of Fame</h2><span class="muted xs">las que más ánimos 💪 tienen</span></div>
      ${fame.length ? `<div class="fame-strip">${fame.map(({ c, k }, i) => `<button data-id="${esc(c.id)}" class="${i === 0 ? "gold" : ""}"><img src="${esc(c.url)}" alt="" loading="lazy"><span class="fame-k">💪 ${k}</span><span class="fame-n">${esc(c.player)}</span></button>`).join("")}</div>`
        : '<p class="muted small">Todavía nadie ha dado ánimos. Abre una foto de un compañero y pulsa 💪 Dar ánimo.</p>'}</div>` : ""}
    ${groups.length ? groups.map((g) => `<section class="g-month"><h3>${esc(monthName(g.ym))} ${g.ym.slice(0, 4)} <span>· ${g.list.length}</span></h3>
      <div class="grid">${g.list.map((c) => {
        const k = kudosOf(c.id);
        return `<button data-id="${esc(c.id)}"><img loading="lazy" src="${esc(c.url)}" alt="Foto de ${esc(c.player)} el ${esc(c.day)}">
          <span class="g-cap">${f === "all" ? `<b>${esc(c.player)}</b>` : ""}${esc(shortDay(c.day))}${k ? ` · 💪${k}` : ""}</span></button>`;
      }).join("")}</div></section>`).join("")
      : `<div class="empty-mascot"><img src="mascot.webp" alt=""></div><p class="muted center empty">No hay fotos de las últimas 24 h${f !== "all" ? ` de ${esc(f)}` : ""}. Sospechoso… 🤨</p>`}`;
}

/* ---------------- Vista ampliada ---------------- */
export function openLightbox(id, list) {
  const all = list || (state.view === "gallery" ? filtered() : state.checkins.filter((c) => c.url || String(c.id) === String(id)).sort((a, b) => b.day.localeCompare(a.day)));
  const i = all.findIndex((c) => String(c.id) === String(id));
  if (i < 0) return;
  state.lightbox = { list: all, i };
  showLb();
  $("#lightbox").hidden = false;
  document.body.classList.add("noscroll");
}

export function openPhotoUrl(url, info) {
  state.lightbox = null;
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
