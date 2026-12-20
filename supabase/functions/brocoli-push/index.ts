// =================================================================
//  TEAM BRÓCOLI · Edge Function "brocoli-push"
//  La llama SOLO la base de datos (triggers y recordatorio de las 21:00)
//  con la cabecera x-hook-secret. Busca los móviles suscritos de cada
//  destinatario, respeta sus preferencias y envía el aviso con Web Push.
//  Secretos: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, PUSH_HOOK_SECRET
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

const KINDS = ["plan", "juicio", "reminder", "nudge", "chat"];

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Método no permitido", { status: 405 });
  const secret = env("PUSH_HOOK_SECRET");
  if (!secret || req.headers.get("x-hook-secret") !== secret) return new Response("No autorizado", { status: 401 });

  let msg: { kind: string; to: string[]; title: string; body: string; url?: string };
  try { msg = await req.json(); } catch { return new Response("JSON no válido", { status: 400 }); }
  if (!KINDS.includes(msg.kind) || !Array.isArray(msg.to) || !msg.to.length) return new Response("Datos no válidos", { status: 400 });

  const { data: subs, error } = await db.from("push_subscriptions")
    .select("endpoint,p256dh,auth,prefs").in("player", msg.to);
  if (error) return new Response(error.message, { status: 500 });

  const payload = JSON.stringify({ title: msg.title, body: msg.body, url: msg.url || "./", tag: msg.kind });
  const dead: string[] = [];
  let sent = 0;
  await Promise.all((subs ?? []).filter((s) => s.prefs?.[msg.kind] !== false).map(async (s) => {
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
