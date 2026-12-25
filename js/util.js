/* ------------------------------------------------------------------ */
/*  Utilidades comunes: fechas (siempre hora de Madrid), texto, fotos   */
/* ------------------------------------------------------------------ */
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

// Vuelve a pintar sin perder lo que se está escribiendo (los avisos en directo repintan en cualquier momento)
export function keepDrafts(root, render) {
  const drafts = $$("textarea, input:not([type=file], [type=checkbox], [type=radio])", root).map((el) => {
    const form = el.closest("[data-jappeal-form]");
    const sel = el.id ? "#" + CSS.escape(el.id) : form ? `[data-jappeal-form="${CSS.escape(form.dataset.jappealForm)}"] textarea` : null;
    return { sel, value: el.value, dirty: el.value !== el.defaultValue, focus: el === document.activeElement, start: el.selectionStart, end: el.selectionEnd };
  }).filter((d) => d.sel && (d.dirty || d.focus));
  // Los desplegables que estén abiertos (normas, perfil, premios…) siguen abiertos
  const folds = () => $$("details", root).map((el, i) => [el.id || `${i} ${$("summary", el)?.textContent.replace(/\d+/g, "")}`, el]);
  const wasOpen = new Map(folds().map(([k, el]) => [k, el.open]));
  render();
  for (const [k, el] of folds()) if (wasOpen.has(k)) el.open = wasOpen.get(k);
  for (const d of drafts) {
    const el = $(d.sel, root);
    if (!el) continue;
    if (d.dirty && el.value !== d.value) el.value = d.value;
    if (d.focus && el !== document.activeElement) {
      el.focus({ preventScroll: true });
      if (d.start != null) el.setSelectionRange(d.start, d.end);
    }
  }
}

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });
export const timeFmt = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });
export const hourMadrid = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
export const whenFmt = (d) => new Date(d).toLocaleString("es-ES", { timeZone: "Europe/Madrid", weekday: "short", hour: "2-digit", minute: "2-digit" });
export const todayStr = () => dayFmt.format(new Date());
// Lo de ayer se puede subir hasta las 2:00 de la madrugada: primer día que sigue abierto
export const lateNight = () => hourMadrid() < 2;
export const firstOpenDay = () => (lateNight() ? addDays(todayStr(), -1) : todayStr());
export const dayOfTs = (ts) => dayFmt.format(new Date(ts));
// Día al que cuenta algo hecho a esa hora: hasta las 2:00 de la madrugada sigue siendo el anterior
export const openDayOf = (ts) => dayOfTs(Date.parse(ts) - 7200000);
export const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const fmt = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => { const d = parseDay(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const mondayOf = (s) => { const d = parseDay(s); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return fmt(d); };
export const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
export const niceDay = (s) => parseDay(s).toLocaleDateString("es-ES", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
export const shortDay = (s) => parseDay(s).toLocaleDateString("es-ES", { timeZone: "UTC", day: "numeric", month: "short" });
export const monthName = (ym) => parseDay(ym + "-01").toLocaleDateString("es-ES", { timeZone: "UTC", month: "long" });
export const monthShort = (ym) => parseDay(ym + "-01").toLocaleDateString("es-ES", { timeZone: "UTC", month: "short" }).replace(".", "");
export const addMonths = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const maxDay = (a, b) => (a > b ? a : b);
export const minDay = (a, b) => (a < b ? a : b);
// Semana de lunes a domingo: "4–10 ene" · "28 dic–3 ene"
export const weekRange = (mon) => { const to = addDays(mon, 6); return `${mon.slice(0, 7) === to.slice(0, 7) ? parseDay(mon).getUTCDate() : shortDay(mon)}–${shortDay(to)}`; };
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const dowIndex = (s) => (parseDay(s).getUTCDay() + 6) % 7; // 0 = lunes

export function ago(ts) {
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return "ahora";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  const d = Math.floor(s / 86400);
  return d === 1 ? "ayer" : d < 7 ? `hace ${d} días` : shortDay(dayOfTs(ts));
}

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
export const uid = () => crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
export const joinNames = (arr) => arr.length <= 1 ? arr.join("") : arr.slice(0, -1).join(", ") + " y " + arr[arr.length - 1];
export const randName = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Los errores de conexión llegan en inglés
export const isOffline = (err) => /Failed to fetch|NetworkError|Load failed|network connection was lost/i.test(err?.message || "");
export const errText = (err) => (isOffline(err) ? "Sin conexión. No se ha perdido nada: prueba otra vez en un momento." : err?.message || String(err));
// Mensaje nuevo para mí. El resumen y las apuestas pagadas van a nombre de un jugador, pero son para todos
export const isNews = (m, me) => m.player !== me || /^(📋 Resumen|🎰 Apuestas|⚔️ Duelos|🎲 Semana loca)/u.test(m.body || "");

let toastTimer;
export function toast(msg, kind = "") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast " + kind;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3000);
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken() {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Reduce la foto para que suba rápido y no llene el almacén
export async function compressImage(file, maxSide, square = false) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  let src = bitmap;
  if (!src) {
    src = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error("No se pudo leer la imagen"));
      img.src = URL.createObjectURL(file);
    });
  }
  let sx = 0, sy = 0, w = src.width, h = src.height;
  if (square) { const s = Math.min(w, h); sx = (w - s) / 2; sy = (h - s) / 2; w = h = s; }
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext("2d").drawImage(src, sx, sy, w, h, 0, 0, canvas.width, canvas.height);
  return new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.8));
}

