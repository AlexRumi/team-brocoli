/* ------------------------------------------------------------------ */
/*  ASPECTOS: los trajes del cromo de cada mes. Cambian el dibujo y      */
/*  nunca los números. Los precios de verdad están en la base de datos   */
/*  (_shop_skins, migración v29): si se cambian, en los dos sitios.      */
/* ------------------------------------------------------------------ */
import { esc, todayStr } from "./util.js";
import { avatar } from "./ui.js";

const svg = (body, box = "0 0 180 310", par = "none") => `<svg class="deco" viewBox="${box}" preserveAspectRatio="${par}" aria-hidden="true">${body}</svg>`;
const P = (cx, cy, r, a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
const ray = (n, f) => Array.from({ length: n }, (_, i) => f(i, (i * 2 * Math.PI) / n)).join("");

function knit() { // el punto del jersey
  const broc = [".###.", "#####", "#####", "..#..", "..#.."]; let s = "";
  const px = (x, y, c) => (s += `<path d="M${x} ${y}l2.5 2 2.5-2v3l-2.5 2-2.5-2z" fill="${c}"/>`);
  for (let k = 0; k < 40; k++) { const w = k % 4; px(k * 5, 148 + (w < 2 ? w : 4 - w) * 4, "#fff"); if (k % 2) px(k * 5, 186, "#fff"); }
  for (let b = 0; b < 6; b++) broc.forEach((r, y) => [...r].forEach((c, x) => c === "#" && px(5 + b * 33 + x * 5, 161 + y * 4.4, y < 3 ? "#9be04f" : "#e9f7d0")));
  return svg(s, "4 143 180 52", "xMidYMid slice");
}
const PALM = '<g fill="#22103a"><path d="M8 262C22 215 20 160 10 118l5-1c13 45 14 95 6 145z"/><path d="M12 119C-2 104-14 108-20 116 0 108 6 116 12 121 14 102 2 90-10 90 4 98 10 108 12 119 20 98 36 96 46 104 30 100 20 110 13 121 28 114 40 122 42 134 34 122 22 120 12 122z"/></g>';
const BATS = '<g fill="#0a040e"><path d="M0 262v-26l12-8 6 10 20-6 14 9 22-11 18 11 26-9 14 10 20-10 10 8 18-7v39z"/><path transform="translate(0 -38)" d="M96 14c5-6 9-4 11 0 2-3 4-3 6 0 2-4 6-6 11 0-5-1-6 3-7 6-3-2-5-2-7 2-2-4-4-4-7-2-1-3-2-7-7-6zM18 92c4-5 7-3 9 0 2-2 3-2 5 0 2-3 5-5 9 0-4-1-5 2-6 5-2-2-4-2-5 1-2-3-4-3-6-1-1-3-2-6-6-5z"/></g><g fill="#ff8a1f"><ellipse cx="30" cy="246" rx="15" ry="11"/><ellipse cx="150" cy="248" rx="12" ry="9"/></g><path d="M22 242l5-3 1 6zM38 242l-5-3-1 6zM22 249l5 2 3-2 3 2 5-2-4 5h-8zM143 245l5-3 1 5zM157 245l-5-3-1 5zM144 250l4 2 2-2 2 2 4-2-3 4h-6z" fill="#2a0f3d"/>';
const gala = () => svg(`<g stroke="#e9c662" fill="none">${Array.from({ length: 25 }, (_, i) => { const a = Math.PI + (i * Math.PI) / 24; return `<path d="M${P(135, 74, 47, a)}L${P(135, 74, 110, a)}" stroke-width="${i % 2 ? 0.7 : 1.8}" opacity="${i % 2 ? 0.4 : 0.65}"/>`; }).join("")}${[0, 1].map((m) => [7, 13, 19].map((r) => `<path d="${m ? `M180 ${310 - r}A${r} ${r} 0 0 0 ${180 - r} 310` : `M0 ${310 - r}A${r} ${r} 0 0 1 ${r} 310`}" stroke-width="1.4"/>`).join("")).join("")}</g>`);
function gema() { // talla esmeralda: marcos concéntricos cortados en facetas
  const oct = (k) => { const x0 = 14 * k, x1 = 180 - x0, y0 = 14 * k, y1 = 310 - y0, c = 30 - 4 * k; return [[x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]]; };
  const tone = [["#8ff5bd", "#c9ffe0", "#2fc27a", "#0f8a4d", "#066335", "#0a7440", "#1fa766", "#5fe3a0"], ["#3fd38a", "#6bebab", "#138f52", "#07633a", "#034a28", "#075a32", "#0f7d47", "#2bb874"]];
  let s = "";
  for (let k = 0; k < 2; k++) { const a = oct(k), b = oct(k + 1); for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; s += `<polygon points="${[a[i], a[j], b[j], b[i]].join(" ")}" fill="${tone[k][i]}" stroke="#d6ffe6" stroke-opacity=".35" stroke-width=".7"/>`; } }
  const t = oct(2);
  return svg(`${s}<polygon points="${t.join(" ")}" fill="#0a6a3b"/><polygon points="${t[7]} ${t[0]} ${t[1]} 28 210" fill="#1c9a5b" opacity=".55"/><polygon points="${t[2]} ${t[3]} 90 155" fill="#054d2a" opacity=".7"/><polygon points="${t[4]} ${t[5]} 90 155" fill="#128a4e" opacity=".45"/>`) + '<div class="luz"></div>';
}
function vidrio() {
  const cols = ["#c0282d", "#e2a11b", "#1f6fb5", "#2f8f3e", "#7a3fa0", "#d9681d", "#1a9aa3", "#8bc53f"];
  const s = ray(16, (i, a) => `<path d="M90 78L${P(90, 78, 330, a)}L${P(90, 78, 330, a + Math.PI / 8)}Z" fill="${cols[(i * 3) % 8]}" fill-opacity=".85"/>`) + ray(16, (i, a) => `<path d="M90 78L${P(90, 78, 330, a)}"/>`)
    + '<circle cx="90" cy="78" r="104" fill="none"/><circle cx="90" cy="78" r="66" fill="#f7c948"/>';
  return svg(`<g stroke="#14120f" stroke-width="3.5" stroke-linejoin="round">${s}</g>`) + '<div class="sombra"></div>';
}
function noche() {
  const fw = (x, y, r, c, n = 16) => `<g class="f" stroke="${c}" stroke-linecap="round" fill="${c}">${ray(n, (i, a) => { const k = i % 2 ? 0.7 : 1, [cx, cy] = P(x, y, r * k + 4, a).split(" "); return `<path d="M${P(x, y, r * 0.3 * k, a)}L${P(x, y, r * k, a)}" stroke-width="1.5"/><circle cx="${cx}" cy="${cy}" r="1.3" stroke="none"/>`; })}</g>`;
  let st = "", b = "";
  for (let i = 0; i < 34; i++) st += `<circle cx="${(i * 53) % 178}" cy="${(i * 37) % 190}" r="${0.5 + (i % 3) * 0.35}" fill="#fff" opacity="${0.4 + (i % 4) * 0.15}"/>`;
  [[0, 26, 34], [24, 20, 52], [42, 26, 26], [66, 18, 44], [82, 30, 30], [110, 18, 58], [126, 26, 36], [150, 30, 48]].forEach(([x, w, hh], n) => {
    const h = Math.round(hh * 0.48); b += `<path d="M${x} 310v-${h}h${w}v${h}z" fill="#0d0a24"/>`;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) if ((n + r * 2 + c) % 3 === 0 && 11 + r * 10 < h) b += `<rect x="${x + 4 + c * 7}" y="${310 - h + 7 + r * 10}" width="3" height="4" fill="#ffd97a"/>`;
  });
  return svg(st + fw(64, 26, 17, "#ffd45e") + fw(166, 128, 17, "#8bd346") + fw(160, 14, 13, "#ff7fa6", 12) + fw(16, 150, 14, "#7fd8ff", 12) + b, "0 0 180 310", "xMidYMax slice");
}
// El sello de lacre del acta: dentro va la media
const LACRE = '<svg class="lacre" viewBox="0 0 80 80" aria-hidden="true"><path d="M22 48l-8 30 13-6 7 8 6-26zM58 48l8 30-13-6-7 8-6-26z" fill="#4f8a1f"/><path d="M40 3c8 0 9 5 16 7s13 3 15 10-1 10 0 17-1 13-7 17-8 9-15 12-13 1-20-1-14-3-18-9-2-12-4-18 0-13 5-18 8-8 14-12 8-5 14-5z" fill="#a31d1d"/><circle cx="40" cy="38" r="24" fill="#8a1414"/><circle cx="40" cy="38" r="24" fill="none" stroke="#d1504a" stroke-width="1.5"/></svg>';

