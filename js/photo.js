/* ------------------------------------------------------------------ */
/*  ELEGIR FOTO: «Hacer foto» abre la cámara y «Galería» las fotos      */
/*  La cámara y la galería son siempre las del móvil. En el ordenador   */
/*  se abre directamente la ventana de archivos.                        */
/* ------------------------------------------------------------------ */
import { icon } from "./icons.js";

const mobile = matchMedia("(pointer: coarse)").matches;
let pop = null;

function ask(camera, multiple, onFiles, selfie = false) {
  const inp = document.createElement("input");
  inp.type = "file";
  inp.accept = "image/*";
  if (camera) inp.setAttribute("capture", selfie ? "user" : "environment");
  else inp.multiple = multiple;
  inp.onchange = () => { if (inp.files.length) onFiles([...inp.files]); };
  inp.click();
}
const buttons = `<button type="button" class="pk-b" data-pk="cam">${icon("camera")}<b>Hacer foto</b></button><button type="button" class="pk-b" data-pk="gal">${icon("image")}<b>Galería</b></button>`;

// Los dos botones dentro de una hoja (al subir un entreno)
export const photoButtons = () => `<div class="pk-row" data-pk-row>${mobile ? buttons : `<button type="button" class="pk-b" data-pk="gal">${icon("image")}<b>Elegir foto</b></button>`}</div>`;
export const askFrom = (btn, onFiles, selfie) => ask(btn.dataset.pk === "cam", false, onFiles, selfie);

// Lo mismo, en una ventanita por encima de lo que haya
export const photoPickOpen = () => !!pop;
export function closePhotoPick() { pop?.remove(); pop = null; }
export function pickPhoto(onFiles, { multiple = false, selfie = false } = {}) {
  if (!mobile) return ask(false, multiple, onFiles);
  closePhotoPick();
  pop = document.createElement("div");
  pop.className = "pk-pop";
  pop.innerHTML = `<div class="pk-box" role="dialog" aria-modal="true" aria-label="Elegir foto"><div class="sheet-grip"></div><div class="pk-row">${buttons}</div><button type="button" class="btn ghost wide" data-pk="no">Cancelar</button></div>`;
  pop.onclick = (e) => {
    e.stopPropagation();
    const b = e.target.closest("[data-pk]");
    if (!b && e.target !== pop) return;
    closePhotoPick();
    if (b && b.dataset.pk !== "no") ask(b.dataset.pk === "cam", multiple, onFiles, selfie);
  };
  document.body.appendChild(pop);
}
