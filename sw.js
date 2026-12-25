/* ------------------------------------------------------------------ */
/*  Service Worker de Team Brócoli                                     */
/*  - Permite instalar la app (PWA) y abrirla a pantalla completa.     */
/*  - Guarda SOLO los archivos de la propia app (HTML, CSS, JS,        */
/*    iconos, fuentes) para que abra rápido y muestre su pantalla      */
/*    aunque falle la red un momento.                                  */
/*  - NUNCA toca Supabase ni otros dominios: fichajes, ranking, chat   */
/*    y fotos siempre se piden en directo y necesitan internet.        */
/*  - Siempre intenta la red primero: al subir cambios a GitHub Pages  */
/*    los móviles cogen la versión nueva sin hacer nada.               */
/*  - Muestra las notificaciones push y abre la pantalla que indican.  */
/*  Si cambias la lista de archivos, sube el número de VERSION.        */
/* ------------------------------------------------------------------ */
const VERSION = "v52";
const CACHE = `team-brocoli-${VERSION}`;

// Rutas relativas a donde está este archivo: funcionan en https://usuario.github.io/repo/
const SHELL = [
  "./",
  "index.html",
  "bienvenida.html",
  "manifest.json",
  "style.css",
  "app.js",
  "cierre.js",
  "config.js",
  "logo.webp",
  "mascot.webp",
  "favicon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable.png",
  "apple-touch-icon.png",
  "badge-96.png",
  "badge-192.png",
  "fonts/barlow-condensed-latin-600-normal.woff2",
  "fonts/barlow-condensed-latin-700-normal.woff2",
  "fonts/barlow-condensed-latin-800-normal.woff2",
  "fonts/inter-latin-wght-normal.woff2",
  "js/supabase.js",
  "js/backend.js",
  "js/bets.js",
  "js/bugs.js",
  "js/cards.js",
  "js/chat.js",
  "js/court.js",
  "js/cover.js",
  "js/demo-bets.js",
  "js/demo-seed.js",
  "js/crazy.js",
  "js/demo-duels.js",
  "js/demo-shop.js",
  "js/duels.js",
  "js/face.js",
  "js/fame.js",
  "js/seasons.js",
  "js/futures.js",
  "js/gallery.js",
  "js/home.js",
  "js/icons.js",
  "js/live.js",
  "js/more.js",
  "js/museum.js",
  "js/pack.js",
  "js/photo.js",
  "js/push.js",
  "js/ranking.js",
  "js/rules-text.js",
  "js/shop.js",
  "js/skins.js",
  "js/state.js",
  "js/stats.js",
  "js/stories.js",
  "js/trials.js",
  "js/ui.js",
  "js/util.js",
];

const SHELL_SET = new Set(SHELL);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Uno a uno: si falta algún archivo, el resto se guarda igual y la instalación no falla.
    await Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("team-brocoli-") && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;                       // subir fotos, votar, fichar… van directos
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        // Supabase, CDN del QR, etc.: sin tocar
  if (!url.pathname.startsWith(new URL("./", self.location).pathname)) return; // solo esta app
  if (req.headers.has("range") || url.pathname.includes("/video/") || url.pathname.endsWith(".apk")) return; // el vídeo y la app de Android no se guardan

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Los archivos de la app salen de los guardados, sin esperar a internet. Las novedades llegan con
    // cada VERSION: el navegador la baja por detrás y la app se recarga sola (watchUpdates, en app.js).
    const rel = url.pathname.slice(new URL("./", self.location).pathname.length);
    if (SHELL_SET.has(rel || "./")) {
      const saved = await cache.match(rel || "./");
      if (saved) return saved;
    }
    try {
      // no-cache: pregunta siempre a GitHub si hay versión nueva (si no la hay, responde al momento)
      const res = await fetch(req, { cache: "no-cache" });
      if (res.ok && res.type === "basic") cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
      if (hit) return hit;
      if (req.mode === "navigate") {
        const page = url.pathname.endsWith("bienvenida.html") ? "bienvenida.html" : "index.html";
        const fallback = await cache.match(page) || await cache.match("./");
        if (fallback) return fallback;
      }
      throw err;
    }
  })());
});

/* ---------------- Notificaciones push ---------------- */
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(d.title || "Team Brócoli", {
    body: d.body || "",
    icon: "icon-192.png",
    badge: "badge-96.png",       // silueta blanca: Android la usa en la barra de estado
    tag: d.tag || undefined,       // un aviso del mismo tipo sustituye al anterior
    renotify: !!d.tag,
    data: { url: d.url || "./" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "./", self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(self.registration.scope));
    if (win) {
      await win.focus();
      win.postMessage({ type: "open", url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
