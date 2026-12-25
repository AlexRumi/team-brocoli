/* ------------------------------------------------------------------ */
/*  Componentes visuales reutilizables: avatares, medallas, gráficos,   */
/*  hojas inferiores, celebraciones y la mascota.                       */
/* ------------------------------------------------------------------ */
import { state, avatarOf, styleOf, playerIndex } from "./state.js";
import { $, esc, vibrate } from "./util.js";

// Colores de fondo del avatar (el jugador puede elegir otro en su perfil)
export const AV_COLORS = ["#7dc242", "#f5c542", "#4fb3d9", "#e5735b", "#b38cf0", "#56c9a0", "#e0a458", "#7f9cf5", "#f27fb2", "#9aa5b1"];
// Emoji de serie de cada brócoli hasta que elija el suyo
export const DEFAULT_EMOJIS = ["🦍", "🐻", "🦁", "🐺", "🐗", "🦬", "🐂", "🦏"];
// Emojis para elegir en el perfil
export const EMOJI_SETS = [
  { name: "Bestias", list: ["🦍", "🐻", "🦁", "🐺", "🐗", "🦬", "🐂", "🦏", "🐯", "🦈", "🐊", "🦅", "🐲", "🦖", "🐙", "🦧"] },
  { name: "Gym", list: ["💪", "🏋️", "🔥", "⚡", "🏆", "👑", "🥇", "🚀", "💯", "🎯", "🥊", "🏃", "🚴", "🧗", "⛹️", "🤸"] },
  { name: "Brócoli y comida", list: ["🥦", "🥑", "🥩", "🍗", "🍳", "🥚", "🍌", "🥜", "🍕", "🍔", "🌮", "🍩", "🍺", "🧃", "☕", "🌶️"] },
  { name: "Caras", list: ["😎", "🤠", "🥸", "🤓", "😤", "🤬", "😈", "👹", "💀", "👻", "🤡", "🤖", "👽", "🦸", "🥷", "🧌"] },
];
export const defaultEmoji = (name) => DEFAULT_EMOJIS[playerIndex(name) % DEFAULT_EMOJIS.length];
export const defaultColor = (name) => AV_COLORS[playerIndex(name) % AV_COLORS.length];
export const avatarLook = (name, raw = false) => {
  const st = styleOf(name, raw);
  return { emoji: st.emoji || defaultEmoji(name), color: /^#[0-9a-f]{6}$/i.test(st.color || "") ? st.color : defaultColor(name) };
};

export function avatar(name, size = 40, cls = "") {
  const url = avatarOf(name);
  const st = state.stats?.byName?.[name];
  const ring = st && state.stats.reyWho.includes(name) ? "gold" : st && state.stats.loserWho.includes(name) ? "red" : "";
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.56)}px`;
  if (url) return `<span class="av ${ring} ${cls}" style="${style}"><img src="${esc(url)}" alt="" loading="lazy"></span>`;
  const { emoji, color } = avatarLook(name);
  return `<span class="av emo ${ring} ${cls}" style="${style};--avc:${color}" role="img" aria-label="${esc(name || "")}"><i>${esc(emoji)}</i></span>`;
}

// Avatar suelto (para el editor): emoji y color dados
export const avatarPreview = (emoji, color, size = 96) =>
  `<span class="av emo" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.56)}px;--avc:${color}"><i>${emoji}</i></span>`;

// Mascota del Team Brócoli (logo del grupo, sin texto)
export const mascot = (size = 44) => `<img class="mascot" src="mascot.webp" alt="" aria-hidden="true" height="${size}" style="height:${size}px;width:auto">`;

/* ---------------- Medallas ---------------- */
const TIERS = {
  bronze: ["#e3a36b", "#a8622c"], silver: ["#eef2f6", "#9aa5b1"], gold: ["#ffe27a", "#d49b12"],
  green: ["#b6ec7a", "#4f8a1f"], red: ["#ff8f7a", "#b3261e"], legend: ["#b6ec7a", "#d49b12"],
};
const SHAPES = {
  hex: "M32 3l25 14.5v29L32 61 7 46.5v-29z",
  shield: "M32 3l24 8v19c0 15-11 25-24 31C19 55 8 45 8 30V11z",
  star: "M32 3l7.6 15.4L57 21l-12.5 12.2L47.5 51 32 42.8 16.5 51l3-17.8L7 21l17.4-2.6z",
  crown: "M32 4a28 28 0 1 1 0 56a28 28 0 1 1 0-56z",
};
let medalSeq = 0;
export function medalSvg(m, size = 64) {
  const id = "md" + medalSeq++;
  const [a, b] = m.done ? TIERS[m.tier] : ["#3a3a3a", "#232323"];
  const ink = m.done ? (m.tier === "red" ? "#fff" : "#151515") : "#6b6b6b";
  const inner = m.label
    ? `<text x="32" y="${m.label.length > 2 ? 39 : 40}" text-anchor="middle" font-family="Barlow Condensed, sans-serif" font-weight="800" font-size="${m.label.length > 2 ? 20 : 24}" fill="${ink}">${esc(m.label)}</text>`
    : `<text x="32" y="41" text-anchor="middle" font-size="22" ${m.done ? "" : 'opacity=".35" filter="grayscale(1)"'}>${m.glyph}</text>`;
  const laurel = m.shape === "crown" && m.done ? `<path d="M14 40q-4-10 2-20M50 40q4-10-2-20" stroke="${ink}" stroke-width="2" fill="none" opacity=".35" stroke-linecap="round"/>` : "";
  return `<svg class="medal ${m.done ? "on" : "off"}" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <path d="${SHAPES[m.shape]}" fill="url(#${id})" stroke="${m.done ? "rgba(255,255,255,.35)" : "#444"}" stroke-width="1.5"/>
    <path d="${SHAPES[m.shape]}" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="1" transform="translate(32 32) scale(.82) translate(-32 -32)"/>
    ${laurel}${inner}
    ${m.done ? "" : `<g transform="translate(44 44)"><circle r="8" fill="#161616" stroke="#444"/><path d="M-3 -1v-2a3 3 0 0 1 6 0v2M-4 -1h8v5h-8z" stroke="#888" stroke-width="1.4" fill="none"/></g>`}
  </svg>`;
}

