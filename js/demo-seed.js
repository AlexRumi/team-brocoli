/* ------------------------------------------------------------------ */
/*  Datos de EJEMPLO para el modo demo (solo si config.js tiene          */
/*  DEMO_SAMPLE_DATA: true). No se usan nunca con Supabase.              */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { todayStr, dayOfTs, addDays, mondayOf, sha256 } from "./util.js";

const KEY = "brocoli-demo";

function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }

const sampleIdea = (player) => ({ id: "i1", kind: "idea", player, place: "", body: "Un premio al que más veces diga «mañana voy» y no vaya.", info: "", url: null, created_at: new Date(Date.now() - 6 * 3600000).toISOString(), done_at: null });
const sampleTrip = (player, today, created_at) => ({ id: "e2", player, day: addDays(today, 3), day_end: addDays(today, 12), kind: "vacaciones", reason: "Me voy a esquiar. Eso también es deporte", created_at, appeal: null, appeal_at: null, votes: [] });
export async function ensureSeed(force = false) {
  const sampleStories = () => {
    const [, B, C, D] = CONFIG.PLAYERS;
    return [[B, 200, 3], [B, 190, 5], [C, 95, 7], [D, 20, 8], [D, 15, 2]]
      .map(([player, min, i], n) => ({ id: "s" + n, player, url: `demo/f${i}.jpg`, created_at: new Date(Date.now() - min * 60000).toISOString() }));
  };
  const sampleBugs = (db) => {
    const [, B, C] = db.names || CONFIG.PLAYERS, at = (h) => new Date(Date.now() - h * 3600000).toISOString();
    const info = "SM-A546B Android 16 · Google Chrome 143 · app instalada · pantalla 360×780 · versión v17 · avisos granted";
    db.bugs = [
      { id: "b1", player: B, place: "Subir entreno", body: "Le doy a subir y no pasa nada. Solo me ha pasado una vez, en el gym, que hay cero cobertura.", info: info + " · errores: 19:42 Failed to fetch", url: null, created_at: at(3), done_at: null },
      { id: "b2", player: C, place: "Ranking", body: "Salgo el último. Tiene que ser un fallo.", info, url: null, created_at: at(26), done_at: at(20) },
      sampleIdea(C),
    ];
  };
  // Dos juicios: uno para votar y otro en el que Alex es culpable y puede recurrir
  const sampleTrials = (db) => {
    const [A, B, C, D, E] = CONFIG.PLAYERS;
    const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
    const checkin = (player, h, i, old) => {
      const day = dayOfTs(ago(h));
      db.checkins = db.checkins.filter((c) => !(c.player === player && c.day === day));
      const c = { id: `t-${player}`, player, day, photo_day: old ? addDays(day, -old) : null, url: `demo/f${i}.jpg`, created_at: ago(h) };
      db.checkins.push(c);
      return c;
    };
    const trial = (c, accuser, kind, reason, h, votes) => ({ id: `tr-${c.player}`, checkin_id: c.id, player: c.player, accuser, day: c.day, kind, reason, created_at: ago(h), appeal: null, appeal_at: null, votes: votes.map((voter) => ({ voter, round: 1, guilty: true })) });
    db.trials = [
      trial(checkin(D, 5, 4, 12), C, "antigua", "Esa camiseta la tiró en noviembre", 4, [B]),
      trial(checkin(A, 9, 6, 0), B, "gym", null, 8, [C, E]),
    ];
    return db;
  };
  const sampleReacts = (db) => {
    const [A, B, C] = CONFIG.PLAYERS, at = (min) => new Date(Date.now() - min * 60000).toISOString();
    db.storyReacts = [[B, "🔥", 50], [C, "😂", 35], [C, "🥦", 34]].map(([player, emoji, min]) => ({ story: `ct-${A}`, owner: A, player, emoji, created_at: at(min) }));
  };
  // Cada vez que se abre: que haya stories recientes y un fichaje sin juicio para poder denunciarlo
  const freshen = (db) => {
    const names = db.names || CONFIG.PLAYERS, G = names[4], ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
    const recent = (x, h) => Date.now() - Date.parse(x.created_at) < h * 3600000;
    if (!db.checkins.some((c) => c.id.startsWith("dn-") && recent(c, 20))) {
      const day = dayOfTs(ago(2));
      db.checkins = db.checkins.filter((c) => !(c.player === G && c.day === day));
      db.checkins.push({ id: `dn-${Date.now()}`, player: G, day, photo_day: addDays(day, -9), url: "demo/f2.jpg", created_at: ago(2) });
    }
    // Entrenar juntos: etiquetas de ejemplo en días en los que han ido varios
    if (!db.checkins.some((c) => c.mates)) {
      const days = {};
      for (const c of db.checkins) (days[c.day] ??= []).push(c);
      Object.keys(days).sort().forEach((d, i) => { const l = days[d]; if (l.length > 1 && i % 2) l[0].mates = [l[1].player]; });
      const last = db.checkins.filter((c) => c.player === G).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (last) last.mates = [names[0]];
    }
    // Museo de las excusas: unas cuantas ya juzgadas
    if (!db.excuses.some((e) => e.id.startsWith("mu"))) {
      const day = (n) => addDays(todayStr(), -n), no = (...l) => l.map((voter) => ({ voter, round: 1, accept: false })), yes = (...l) => l.map((voter) => ({ voter, round: 1, accept: true }));
      const [A, B, C, D] = names;
      [[G, 12, "Mi perro se ha tumbado encima de la bolsa y me ha dado pena", no(A, B, C), [A, B, D]], [D, 17, "Es el cumpleaños de un primo de mi cuñado", no(A, B, G), [A, C]], [B, 24, "Boda en Cuenca. Con barra libre", yes(A, C, D), []],
        [C, 31, "Había aparcado lejos", no(A, B, D), [A, B, D, G]], [G, 39, "Llovía y no tengo paraguas de gimnasio", no(A, C, D), [B]], [A, 46, "Se me ha hecho tarde programando la app", yes(B, C, G), [D]]]
        .forEach(([player, n, reason, votes, laughs], i) => db.excuses.push({ id: `mu${i}`, player, day: day(n), reason, created_at: ago(24 * n), appeal: null, appeal_at: null, votes, laughs }));
    }
    if (!db.stories.some((s) => recent(s, 20))) db.stories = sampleStories().map((s) => ({ ...s, id: s.id + Date.now(), player: names[CONFIG.PLAYERS.indexOf(s.player)] }));
  };
  try {
    const old = localStorage.getItem(KEY);
    if (!force && old) {
      const db = JSON.parse(old);
      if (!db.stories) db.stories = sampleStories(); // demos guardadas de versiones anteriores
      if (!db.bugs) sampleBugs(db);
      if (!db.bugs.some((b) => b.kind) && !db.excuses.some((e) => e.kind)) { // ejemplos de la v21
        const C = (db.names || CONFIG.PLAYERS)[2], today = todayStr(), at = new Date(Date.now() - 75 * 60000).toISOString();
        db.bugs.push(sampleIdea(C));
        db.excuses = db.excuses.filter((e) => e.player !== C);
        db.excuses.push(sampleTrip(C, today, at));
      }
      if (!db.trials) sampleTrials(db);
      if (!db.storyReacts) sampleReacts(db);
      freshen(db);
      localStorage.setItem(KEY, JSON.stringify(db));
      return;
    }
  } catch { return; }
  const r = rng(7);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const players = CONFIG.PLAYERS;
  const rate = [0.33, 0.36, 0.25, 0.23, 0.14];
  const imgs = Array.from({ length: 10 }, (_, i) => `demo/f${i}.jpg`);
  const today = todayStr();
  const iso = (min) => new Date(Date.now() - min * 60000).toISOString();
  const at = (day, h, m) => new Date(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`).toISOString();

  const checkins = [];
  let n = 0;
  for (let d = addDays(today, -200); d < today; d = addDays(d, 1)) {
    players.forEach((p, i) => {
      let k = rate[i % rate.length];
      if (i === 3 && d >= addDays(today, -50)) k = 0.4; // John remonta
      if (r() < k) checkins.push({ id: "c" + ++n, player: p, day: d, url: pick(imgs), created_at: at(d, 17 + Math.floor(r() * 4), Math.floor(r() * 60)) });
    });
  }
  const kudos = [];
  for (let i = 0; i < 40; i++) {
    const c = pick(checkins);
    for (const p of players) if (p !== c.player && r() < 0.35 && !kudos.some((k) => k.checkin_id === c.id && k.player === p)) kudos.push({ checkin_id: c.id, player: p });
  }
  const [A, B, C, D, E] = players;
  const messages = [
    { id: 1, player: E, body: "Esta semana no fallo, palabra 🥦", url: null, created_at: iso(60 * 26), reply_to: null, pinned_at: null, pinned_by: null },
    { id: 2, player: B, body: "Eso dijiste la semana pasada 😂", url: null, created_at: iso(60 * 25), reply_to: 1, pinned_at: null, pinned_by: null },
    { id: 3, player: C, body: "¡A por el reto de esta semana! 💪 4 entrenos y nadie paga la cena", url: null, created_at: iso(60 * 5), reply_to: null, pinned_at: iso(60 * 4), pinned_by: C },
    { id: 4, player: B, body: "¿Alguien va mañana?", url: null, created_at: iso(40), reply_to: null, pinned_at: null, pinned_by: null },
    { id: 5, player: D, body: "Yo voy 🙋", url: null, created_at: iso(30), reply_to: 4, pinned_at: null, pinned_by: null },
    { id: 6, player: E, body: "Foto del gym 📸", url: imgs[1], created_at: iso(10), reply_to: null, pinned_at: null, pinned_by: null },
    { id: 7, player: C, body: `🛋️ Toque para ${E}: lleva unos días sin pisar el gym. ¡Arriba!`, url: null, created_at: iso(45), reply_to: null, pinned_at: null, pinned_by: null },
  ];
  const reactions = [
    { message_id: 4, player: D, emoji: "👍" }, { message_id: 4, player: E, emoji: "👍" },
    { message_id: 6, player: B, emoji: "🔥" }, { message_id: 2, player: D, emoji: "😂" },
  ];
  const plans = [
    { player: B, day: addDays(today, 1), at_time: "19:00", created_at: iso(60), cancelled_at: null },
    { player: D, day: addDays(today, 1), at_time: "19:00", created_at: iso(30), cancelled_at: null },
    { player: C, day: addDays(today, 1), at_time: "08:00", created_at: iso(20), cancelled_at: null },
    { player: E, day: today, at_time: "20:00", created_at: iso(300), cancelled_at: iso(120) },
  ];
  const nudges = [{ from_player: C, to_player: E, day: today, created_at: iso(45) }];
  const excuses = [{ id: "e1", player: E, day: addDays(today, -1), reason: "Me dolía la rodilla de tanto sofá", created_at: iso(130), appeal: null, appeal_at: null, votes: [{ voter: B, round: 1, accept: false }] },
    sampleTrip(C, today, iso(75))];
  const mon = mondayOf(today);
  const challenges = [
    { id: "ch1", title: "4 entrenos en una semana", kind: "each", target: 4, week_start: mon, created_by: C, created_at: iso(60 * 30) },
    { id: "ch2", title: "Competición de asistencia", kind: "duel", target: 1, week_start: addDays(mon, -7), created_by: B, created_at: iso(60 * 24 * 8) },
  ];
  const pins = {};
  for (const p of players) pins[p] = await sha256(p + ":1234");
  const db = { pins, sessions: {}, avatars: {}, stories: sampleStories(), checkins, plans, nudges, excuses, kudos, messages, reactions, challenges };
  sampleTrials(db);
  sampleReacts(db);
  sampleBugs(db);
  freshen(db);
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch {}
}
