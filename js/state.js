import { CONFIG } from "../config.js";

export const DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_KEY;
export const GOAL = CONFIG.WEEKLY_GOAL;
export const JUDGE_MS = (CONFIG.JUDGE_HOURS ?? 48) * 3600000;
export const APPEAL_MS = 96 * 3600000; // plazo para recurrir, desde que se abre el juicio
export const REACTIONS = ["👍", "😂", "💪", "🔥", "😮", "👎", "🥦"];

export const KEYS = {
  session: "brocoli-session",      // {me, token}  (nunca el PIN)
  chatSeen: "brocoli-chat-seen",
  lastVisit: "brocoli-last-visit",
  bellSeen: "brocoli-bell-seen",
  cleanup: "brocoli-cleanup",
  medalsSeen: "brocoli-medals-seen",
};

export const state = {
  backend: null,
  me: null,
  token: null,          // token de sesión (o el PIN solo en memoria si falta la migración)
  players: [],          // [{name, has_pin, avatar}]
  allCheckins: [],      // todos, también los anulados en un juicio
  trials: [],           // juicios a entrenos [{id, checkin_id, player, accuser, day, kind, reason, votes}]
  storyReacts: [],      // [{story, owner, player, emoji, created_at}] de los últimos 3 días
  hasTrials: false,     // ¿está la migración v11?
  checkins: [],         // [{id, player, day, url, photo_path, created_at}]
  plans: [],
  nudges: [],
  bets: null,           // apuestas (null hasta cargarlas o si falta la migración v10)
  bugs: undefined,      // fallos reportados (undefined sin cargar, null si falta la migración v18)
  shop: null,           // tienda {open, balance, orders, skins, duels, crazy} (null si falta la migración v29; duels y crazy, la v30)
  stories: [],          // [{id, player, url, created_at}] de las últimas 24 h, sin contar las de fichar
  excuses: [],
  reactions: [],
  kudos: [],
  messages: [],         // [{id, player, body, url, created_at, reply_to, pinned_at, pinned_by}]
  messageCounts: {},
  challenges: [],
  dinner: undefined,    // fecha de la cena de Navidad (null sin decidir; undefined si falta la migración v31)
  stats: null,
  view: "login",
  prevView: "home",
  // UI
  rankFilter: "season",
  profileName: null,
  medalsFor: null,
  statsFor: null,
  heatFor: null,
  heatYear: null,
  reactOpen: null,
  replyTo: null,
  appealOpen: null,
  chatPhoto: null,
  photoBlob: null,
  lightbox: null,       // {list:[checkins], i}
  lastVisit: null,
};

export const playerIndex = (name) => Math.max(0, state.players.findIndex((p) => p.name === name));
// Lo que lleva encima cada uno por la tienda: { avatar, mote, cromo, corona, escudo, fijar }
export const effectOn = (name, kind) => state.shop?.orders.find((o) => o.target === name && o.kind === kind && Date.parse(o.ends_at) > Date.now()) || null;
// Un reto: cumplido, devuelto, en plazo, de gallina (3 días tras no cumplirlo) o pasado
export const HEN = 3 * 86400000;
export function retoState(o) {
  const end = Date.parse(o.ends_at), now = Date.now();
  return o.done_at ? "done" : state.shop.orders.some((x) => x.back_of === o.id) ? "back" : now < end ? "open" : now < end + HEN ? "gallina" : "over";
}
export const retoOn = (name) => state.shop?.orders.find((o) => o.kind === "reto" && o.target === name && ["open", "gallina"].includes(retoState(o))) || null;
export const skinOf = (name) => effectOn(name, "cromo")?.body || state.shop?.skins.find((s) => s.player === name && s.worn)?.skin || null;
export const avatarOf = (name) => (effectOn(name, "avatar") ? null : state.players.find((p) => p.name === name)?.avatar || null);
// raw: el suyo de verdad, sin maldades
export const styleOf = (name, raw = false) => {
  const fake = !raw && effectOn(name, "avatar");
  if (fake) { const [emoji, color] = fake.body.split("|"); return { emoji, color }; }
  const p = state.players.find((x) => x.name === name);
  return { emoji: p?.emoji || null, color: p?.color || null };
};

// Funciones globales que registra app.js (evita dependencias circulares)
export const app = { refresh: null, renderAll: null, go: null, back: null, fail: null, openProfile: null, openLightbox: null };
