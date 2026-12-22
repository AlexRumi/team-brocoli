/* ------------------------------------------------------------------ */
/*  NOTIFICACIONES PUSH                                                 */
/*  - Suscribe este móvil con Web Push y guarda la suscripción en        */
/*    Supabase (ligada a la sesión: al cerrar sesión se borra sola).     */
/*  - En iPhone solo funciona con la app instalada en la pantalla de     */
/*    inicio (iOS 16.4 o posterior).                                     */
/*  - En la demo no hay push real: "Probar" lanza un aviso local.        */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { state, DEMO } from "./state.js";
import { toast } from "./util.js";

const KEY = "brocoli-push";   // {me, on, prefs} de este móvil
export const PUSH_KINDS = [
  { key: "plan", t: "Alguien va hoy", d: "Cuando otro brócoli se apunta para hoy" },
  { key: "juicio", t: "Juicios", d: "Juicio o recurso pendiente de tu voto" },
  { key: "reminder", t: "Recordatorio 21:00", d: "Si te apuntaste y no has subido tu entreno, o te juegas una falta" },
  { key: "nudge", t: "Toques y reacciones", d: "Cuando te dan un toque o reaccionan a tu story" },
  { key: "chat", t: "Chat", d: "Mensajes nuevos: solo ves el último, no se acumulan" },
];
const DEFAULT_PREFS = Object.fromEntries(PUSH_KINDS.map((k) => [k.key, true]));

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const hasPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    if (s && s.me === state.me) return { on: !!s.on, prefs: { ...DEFAULT_PREFS, ...s.prefs } };
  } catch {}
  return { on: false, prefs: { ...DEFAULT_PREFS } };
}
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify({ me: state.me, ...s })); } catch {} };
export const pushSettings = load;
// Al cambiar de nombre, los avisos de este móvil siguen activados
export function renamePushLocal(from, to) {
  try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s?.me === from) localStorage.setItem(KEY, JSON.stringify({ ...s, me: to })); } catch {}
}
export function clearPushLocal() { try { localStorage.removeItem(KEY); } catch {} }

// "ok" | "ios-install" | "unsupported" | "denied" | "not-configured"
export function pushStatus() {
  if (isIOS() && !isStandalone()) return "ios-install";
  if (!("Notification" in window)) return "unsupported";
  if (!DEMO && !hasPush()) return "unsupported";
  if (!DEMO && Notification.permission === "denied") return "denied";
  if (!DEMO && !CONFIG.VAPID_PUBLIC_KEY) return "not-configured";
  return "ok";
}

function keyToBytes(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentSub(create) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub && create) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(CONFIG.VAPID_PUBLIC_KEY) });
  return sub;
}

async function sync(prefs) {
  if (DEMO) return state.backend.savePush(state.me, state.token, null, prefs);
  const sub = await currentSub(true);
  await state.backend.savePush(state.me, state.token, sub.toJSON(), prefs);
}

export async function setPushOn(on) {
  const s = load();
  if (on) {
    const perm = await Notification.requestPermission().catch(() => "default");
    if (DEMO) { save({ ...s, on: true }); toast("🔔 Activadas (en la demo no llegan avisos reales: usa Probar)", "good"); return true; }
    if (perm !== "granted") { toast(perm === "denied" ? "Has bloqueado los avisos. Actívalos en los ajustes del móvil." : "Sin permiso no puedo avisarte", "bad"); return false; }
    await sync(s.prefs);
    save({ ...s, on: true });
    toast("🔔 Notificaciones activadas", "good");
  } else {
    if (!DEMO) {
      const sub = await currentSub(false).catch(() => null);
      if (sub) {
        await state.backend.deletePush(state.me, state.token, sub.endpoint).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
    }
    save({ ...s, on: false });
  }
  return true;
}

export async function setPushPref(kind, value) {
  const s = load();
  s.prefs[kind] = value;
  save(s);
  if (s.on) await sync(s.prefs);
}

// Al entrar: si este móvil tenía los avisos activados, vuelve a guardar la
// suscripción (por si el navegador la renovó o es una sesión nueva).
export async function refreshPush() {
  const s = load();
  if (!s.on || pushStatus() !== "ok" || Notification.permission !== "granted") return;
  try { await sync(s.prefs); } catch (err) { console.warn("push", err); }
}

// Solo demo: enseña cómo se vería un aviso
export async function testPush() {
  const title = "🥦 Fran va hoy al gym";
  const body = "A las 19:00. ¿Te apuntas?";
  try {
    if (Notification.permission !== "granted") throw new Error("sin permiso");
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(no, 1500))]);
    await reg.showNotification(title, { body, icon: "icon-192.png", badge: "badge-96.png", tag: "test", data: { url: "./?go=home" } });
    toast("Aviso enviado: míralo en tus notificaciones", "good");
  } catch {
    toast(`🔔 ${title} — ${body}`, "good");
  }
}