/* ---------------- Gráfico de barras (una serie) ---------------- */
// data: [{label, value, hi?, title?}] ; hi = destacar (mes actual / tú)
export function barChart(data, { height = 140, unit = "", goalLine = null } = {}) {
  if (!data.length) return '<p class="muted small">Sin datos todavía.</p>';
  const max = Math.max(1, goalLine || 0, ...data.map((d) => d.value));
  const W = 320, H = height, top = 18, bottom = 22, gap = 6;
  const bw = Math.max(6, (W - gap * (data.length - 1)) / data.length);
  const scale = (v) => ((H - top - bottom) * v) / max;
  const bars = data.map((d, i) => {
    const h = Math.max(d.value ? 4 : 0, scale(d.value));
    const x = i * (bw + gap), y = H - bottom - h;
    const r = Math.min(4, bw / 2, h);
    return `<g class="bar ${d.hi ? "hi" : ""}"><title>${esc(d.title || `${d.label}: ${d.value} ${unit}`)}</title>
      <rect x="${x}" y="${top}" width="${bw}" height="${H - top - bottom}" fill="transparent"/>
      ${h ? `<path d="M${x},${H - bottom}V${y + r}q0,-${r} ${r},-${r}H${x + bw - r}q${r},0 ${r},${r}V${H - bottom}z"/>` : ""}
      ${d.value && (d.hi || data.length <= 8) ? `<text x="${x + bw / 2}" y="${y - 5}" text-anchor="middle" class="bv">${d.value}</text>` : ""}
      <text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" class="bl">${esc(d.label)}</text></g>`;
  }).join("");
  const gl = goalLine ? `<line x1="0" x2="${W}" y1="${H - bottom - scale(goalLine)}" y2="${H - bottom - scale(goalLine)}" class="goal"/>` : "";
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img"><line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" class="axis"/>${gl}${bars}</svg>`;
}

// Barras horizontales para comparar integrantes
export function hBars(rows, { fmt = (v) => v, max } = {}) {
  const m = max ?? Math.max(1, ...rows.map((r) => r.value ?? 0));
  return `<div class="hbars">${rows.map((r) => `<div class="hb ${r.name === state.me ? "me" : ""}">
    ${avatar(r.name, 26)}<span class="hb-name">${esc(r.name)}</span>
    <div class="hb-track"><div style="width:${r.value == null ? 0 : Math.max(2, (100 * r.value) / m)}%"></div></div>
    <b class="hb-v">${r.value == null ? "–" : esc(fmt(r.value))}</b></div>`).join("")}</div>`;
}

export const progress = (pct, cls = "") => `<div class="pbar ${cls}"><div style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>`;

/* ---------------- Hojas inferiores y modales ---------------- */
export function openSheet(html, cls = "") {
  const fresh = $("#sheet").hidden;
  $("#sheetContent").innerHTML = html;
  $("#sheet").className = "sheet " + cls;
  $("#sheet").hidden = false;
  if (fresh) for (const el of [$("#sheetContent"), $("#sheetContent").parentElement]) el.scrollTop = 0; // que no se abra por donde se dejó la anterior
  document.body.classList.add("noscroll");
}
export function closeSheet() {
  $("#sheet").hidden = true;
  document.body.classList.remove("noscroll");
}

export function celebrate(big) {
  vibrate(big ? [60, 60, 120] : 60);
  const box = $("#confetti");
  const icons = big ? ["🥦", "💪", "🔥", "👑", "🎉"] : ["🥦", "💪"];
  const n = big ? 40 : 18;
  box.innerHTML = Array.from({ length: n }, () => {
    const left = Math.random() * 100, delay = Math.random() * 0.5, dur = 1.2 + Math.random() * 0.9;
    return `<span style="left:${left}%;animation-delay:${delay}s;animation-duration:${dur}s">${icons[Math.floor(Math.random() * icons.length)]}</span>`;
  }).join("");
  setTimeout(() => (box.innerHTML = ""), 2600);
}

// Ventana de logro desbloqueado
export function medalPopup(m, text) {
  const el = $("#medalPop");
  el.innerHTML = `<div class="mp-card">${medalSvg(m, 96)}<div class="mp-kicker">¡Nuevo logro!</div><div class="mp-name">${esc(m.name)}</div><div class="mp-desc">${esc(text || m.desc)}</div><button class="btn primary wide" data-close-pop>¡Vamos!</button></div>`;
  el.hidden = false;
  vibrate([40, 40, 80]);
}
