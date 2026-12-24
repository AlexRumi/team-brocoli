/* ------------------------------------------------------------------ */
/*  MUSEO DE LAS EXCUSAS: las justificaciones ya juzgadas, con votos    */
/*  a la más ridícula (migración v27). Las lesiones no se exponen.      */
/* ------------------------------------------------------------------ */
import { state, app } from "./state.js";
import { $, esc, plural, joinNames, dayOfTs } from "./util.js";
import { icon } from "./icons.js";
import { avatar } from "./ui.js";
import { vhead } from "./ranking.js";
import { verdict, excuseWhat } from "./stats.js";

export const laughs = (e) => (e.laughs || []).length;
export const exhibits = () => state.excuses.filter((e) => e.kind !== "lesion" && verdict(e).status !== "pending");
let order = "top";

function piece(e, star = false) {
  const st = verdict(e).status, mine = e.player === state.me, on = e.laughs?.includes(state.me);
  return `<article class="card mu ${star ? "star" : ""}">
    ${star ? `<div class="mu-star">${icon("crown", "gold")} Pieza estrella</div>` : ""}
    <blockquote>«${esc(e.reason)}»</blockquote>
    ${e.appeal ? `<p class="mu-app">Y en el recurso: «${esc(e.appeal)}»</p>` : ""}
    <div class="mu-f">${avatar(e.player, 30)}<div><b>${esc(e.player)}</b><small>${esc(excuseWhat(e).replace(/^las? /, ""))}</small></div>
      <span class="mu-st ${st === "rejected" ? "bad" : "ok"}">${st === "rejected" ? "No coló" : "Coló"}</span></div>
    <p class="mu-n">${laughs(e) ? `<b>${plural(laughs(e), "voto", "votos")}</b> a la más ridícula: ${esc(joinNames(e.laughs.map((n) => (n === state.me ? "tú" : n))))}` : "Sin votos todavía"}</p>
    ${mine ? "" : `<button class="btn ghost wide ${on ? "on" : ""}" data-laugh="${esc(e.id)}" aria-pressed="${!!on}">${icon(on ? "check" : "laugh")} ${on ? "Votada. Toca para quitar tu voto" : "Votar como ridícula"}</button>`}</article>`;
}
export function renderMuseum() {
  const all = exhibits(), byDate = (a, b) => b.created_at.localeCompare(a.created_at);
  const best = Math.max(0, ...all.map(laughs)), stars = best ? all.filter((e) => laughs(e) === best).sort(byDate) : [];
  const sorted = { top: [...all].sort((a, b) => laughs(b) - laughs(a) || byDate(a, b)), new: [...all].sort(byDate), bad: all.filter((e) => verdict(e).status === "rejected").sort(byDate) }[order];
  const rest = sorted.filter((e) => order !== "top" || e !== stars[0]).slice(0, 60);
  const tale = state.players.map((p) => { const l = all.filter((e) => e.player === p.name); return { p: p.name, n: l.length, r: l.reduce((a, e) => a + laughs(e), 0) }; }).filter((x) => x.n).sort((a, b) => b.r - a.r || b.n - a.n || a.p.localeCompare(b.p));
  $("#view-museum").innerHTML = `${vhead("Museo de las excusas", icon("landmark", "gold"), true)}
    <p class="muted small">Cada justificación, una vez juzgada, se expone aquí para siempre. Vota las que te parezcan más ridículas, todas las que quieras: la más votada es la pieza estrella, y la mejor de cada semana sale en la portada del lunes. Las lesiones no entran: con eso no se juega.</p>
    ${!all.length ? '<div class="card empty-mu"><b>El museo está vacío</b><p class="muted small">Abrirá en cuanto alguien pida justificar un día y el grupo lo juzgue. No tardará.</p></div>' : `
    ${stars[0] && order === "top" ? piece(stars[0], true) : ""}
    <div class="card"><div class="card-h"><h2>Los artistas</h2><span class="muted xs">${plural(all.length, "obra", "obras")}</span></div>
      ${tale.map((x) => `<div class="fm-row" data-profile="${esc(x.p)}">${avatar(x.p, 30)}<div><b>${esc(x.p)}</b><small>${plural(x.n, "obra", "obras")}</small></div><span class="fm-n">${plural(x.r, "voto", "votos")}</span></div>`).join("")}</div>
    <div class="seg sm">${[["top", "Más votadas"], ["new", "Recientes"], ["bad", "No colaron"]].map(([k, t]) => `<button class="${order === k ? "active" : ""}" data-mu="${k}">${t}</button>`).join("")}</div>
    ${rest.map((e) => piece(e)).join("") || `<p class="muted small center">${order === "bad" ? "De momento han colado todas. Sois unos blandos." : "No hay más obras expuestas."}</p>`}`}`;
}
export function onMuseumClick(q) {
  let b;
  if ((b = q("[data-mu]"))) { order = b.dataset.mu; renderMuseum(); return true; }
  if ((b = q("[data-laugh]"))) { laugh(b); return true; }
  return false;
}
async function laugh(b) {
  const id = b.dataset.laugh, e = state.excuses.find((x) => x.id === id);
  if (!e) return;
  const on = !e.laughs?.includes(state.me);
  b.disabled = true;
  try {
    await state.backend.laughExcuse(state.me, state.token, id, on);
    const now = state.excuses.find((x) => x.id === id); // puede haber llegado una recarga mientras tanto
    if (now) now.laughs = [...(now.laughs || []).filter((n) => n !== state.me), ...(on ? [state.me] : [])];
    renderMuseum();
  } catch (err) { b.disabled = false; app.fail(err); }
}
// Excusa de una semana para la portada: la más votada y, si empatan, la última
export const excuseOfWeek = (from, to) => exhibits().filter((e) => { const d = dayOfTs(e.created_at); return d >= from && d <= to; }).sort((a, b) => laughs(b) - laughs(a) || b.created_at.localeCompare(a.created_at))[0] || null;
