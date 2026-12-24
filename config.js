// ===============================================================
//  CONFIGURACIÓN DE LA APP TEAM BRÓCOLI
//  Solo hay que tocar este archivo.
// ===============================================================
export const CONFIG = {
  // Pega aquí los datos de tu proyecto de Supabase
  // (Supabase > Project Settings > API Keys / Data API).
  // Si los dejas vacíos, la app funciona en MODO DEMO: los datos
  // se guardan solo en tu móvil y nadie más los ve.
  SUPABASE_URL: "https://ebnujfvqrthlugcmjacj.supabase.co",
  SUPABASE_KEY: "sb_publishable_BHmM_I45H955eHIAN4KxcQ_oAhoyeve", // la clave "publishable" (sb_publishable_...) o la "anon"

  // Team Brócoli vive dentro del proyecto de Hall of Bets, en su propia
  // sección ("schema") y con su propio almacén de fotos. No cambiar.
  SUPABASE_SCHEMA: "brocoli",
  PHOTO_BUCKET: "brocoli-fotos",

  // Los brócolis. Deben coincidir con los nombres del archivo setup.sql
  PLAYERS: ["Alex", "Fran", "Rubén", "John", "Greg"],

  // Periodo de competición: fechas en formato AAAA-MM-DD
  SEASON_START: "2027-01-04",
  SEASON_END: "2027-12-26",

  // Mínimo de entrenamientos por semana (semanas de lunes a domingo).
  // Cada entrenamiento que falte para llegar al mínimo es 1 falta.
  // Cada día justificado baja el mínimo de esa semana en 1.
  WEEKLY_GOAL: 3,

  // Notificaciones push: la clave PÚBLICA VAPID (la privada solo va en
  // los secretos de la Edge Function brocoli-push). Vacía = sin avisos.
  VAPID_PUBLIC_KEY: "BAGngPF9IQsgsqlJTkRcqepFY8UrOBnhcZ8boBBvFEVKzdqFUDgSyAt2T0rXO99s9Y6Y89phdgY1_y3NFCwzqBg",

  // Solo para la demo: carga datos de ejemplo cuando no hay Supabase. En la app real, false.
  DEMO_SAMPLE_DATA: false,

  // Horas que dura cada votación de un juicio (justificación y recurso)
  JUDGE_HOURS: 48,

  // Hora por defecto del recordatorio diario para el calendario del móvil
  REMINDER_TIME: "21:30",

  // Títulos para los puestos intermedios del ranking (el 1º es Rey del Gym
  // y el que más faltas tiene es el Fucking Loser)
  MIDDLE_TITLES: ["💪 La Máquina", "🥦 Brócoli Decente", "🛋️ Amante del Sofá"],
};
