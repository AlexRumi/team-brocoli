// =================================================================
//  TEAM BRÓCOLI · Edge Function "brocoli-push"
//  La llama SOLO la base de datos (triggers y recordatorio de las 21:00)
//  con la cabecera x-hook-secret. Busca los móviles suscritos de cada
//  destinatario, respeta sus preferencias y envía el aviso: por Firebase a
//  la app de Android ("fcm:…") y con Web Push al resto (iPhone y navegador).
//  Secretos: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, PUSH_HOOK_SECRET
//  y FIREBASE_SERVICE_ACCOUNT (el JSON de la cuenta de servicio, entero)
//  Desactiva "Verify JWT" en esta función: la protege el secreto.
// =================================================================
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
webpush.setVapidDetails(env("VAPID_SUBJECT"), env("VAPID_PUBLIC_KEY"), env("VAPID_PRIVATE_KEY"));

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
  db: { schema: "brocoli" },
});

const KINDS = ["plan", "juicio", "reminder", "nudge", "chat", "bug"];

// ---------- Firebase (app de Android) ----------
type Account = { project_id: string; client_email: string; private_key: string };
const account: Account | null = (() => {
  try { return JSON.parse(env("FIREBASE_SERVICE_ACCOUNT")); } catch { return null; }
})();
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let access = { token: "", until: 0 };   // vale una hora: se reutiliza mientras la función siga despierta

async function accessToken(a: Account): Promise<string> {
  if (access.token && Date.now() < access.until) return access.token;
  const now = Math.floor(Date.now() / 1000), enc = new TextEncoder();
  const head = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = b64url(enc.encode(JSON.stringify({
    iss: a.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  })));
  const der = Uint8Array.from(atob(a.private_key.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(`${head}.${claims}`)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`acceso a Firebase: ${res.status} ${await res.text()}`);
  const j = await res.json();
  access = { token: j.access_token, until: Date.now() + (j.expires_in - 300) * 1000 };
  return access.token;
}

// Devuelve "ok", "dead" (la app se desinstaló) o "error"
async function sendFcm(a: Account, bearer: string, token: string, data: Record<string, string>): Promise<string> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    // Solo datos: el aviso lo pinta la app. Prioridad alta para que llegue con el móvil en reposo.
    body: JSON.stringify({ message: { token, data, android: { priority: "HIGH", ttl: "21600s" } } }),
  });
  if (res.ok) { await res.body?.cancel(); return "ok"; }
  const txt = await res.text();
  if (res.status === 404 || txt.includes("UNREGISTERED")) return "dead";
  console.error("fcm error", res.status, txt);
  return "error";
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });
  const secret = env("PUSH_HOOK_SECRET");
  if (!secret || req.headers.get("x-hook-secret") !== secret) return new Response("No autorizado", { status: 401 });

  let msg: { kind: string; to: string[]; title: string; body: string; url?: string };
  try { msg = await req.json(); } catch { return new Response("JSON no válido", { status: 400 }); }
  if (!KINDS.includes(msg.kind) || !Array.isArray(msg.to) || !msg.to.length) return new Response("Datos no válidos", { status: 400 });

  const { data: subs, error } = await db.from("push_subscriptions")
    .select("endpoint,player,p256dh,auth,prefs").in("player", msg.to);
  if (error) return new Response(error.message, { status: 500 });

  const payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url || "./", tag: msg.kind });
  const dead: string[] = [];
  let sent = 0;
  // Quien tiene la app de Android no recibe además el aviso web en un Android
  const isApp = (s: { endpoint: string }) => s.endpoint.startsWith("fcm:");
  const withApp = new Set((subs ?? []).filter(isApp).map((s) => s.player));
  const targets = (subs ?? []).filter((s) => s.prefs?.[msg.kind] !== false && (isApp(s) || !(withApp.has(s.player) && s.prefs?.device === "android")));
  let bearer = "";
  if (targets.some(isApp)) {
    if (!account) console.error("Falta el secreto FIREBASE_SERVICE_ACCOUNT o no es un JSON válido");
    else bearer = await accessToken(account).catch((err) => { console.error((err as Error).message); return ""; });
  }
  const data = { kind: msg.kind, title: String(msg.title ?? ""), body: String(msg.body ?? ""), url: msg.url || "./" };
  await Promise.all(targets.map(async (s) => {
    if (isApp(s)) {
      if (!account || !bearer) return;
      const r = await sendFcm(account, bearer, s.endpoint.slice(4), data).catch((err) => { console.error("fcm error", (err as Error).message); return "error"; });
      if (r === "ok") sent++;
      if (r === "dead") dead.push(s.endpoint);
      return;
    }
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600, urgency: "normal" });
      sent++;
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) dead.push(s.endpoint); // el móvil ya no acepta esta suscripción
      else console.error("push error", code, (err as Error).message);
    }
  }));
  if (dead.length) await db.from("push_subscriptions").delete().in("endpoint", dead);

  return Response.json({ sent, removed: dead.length });
});
