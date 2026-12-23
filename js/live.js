/* ------------------------------------------------------------------ */
/*  Chat en directo                                                     */
/*  Supabase avisa de que algo ha cambiado y aquí se recarga solo esa   */
/*  parte. Si el directo no funciona, se consulta cada pocos segundos.  */
/* ------------------------------------------------------------------ */
import { state } from "./state.js";
import { refreshChat } from "./chat.js";

const PART = { messages: "msgs", message_reactions: "reacts" }; // el resto es "game" (entrenos y juicios)
const PARTS = ["msgs", "reacts", "game"];
const pending = new Set();
let stop = null, live = false, poll = null, timer = null, busy = false, tick = 0;

function queue(...parts) {
  parts.forEach((p) => pending.add(p));
  if (!timer && !busy) timer = setTimeout(flush, 250); // varios avisos seguidos = una sola recarga
}

async function flush() {
  timer = null;
  if (!state.me || document.hidden) return pending.clear(); // al volver a la app se recarga todo
  const parts = Object.fromEntries(PARTS.map((p) => [p, pending.has(p)]));
  pending.clear();
  busy = true;
  let ok = true;
  try { await refreshChat(true, parts); }
  catch { ok = false; for (const p of PARTS) if (parts[p]) pending.add(p); }
  busy = false;
  if (pending.size && !timer && stop) timer = setTimeout(flush, ok ? 250 : 5000);
}

function connect() {
  if (stop || !state.me || document.hidden) return;
  stop = state.backend.subscribe(
    (table) => queue(PART[table] || "game"),
    (on) => {
      if (on && !live) queue(...PARTS); // lo que haya pasado mientras no había conexión
      live = on;
    },
  );
}

function disconnect() {
  stop?.();
  stop = null;
  live = false;
  clearTimeout(timer);
  timer = null;
  pending.clear();
}

export function startLive() {
  stopLive();
  connect();
  // Respaldo: ~1 min con el directo en marcha; sin él, 8 s con el chat abierto
  poll = setInterval(() => {
    if (document.hidden || !state.me) return;
    tick++;
    if ((!live && state.view === "chat") || tick % 8 === 0) refreshChat().catch(() => {});
  }, 8000);
}

export function stopLive() {
  clearInterval(poll);
  disconnect();
}

// En segundo plano no se gasta conexión
document.addEventListener("visibilitychange", () => (document.hidden ? disconnect() : connect()));
