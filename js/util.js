/* ------------------------------------------------------------------ */
/*  Utilidades comunes: fechas (siempre hora de Madrid), texto, fotos   */
/* ------------------------------------------------------------------ */
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });
export const timeFmt = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });
export const hourMadrid = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
export const whenFmt = (d) => new Date(d).toLocaleString("es-ES", { timeZone: "Europe/Madrid", weekday: "short", hour: "2-digit", minute: "2-digit" });
export const todayStr = () => dayFmt.format(new Date());
export const dayOfTs = (ts) => dayFmt.format(new Date(ts));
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
