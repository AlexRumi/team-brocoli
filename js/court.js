/* ------------------------------------------------------------------ */
/*  EL JUZGADO: marcador e historial de todos los juicios               */
/* ------------------------------------------------------------------ */
import { state } from "./state.js";
import { $, esc, plural } from "./util.js";
import { icon } from "./icons.js";
import { avatar } from "./ui.js";
import { vhead } from "./ranking.js";
import { verdict, trialVerdict } from "./stats.js";
import { juicioCard } from "./chat.js";
import { trialCard } from "./trials.js";

export function renderCourt() {
  const all = [
    ...state.trials.map((t) => { const st = trialVerdict(t).status; return { at: t.appeal_at || t.created_at, player: t.player, accuser: t.accuser, st: st === "guilty" ? "bad" : st === "innocent" ? "good" : "open", html: () => trialCard(t) }; }),
    ...state.excuses.map((e) => { const st = verdict(e).status; return { at: e.appeal_at || e.created_at, player: e.player, st: st === "rejected" ? "bad" : st === "accepted" ? "good" : "open", html: () => juicioCard(e) }; }),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const open = all.filter((x) => x.st === "open"), closed = all.filter((x) => x.st !== "open");
  const n = (p, st) => all.filter((x) => x.player === p && x.st === st).length;
  const rows = state.players.map((p) => ({ p: p.name, bad: n(p.name, "bad"), good: n(p.name, "good"), acc: all.filter((x) => x.accuser === p.name).length }))
    .sort((a, b) => b.bad - a.bad || a.good - b.good || a.p.localeCompare(b.p));
  $("#view-court").innerHTML = `${vhead("El Juzgado", icon("gavel", "gold"), true)}
    <div class="card"><div class="card-h"><h2>Antecedentes</h2><span class="muted xs">${plural(all.length, "juicio", "juicios")}</span></div>
      <table class="ct-t"><thead><tr><th></th><th>Perdidos</th><th>Ganados</th><th>Denuncias puestas</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-profile="${esc(r.p)}"><th>${avatar(r.p, 28)}${esc(r.p)}</th><td class="${r.bad ? "bad" : ""}">${r.bad}</td><td>${r.good}</td><td>${r.acc}</td></tr>`).join("")}</tbody></table></div>
    ${open.length ? `<h3 class="sec-h">En votación</h3>${open.map((x) => x.html()).join("")}` : ""}
    <h3 class="sec-h">Sentencias</h3>${closed.length ? closed.slice(0, 30).map((x) => x.html()).join("") : '<p class="muted small">Todavía no hay ninguna.</p>'}`;
}