// g: brillo del sobre y grupo · on: cuándo se vende · pre: va antes de la cabecera
export const SKINS = {
  hierro: { t: "Hierro", p: 150, d: "Atornillado y con un disco de veinte." },
  obra: { t: "En obras", p: 150, d: "Lleva en obras desde enero." },
  ticket: { t: "Tique de la cena", p: 200, d: "Impuestos incluidos. Propina, no." },
  neon: { t: "Neón", p: 250, d: "Se ve desde la autovía." },
  pixel: { t: "Recreativa", p: 250, d: "Inserte moneda." },
  holo: { t: "Holográfico", p: 800, d: "El caro. Para presumir." },
  acta: { t: "Acta", p: 400, g: "cena", d: "Con sello de lacre y todo.", pre: '<div class="tit">Doy fe de esto</div>' },
  gala: { t: "Gran gala", p: 400, g: "cena", d: "Negro y oro. Se ruega etiqueta.", deco: gala() },
  lingote: { t: "Lingote", p: 400, g: "cena", d: "Pesa más que tú.", pre: '<div class="ley">Brócoli puro 999,9</div>' },
  noche: { t: "La noche del 30", p: 400, g: "cena", d: "Con fuegos artificiales.", deco: noche() },
  gema: { t: "Esmeralda", p: 500, g: "cena", d: "Tallada en verde brócoli.", deco: gema() },
  vidriera: { t: "Vidriera", p: 500, g: "cena", d: "Patrón de los que dicen que mañana van.", deco: vidrio() },
  amor: { t: "San Valentín", p: 300, g: "fecha", on: "Solo en febrero", d: "Para el que tengas en el espejo." },
  verano: { t: "Operación bikini", p: 300, g: "fecha", on: "De junio a agosto", d: "Llegas tarde, pero llegas.", deco: svg(PALM, "0 100 62 162", "xMinYMax meet") },
  hallo: { t: "Halloween", p: 300, g: "fecha", on: "La última semana de octubre", d: "Da más miedo tu asistencia.", deco: svg(BATS, "0 0 180 262", "xMidYMax meet") },
  navi: { t: "Jersey feo", p: 300, g: "fecha", on: "Solo en diciembre", d: "Regalo de tu tía.", deco: knit() },
};
const DATES = { amor: (m) => m === 2, verano: (m) => m >= 6 && m <= 8, hallo: (m, d) => m === 10 && d >= 25, navi: (m) => m === 12 };
export const onSale = (k) => { const [, m, d] = todayStr().split("-").map(Number); return !DATES[k] || DATES[k](m, d); };
export const TARA = { t: "Defectuoso", d: "El de los que más faltan" }; // no se vende: solo se le puede poner a otro
export const skinName = (k) => (k === "tara" ? TARA.t : SKINS[k]?.t || "");

// c: el cromo del mes · tier: «Oro», «Plata»… · stats: los seis números ya pintados
export function skinCard(c, key, tier, stats, big = false) {
  const s = SKINS[key] || {}, bad = key === "tara", name = `<div class="cr-name">${key === "vidriera" ? "San " : ""}${esc(c.name)}</div><div class="cr-role">${c.role}</div>`;
  const avg = `<div class="cr-avg">${key === "acta" ? LACRE : ""}<b>${c.avg}</b><small>${tier}</small></div>`;
  return `<div class="cromo nod ${bad ? "roto" : "s-" + key} ${big ? "big" : ""}">${bad ? '<div class="cr-tag">Defecto de fábrica</div>' : ""}<div class="cr-in">${s.deco || ""}${s.pre || ""}
  <div class="cr-top">${avg}${avatar(c.name, 72, "cr-av")}</div>${key === "vidriera" ? `<div class="cinta">${name}</div>` : name}<div class="cr-st">${stats}</div></div></div>`;
}
