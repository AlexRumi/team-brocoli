// Reglamento Oficial v1.1 — v1.0 íntegro salvo la cena (cambio acordado: el Fucking Loser paga la mitad, sin tope)
import { CONFIG } from "../config.js";
import { GOAL } from "./state.js";
import { esc, niceDay } from "./util.js";

export function RULES_HTML() {
  return `
    <div class="doc-head"><b>REGLAMENTO OFICIAL</b><span>Sistema de control de asistencia al gimnasio · Versión 1.1</span></div>

    <h3>1. Objetivo</h3>
    <p>Esta aplicación tiene como finalidad registrar y controlar la asistencia al gimnasio de todos los integrantes del grupo. El objetivo es fomentar la constancia, la motivación y el compromiso, todo ello acompañado de una sana competición entre amigos.</p>
    <p>La aplicación es de uso colectivo. Todos los integrantes están sujetos a las mismas normas.</p>

    <h3>2. Registro de asistencia</h3>
    <p>Cada integrante deberá registrar sus entrenamientos en la aplicación. Se contemplan tres situaciones:</p>
    <ul>
      <li><b>ASISTENCIA:</b> el integrante ha acudido al gimnasio.</li>
      <li><b>FALTA:</b> el integrante no ha acudido al gimnasio sin justificación.</li>
      <li><b>JUSTIFICADA:</b> existe un motivo válido para no asistir.</li>
    </ul>
    <p>Las faltas justificadas no computarán para el ranking de ausencias.</p>
    <p class="muted small">En la app: el mínimo es de <b>${GOAL} entrenamientos por semana</b> (lunes a domingo). Cada entrenamiento que falte para llegar al mínimo es 1 falta. Cada día justificado baja el mínimo de esa semana en 1.</p>
    <p class="muted small"><b>Juicio:</b> cada justificación se vota en el chat durante ${CONFIG.JUDGE_HOURS ?? 48} h. Decide la mayoría de los compañeros (o, al cerrar, quien tenga más votos; empate = se acepta). Mientras se vota, no cuenta como falta. Si sale rechazada, el acusado tiene <b>un último recurso</b>, hasta 4 días después de pedirla: escribe su alegato y se vota otra vez. Si lo pierde, falta firme.</p>

    <h3>3. Entrenamientos individuales y grupales</h3>
    <p>Se permite acudir al gimnasio tanto en grupo como individualmente. No es obligatorio entrenar acompañado para que una asistencia sea válida.</p>
    <p>Sin embargo, toda asistencia deberá demostrarse mediante alguna prueba:</p>
    <ul>
      <li>Fotografía en el gimnasio.</li>
      <li>Fotografía con algún compañero.</li>
      <li>Otra prueba que permita verificar el entrenamiento.</li>
    </ul>
    <p>Las pruebas deberán corresponder al día del entrenamiento.</p>
    <p><b>IMPORTANTE:</b> decir que has ido al gimnasio no equivale a demostrar que has ido.</p>
    <p class="muted small">En la app no se puede subir un entreno sin foto. Se sube el mismo día, con margen hasta las 2:00 de la madrugada.</p>

    <h3>4. Sistema de faltas y sanciones</h3>
    <p>El integrante que acumule el mayor número de faltas injustificadas durante el periodo establecido (${esc(niceDay(CONFIG.SEASON_START))} – ${esc(niceDay(CONFIG.SEASON_END))}) será declarado oficialmente: <b>FUCKING LOSER DEL PERIODO</b>.</p>
    <p>Como consecuencia, deberá pagar <b>la mitad de la cena</b> del grupo. Condiciones de la cena:</p>
    <ul>
      <li>El ganador del título de Fucking Loser pagará <b>la mitad del total</b> de la cena. La otra mitad se reparte entre el resto.</li>
      <li>No hay presupuesto máximo.</li>
      <li>La cena deberá organizarse de común acuerdo.</li>
      <li>Si existe empate, cada uno de los implicados pagará la mitad de la cena. Si empatan más de dos, pagarán entre ellos la cena entera a partes iguales.</li>
    </ul>

    <h3>5. Categorías y reconocimientos</h3>
    <ul>
      <li><b>👑 REY DEL GYM:</b> integrante con mayor número de asistencias válidas.</li>
      <li><b>💀 FUCKING LOSER:</b> integrante con mayor número de faltas injustificadas.</li>
      <li><b>🔥 EL MÁS CONSTANTE:</b> integrante con la mejor racha de entrenamientos.</li>
      <li><b>👻 EL FANTASMA:</b> integrante con más cancelaciones de última hora.</li>
      <li><b>🚀 EL COMEBACK:</b> integrante que más haya mejorado su asistencia respecto al periodo anterior.</li>
      <li><b>📣 EL MOTIVADOR:</b> integrante que más contribuya a animar al resto del grupo.</li>
    </ul>
    <p class="muted small">En la app: la racha son semanas seguidas cumpliendo el mínimo. El Fantasma suma las excusas que no colaron en el juicio y las veces que alguien se baja de "Hoy voy" el mismo día (hay 10 minutos para deshacer un error). Olvidarse de la app no cuenta. El Comeback compara el último mes cerrado con el anterior. El Motivador suma ánimos 💪 dados en fotos ajenas y mensajes en el chat.</p>

    <h3>6. Clasificaciones</h3>
    <p>Las clasificaciones se actualizarán conforme se registren las asistencias y ausencias. Cada integrante podrá consultar:</p>
    <ul>
      <li>Su número de entrenamientos.</li>
      <li>Sus faltas acumuladas.</li>
      <li>Su porcentaje de asistencia.</li>
      <li>Su posición en los rankings.</li>
      <li>Su historial de actividad.</li>
    </ul>
    <p>Los resultados deberán ser transparentes y consultables por todos los integrantes.</p>

    <h3>7. Normas generales</h3>
    <ol>
      <li>Todos los integrantes tienen las mismas obligaciones.</li>
      <li>No se permite registrar entrenamientos falsos.</li>
      <li>Las asistencias deberán estar justificadas mediante pruebas.</li>
      <li>No se podrán modificar registros ajenos sin autorización.</li>
      <li>Las excusas no justificadas no eliminan una falta.</li>
      <li>Las decisiones dudosas se resolverán entre los integrantes.</li>
      <li>El objetivo es competir, divertirse y conseguir que todos entrenen más.</li>
    </ol>

    <h3>8. Acceso a la aplicación</h3>
    <p>Todos los integrantes podrán acceder a la aplicación mediante un código QR que dirigirá directamente a su página web. La aplicación estará disponible para añadirla a la pantalla de inicio del móvil.</p>
    <p>Cada integrante será responsable de registrar correctamente su actividad.</p>

    <h3>9. Disposición final</h3>
    <p>El presente reglamento entra en vigor desde su publicación. Toda persona que forme parte del grupo acepta participar bajo estas normas.</p>

    <p class="motto">LA CONSTANCIA SE DEMUESTRA.<br>LAS EXCUSAS SE REGISTRAN.</p>
    <p class="sign">Firmado: La administración del gimnasio más exigente entre amigos.</p>`;
}
