// Reglamento Oficial v1.0 (la del estreno, 30/12/2026) — texto aprobado por Alex el 23/12/2026 (juicios, apuestas, empates y abandonos)
import { CONFIG } from "../config.js";
import { GOAL } from "./state.js";
import { esc, niceDay } from "./util.js";
import { SEASONS } from "./stats.js";

export function RULES_HTML() {
  return `
    <div class="doc-head"><b>REGLAMENTO OFICIAL</b><span>Sistema de control de asistencia al gimnasio · Versión 1.0</span></div>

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
    <p class="muted small">En la app: el mínimo es de <b>${GOAL} entrenamientos por semana</b> (lunes a domingo). Cada entrenamiento que falte para llegar al mínimo es 1 falta. Cada día justificado baja el mínimo de esa semana en 1. Las vacaciones (hasta 14 días seguidos) y las lesiones (sin máximo) se piden y se votan una sola vez. Quien entre con la temporada empezada cuenta desde el día en que se une.</p>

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

    <h3>4. Juicios</h3>
    <p>Las justificaciones y las denuncias se resolverán por votación en el chat, durante ${CONFIG.JUDGE_HOURS ?? 48} horas. El voto es definitivo y nadie podrá votar en su propio juicio.</p>
    <ul>
      <li><b>JUSTIFICACIÓN:</b> decide la mayoría de los compañeros. Si al cerrar no la hay, gana la opción con más votos; en caso de empate, se acepta. Mientras se vota, no cuenta como falta.</li>
      <li><b>DENUNCIA:</b> cualquier entrenamiento podrá denunciarse durante las primeras 24 horas. No votan ni el acusado ni quien denuncia; en caso de empate, es inocente.</li>
      <li><b>CULPABLE:</b> el entrenamiento no cuenta.</li>
      <li><b>INOCENTE:</b> quien denunció le paga 100 brocoins, o los que tenga. Antes de la temporada no se paga nada.</li>
      <li><b>ÚLTIMO RECURSO:</b> quien pierda podrá recurrir una sola vez, hasta 4 días después de haber pedido la justificación o de haberse presentado la denuncia. Escribe su alegato y se vota de nuevo. El segundo resultado es firme.</li>
    </ul>

    <h3>5. Sistema de faltas y sanciones</h3>
    <p>La competición de ${CONFIG.SEASON_END.slice(0, 4)} se divide en tres temporadas:</p>
    <ul>${SEASONS.map((s) => `<li><b>${s.n}.ª TEMPORADA:</b> ${esc(niceDay(s.from))} – ${esc(niceDay(s.to))}.</li>`).join("")}</ul>
    <p>Las faltas y la clasificación empezarán de cero en cada una. El integrante que acumule el mayor número de faltas injustificadas en una temporada será declarado oficialmente <b>FUCKING LOSER DE LA TEMPORADA</b>.</p>
    <p>Al terminar las tres, quien tenga la media de faltas más alta será declarado <b>FUCKING LOSER MÁXIMO</b>. Como consecuencia, deberá pagar <b>la mitad de la cena de Navidad</b> del grupo, que se celebrará en diciembre. Condiciones de la cena:</p>
    <ul>
      <li>El ganador del título de Fucking Loser máximo pagará <b>la mitad del total</b> de la cena. La otra mitad se reparte entre el resto.</li>
      <li>No hay presupuesto máximo.</li>
      <li>La cena deberá organizarse de común acuerdo.</li>
      <li>Si existe empate, cada uno de los implicados pagará la mitad de la cena. Si empatan más de dos, pagarán entre ellos la cena entera a partes iguales.</li>
      <li>Si empatan todos o nadie tiene faltas, la cena se pagará entre todos a partes iguales.</li>
      <li>Quien abandone el grupo a mitad de año seguirá contando para la cena con las faltas que tenga ese día.</li>
    </ul>

    <h3>6. Categorías y reconocimientos</h3>
    <ul>
      <li><b>👑 REY DEL GYM:</b> integrante con mayor número de asistencias válidas en la temporada.</li>
      <li><b>💀 FUCKING LOSER:</b> integrante con mayor número de faltas injustificadas en la temporada.</li>
      <li><b>🔥 EL MÁS CONSTANTE:</b> integrante con la mejor racha de entrenamientos.</li>
      <li><b>👻 EL FANTASMA:</b> integrante con más excusas rechazadas y planes cancelados el mismo día.</li>
      <li><b>🚀 EL COMEBACK:</b> integrante que más mejore de un mes al siguiente.</li>
      <li><b>📣 EL MOTIVADOR:</b> integrante que más contribuya a animar al resto del grupo.</li>
      <li><b>🤝 LA PAREJITA:</b> los dos integrantes que más días entrenen juntos.</li>
    </ul>
    <p class="muted small">En la app: la racha son semanas seguidas cumpliendo el mínimo. El Fantasma suma las excusas que no colaron en el juicio y las veces que alguien se baja de "Hoy voy" el mismo día (hay 10 minutos para deshacer un error). Olvidarse de la app no cuenta. El Comeback compara el último mes cerrado con el anterior. El Motivador suma los ánimos 💪 dados en fotos ajenas. La Parejita cuenta los días en que uno etiqueta al otro y los dos suben su entreno.</p>

    <h3>7. Clasificaciones</h3>
    <p>Las clasificaciones se actualizarán conforme se registren las asistencias y ausencias. Cada integrante podrá consultar:</p>
    <ul>
      <li>Su número de entrenamientos.</li>
      <li>Sus faltas acumuladas.</li>
      <li>Su porcentaje de asistencia.</li>
      <li>Su posición en los rankings.</li>
      <li>Su historial de actividad.</li>
    </ul>
    <p>Los resultados deberán ser transparentes y consultables por todos los integrantes.</p>

    <h3>8. Apuestas</h3>
    <p>Se juegan con brocoins, una moneda ficticia. No alteran las faltas, la clasificación ni la cena.</p>

    <h3>9. Normas generales</h3>
    <ol>
      <li>Todos los integrantes tienen las mismas obligaciones.</li>
      <li>No se permite registrar entrenamientos falsos.</li>
      <li>Las asistencias deberán estar justificadas mediante pruebas.</li>
      <li>No se podrán modificar registros ajenos sin autorización.</li>
      <li>Las excusas no justificadas no eliminan una falta.</li>
      <li>Las decisiones dudosas se resolverán por votación en el chat.</li>
      <li>El objetivo es competir, divertirse y conseguir que todos entrenen más.</li>
    </ol>

    <h3>10. Acceso a la aplicación</h3>
    <p>Todos los integrantes podrán acceder a la aplicación mediante un código QR que dirigirá directamente a su página web. La aplicación estará disponible para añadirla a la pantalla de inicio del móvil.</p>
    <p>Cada integrante será responsable de registrar correctamente su actividad.</p>

    <h3>11. Disposición final</h3>
    <p>El presente reglamento entra en vigor desde su publicación. Toda persona que forme parte del grupo acepta participar bajo estas normas.</p>

    <p class="motto">LA CONSTANCIA SE DEMUESTRA.<br>LAS EXCUSAS SE REGISTRAN.</p>
    <p class="sign">Firmado: La administración del gimnasio más exigente entre amigos.</p>`;
}