export const blobToDataURL = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });

export function vibrate(p) { try { navigator.vibrate?.(p); } catch {} }

// Milisegundos de las 00:00 (hora de Madrid) de un día AAAA-MM-DD
export function madridMidnightMs(day) {
  const guess = Date.parse(`${day}T00:00:00Z`);
  let off = 60;
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Madrid", timeZoneName: "shortOffset" })
      .formatToParts(new Date(guess)).find((p) => p.type === "timeZoneName")?.value || "";
    const m = name.match(/GMT([+-])(\d+)(?::(\d+))?/);
    if (m) off = (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
  } catch {}
  return guess - off * 60000;
}
// Partes de una cuenta atrás: { d, h, m, s, total }
export function countdownParts(targetMs, now = Date.now()) {
  const total = Math.max(0, targetMs - now);
  const sec = Math.floor(total / 1000);
  return { d: Math.floor(sec / 86400), h: Math.floor(sec / 3600) % 24, m: Math.floor(sec / 60) % 60, s: sec % 60, total };
}

/* Fecha en que se hizo una foto (YYYY-MM-DD), leída ANTES de comprimirla,
   porque al comprimir se pierden los datos EXIF. Orden de preferencia:
   EXIF DateTimeOriginal (cámara) → fecha del archivo si es claramente
   anterior a ahora (capturas). null si no se sabe. */
export async function photoDay(file) {
  try {
    const exif = await exifDate(file);
    if (exif) return exif;
  } catch {}
  const lm = file.lastModified;
  if (lm && Date.now() - lm > 10 * 60 * 1000) return dayOfTs(new Date(lm).toISOString());
  return null;
}

async function exifDate(file) {
  const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null; // solo JPEG
  let p = 2;
  while (p + 4 < v.byteLength) {
    const marker = v.getUint16(p), len = v.getUint16(p + 2);
    if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966) return tiffDate(v, p + 10); // "Exif"
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break;
    p += 2 + len;
  }
  return null;
}

function tiffDate(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = (o) => v.getUint16(t + o, le), u32 = (o) => v.getUint32(t + o, le);
  const str = (o) => { let s = ""; for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(t + o + i)); return s; };
  const read = (ifd, want) => {
    const out = {};
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12, tag = u16(e);
      if (want.includes(tag)) out[tag] = tag === 0x8769 ? u32(e + 8) : str(u32(e + 8));
    }
    return out;
  };
  const ifd0 = read(u32(4), [0x0132, 0x8769]);
  const sub = ifd0[0x8769] ? read(ifd0[0x8769], [0x9003, 0x9004]) : {};
  const raw = sub[0x9003] || sub[0x9004] || ifd0[0x0132];
  const m = raw && /^(\d{4}):(\d{2}):(\d{2})/.exec(raw);
  return m && m[1] !== "0000" ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// La moneda de las apuestas: junto a un número sale el brócoli; en las frases se dice «brocoins»
export const BC = '<span class="bc" role="img" aria-label="brocoins">🥦</span>';
