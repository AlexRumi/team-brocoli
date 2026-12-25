/* ------------------------------------------------------------------ */
/*  Backends: Supabase (real, compartido) o Demo (solo este móvil)      */
/*  Todas las acciones se firman con un token de sesión, nunca con el   */
/*  PIN. Si aún no se ha ejecutado migracion-v2.sql, la app sigue        */
/*  funcionando en "modo compatible": usa el PIN solo en memoria.       */
/* ------------------------------------------------------------------ */
import { CONFIG } from "../config.js";
import { JUDGE_MS, APPEAL_MS } from "./state.js";
import { trialVerdict, verdict } from "./stats.js";
import { todayStr, firstOpenDay, addDays, mondayOf, slug, uid, randName, sha256, randomToken, blobToDataURL } from "./util.js";

export class AuthError extends Error { constructor(m) { super(m); this.auth = true; } }
const AUTH_RE = /PIN incorrecto|Sesión caducada/i;
const missingFn = (msg) => /Could not find the function|does not exist|PGRST202|schema cache/i.test(msg || "");

export async function makeSupabaseBackend() {
  const { createClient } = await import("./supabase.js");
  const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
    auth: { persistSession: false },
    db: { schema: CONFIG.SUPABASE_SCHEMA || "public" }, // sección propia dentro del proyecto de Supabase
  });
  const bucket = sb.storage.from(CONFIG.PHOTO_BUCKET || "fotos");
  const pub = (p) => (p ? bucket.getPublicUrl(p).data.publicUrl : null);
  const check = ({ data, error }) => {
    if (error) { const m = error.message || String(error); throw AUTH_RE.test(m) ? new AuthError("Tu sesión ha caducado. Vuelve a entrar con tu PIN.") : new Error(m); }
    return data;
  };
  const rpc = async (fn, args) => check(await sb.rpc(fn, args));
  let v2 = true; // hasta que player_status diga lo contrario; ¿está aplicada la migración v2?

  const selectAll = async (table, cols, order) => {
    const all = [];
    for (let from = 0; ; from += 1000) {
      let q = sb.from(table).select(cols);
      if (order) q = q.order(order, { ascending: false });
      const rows = check(await q.range(from, from + 999));
      all.push(...rows);
      if (rows.length < 1000) break;
    }
    return all;
  };
  /* Chat con poco consumo: los 300 últimos mensajes se bajan una vez al abrir y se guardan en memoria.
     Después solo se piden los nuevos, qué está fijado y, si han cambiado, las reacciones. */
  const CHAT_MAX = 300;
  let chatMem = null, reactSeq = 0; // {msgs, pins, extra, counts, reactions}
  const loadMessages = async ({ msgs = true, reacts = true, full = false } = {}) => {
    const cols = v2 ? "id,player,body,photo_path,created_at,reply_to,pinned_at,pinned_by" : "id,player,body,photo_path,created_at";
    const withUrl = (m) => ({ ...m, url: pub(m.photo_path) });
    const total = (c) => c.reduce((a, x) => a + x.n, 0);
    const old = full ? null : chatMem;
    if (!old) msgs = reacts = true;
    if (msgs) {
      // Se repiten los 3 últimos por si dos personas escribieron a la vez y uno se guardó con retraso
      const from = old?.msgs.length ? old.msgs[Math.max(0, old.msgs.length - 3)].id : null;
      let q = sb.from("messages").select(cols).order("id", { ascending: false }).limit(CHAT_MAX);
      if (from !== null) q = q.gte("id", from);
      const [rows, counts, pins] = await Promise.all([
        q.then(check),
        sb.from("message_counts").select("player,n").then(check),
        v2 ? sb.from("messages").select("id,pinned_at,pinned_by").not("pinned_at", "is", null).order("pinned_at", { ascending: false }).limit(50).then(check) : [],
      ]);
      // Si hay menos mensajes que antes, se ha borrado algo: se vuelve a bajar todo
      if (old && total(counts) < total(old.counts)) return loadMessages({ full: true });
      const base = !full && chatMem && rows.length < CHAT_MAX ? chatMem.msgs : [];
      const byId = new Map(base.map((m) => [m.id, m]));
      rows.forEach((m) => byId.set(m.id, withUrl(m)));
      const pinOf = new Map(pins.map((x) => [x.id, x]));
      const list = [...byId.values()].sort((a, b) => a.id - b.id).slice(-CHAT_MAX)
        .map((m) => ({ ...m, pinned_at: pinOf.get(m.id)?.pinned_at || null, pinned_by: pinOf.get(m.id)?.pinned_by || null }));
      // El fijado puede ser más antiguo que los 300 últimos: se baja aparte, una sola vez
      let extra = chatMem?.extra || null;
      const top = pins[0];
      if (top && !list.some((m) => m.id === top.id) && (full || extra?.id !== top.id)) {
        const r = check(await sb.from("messages").select(cols).eq("id", top.id));
        extra = r[0] ? withUrl(r[0]) : null;
      }
      chatMem = { msgs: list, pins, extra, counts, reactions: chatMem?.reactions || [] };
    }
    const mem = chatMem || old; // si se cierra sesión a medias, se termina con lo que había
    if (reacts) {
      const t = ++reactSeq, first = mem.msgs[0]?.id;
      const reactions = first === undefined ? [] : await (async () => {
        const all = [];
        for (let k = 0; ; k += 1000) {
          const rows = check(await sb.from("message_reactions").select("message_id,player,emoji").gte("message_id", first)
            .order("message_id").order("player").order("emoji").range(k, k + 999));
          all.push(...rows);
          if (rows.length < 1000) return all;
        }
      })();
      if (t === reactSeq) mem.reactions = reactions; // una respuesta atrasada no pisa a la nueva
    }
    const { msgs: messages, pins, extra, counts, reactions } = mem;
    const pin = pins[0] && (messages.find((m) => m.id === pins[0].id) || (extra?.id === pins[0].id ? { ...extra, ...pins[0] } : null));
    return { messages, pinnedMessage: pin || null, messageCounts: Object.fromEntries(counts.map((c) => [c.player, c.n])), reactions };
  };
  let hasMates = false; // migración v23
  const loadCheckins = async () => {
    const [rows, tags] = await Promise.all([
      selectAll("checkins", "*", "created_at"),
      selectAll("checkin_mates", "checkin_id,player", "created_at").then((t) => { hasMates = true; return t; }, (err) => { if (hasMates) throw err; return []; }),
    ]);
    const by = {};
    for (const t of tags) (by[t.checkin_id] ??= []).push(t.player);
    return rows.map((r) => ({ ...r, url: pub(r.photo_path), mates: by[r.id] || [] }));
  };
  let hasLaughs = false; // migración v27
  const loadExcuses = async () => {
    const [excuses, votes, laughs] = await Promise.all([
      // day_end y kind llegan con la migración v21
      selectAll("excuses", "id,player,day,day_end,kind,reason,created_at,appeal,appeal_at").catch(() => selectAll("excuses", "id,player,day,reason,created_at,appeal,appeal_at")),
      selectAll("excuse_votes", "excuse_id,voter,round,accept,created_at"),
      selectAll("excuse_laughs", "excuse_id,player").then((r) => { hasLaughs = true; return r; }, (err) => { if (hasLaughs) throw err; return []; }),
    ]);
    return excuses.map((e) => ({ ...e, votes: votes.filter((v) => v.excuse_id === e.id), laughs: laughs.filter((l) => l.excuse_id === e.id).map((l) => l.player) }));
  };
  let hasTrials = false; // migración v11
  const loadTrials = async () => {
    const ask = (more) => sb.from("trials").select(`id,checkin_id,player,accuser,day,kind,reason,created_at,appeal,appeal_at,${more}votes:trial_votes(voter,round,guilty,created_at)`);
    let { data, error } = await ask("fee,"); // fee: migración v29
    if (error && /fee/.test(error.message)) ({ data, error } = await ask(""));
    if (error && missingFn(error.message)) return [];
    hasTrials = true;
    return check({ data, error });
  };
  // Fecha de la cena (migración v31): undefined si aún no está
  let hasDinner = false;
  const loadDinner = async () => {
    const { data, error } = await sb.from("dinners").select("day").eq("year", Number(CONFIG.SEASON_END.slice(0, 4)));
    if (error) { if (hasDinner) throw error; return undefined; }
    hasDinner = true;
    return data[0]?.day || null;
  };
  let hasReacts = false; // migración v12
  const loadReacts = async () => {
    const { data, error } = await sb.from("story_reactions").select("story,owner,player,emoji,created_at").order("created_at", { ascending: false }).limit(500);
    if (error && missingFn(error.message)) return [];
    hasReacts = true;
    return check({ data, error });
  };
  let hasStories = false; // llega con la migración v9
  const loadStories = async () => {
    try {
      const rows = await selectAll("stories", "id,player,photo_path,created_at");
      hasStories = true;
      return rows.map((r) => ({ ...r, url: pub(r.photo_path) }));
    } catch (err) { if (missingFn(err.message)) return []; throw err; }
  };
  let liveN = 0;
  // Cada móvil guarda las fotos ya vistas para no volver a bajarlas: las del chat (no caducan), un año; el resto, un día
  const upload = async (path, blob) => {
    check(await bucket.upload(path, blob, { contentType: "image/jpeg", upsert: false, cacheControl: path.startsWith("chat/") ? "31536000" : "86400" }));
    return path;
  };
  const removeQuiet = async (paths) => { try { if (paths.length) await bucket.remove(paths); } catch {} };

  return {
    get v2() { return v2; },
    async players() {
      const rows = await rpc("player_status");
      v2 = rows.length ? "avatar_path" in rows[0] : v2;
      return rows.map((p) => ({ name: p.name, has_pin: p.has_pin, avatar: pub(p.avatar_path), emoji: p.avatar_emoji || null, color: p.avatar_color || null, admin: !!p.is_admin, joined: p.joined || null }));
    },
    // -> {status, token, legacy}
    async login(name, pin) {
      if (v2 !== false) {
        const { data, error } = await sb.rpc("login_session", { p_name: name, p_pin: pin });
        if (!error) { v2 = true; return { status: data.status, token: data.token || null, legacy: false }; }
        if (!missingFn(error.message)) throw new Error(error.message);
        v2 = false;
      }
      const status = await rpc("login_player", { p_name: name, p_pin: pin });
      return { status, token: pin, legacy: true };
    },
    async logout(name, token, all = false) {
      chatMem = null;
      if (!v2) return;
      try { await rpc("logout_session", { p_name: name, p_token: token, p_all: all }); } catch {}
    },
    async loadAll() {
      const [checkins, plans, excuses, kudos, challenges, chat, nudges, stories, trials, storyReacts, dinner] = await Promise.all([
        loadCheckins(),
        // at_time llega con migracion-v4; si aún no está, se cargan los planes sin hora
        selectAll("plans", "player,day,created_at,cancelled_at,at_time").catch(() => selectAll("plans", "player,day,created_at,cancelled_at")),
        loadExcuses(),
        selectAll("kudos", "checkin_id,player,created_at", "created_at"),
        v2 ? selectAll("challenges", "id,title,kind,target,week_start,created_by,created_at").catch(() => []) : [],
        loadMessages(),
        selectAll("nudges", "from_player,to_player,day,created_at").catch(() => []),
        loadStories(),
        loadTrials(),
        loadReacts(),
        loadDinner(),
      ]);
      return {
        allCheckins: checkins,
        trials, hasTrials, storyReacts,
        plans,
        dinner,
        nudges,
        stories,
        excuses,
        kudos,
        challenges,
        ...chat,
      };
    },
    loadMessages,
    async loadGame() {
      const [allCheckins, excuses, stories, trials, storyReacts] = await Promise.all([loadCheckins(), loadExcuses(), loadStories(), loadTrials(), loadReacts()]);
      return { allCheckins, excuses, stories, trials, hasTrials, storyReacts };
    },
    // Directo: avisa de qué tabla ha cambiado. onStatus(true) solo cuando la base de datos confirma
    // que envía cambios (sin la migración v8 el canal conecta, pero no llega nada).
    subscribe(onChange, onStatus) {
      let active = true;
      const status = (on) => { if (active) onStatus(on); };
      const ch = sb.channel(`brocoli-directo-${++liveN}`);
      for (const table of ["messages", "message_reactions", "checkins", "excuses", "excuse_votes", ...(hasStories ? ["stories"] : []), ...(hasTrials ? ["trials", "trial_votes"] : []), ...(hasReacts ? ["story_reactions"] : []), ...(hasMates ? ["checkin_mates"] : [])])
        ch.on("postgres_changes", { event: "*", schema: CONFIG.SUPABASE_SCHEMA || "public", table }, () => active && onChange(table));
      ch.on("system", {}, (p) => { if (p?.extension === "postgres_changes") status(p.status === "ok"); });
      ch.subscribe((s) => { if (s !== "SUBSCRIBED") status(false); });
      return () => { active = false; sb.removeChannel(ch).catch(() => {}); };
    },
    async addCheckin(name, tok, day, blob, photoDay, mates = []) {
      const path = await upload(`${slug(name)}/${day}-${randName()}.jpg`, blob);
      const args = { p_name: name, p_pin: tok, p_day: day, p_photo_path: path };
      if (mates.length && hasMates) args.p_mates = mates;
      try {
        try { await rpc("add_checkin", photoDay ? { ...args, p_photo_day: photoDay } : args); }
        catch (err) { if (photoDay && missingFn(err.message)) await rpc("add_checkin", args); else throw err; } // sin migración v7
      } catch (err) { await removeQuiet([path]); throw err; } // no dejar la foto huérfana
    },
    untagMe: (name, tok, id) => rpc("untag_me", { p_name: name, p_pin: tok, p_checkin: id }),
    async deleteCheckin(name, tok, id) {
      const path = await rpc("delete_checkin", { p_name: name, p_pin: tok, p_id: id });
      if (typeof path === "string") await removeQuiet([path]);
    },
    async addStory(name, tok, blob) {
      const path = await upload(`${slug(name)}/story-${randName()}.jpg`, blob);
      try { await rpc("add_story", { p_name: name, p_pin: tok, p_photo_path: path }); }
      catch (err) {
        await removeQuiet([path]);
        throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v9-stories.sql en Supabase") : err;
      }
    },
    async deleteStory(name, tok, id) {
      const path = await rpc("delete_story", { p_name: name, p_pin: tok, p_id: id });
      if (path) await removeQuiet([path]);
    },
    async sendMessage(name, tok, body, blob, replyTo) {
      const path = blob ? await upload(`chat/${slug(name)}/${randName()}.jpg`, blob) : null;
      const args = { p_name: name, p_pin: tok, p_body: body, p_photo_path: path };
      if (v2 && replyTo) args.p_reply_to = replyTo;
      try { await rpc("send_message", args); }
      catch (err) { if (path) await removeQuiet([path]); throw err; }
    },
    pinMessage: (name, tok, id, on) => rpc("pin_message", { p_name: name, p_pin: tok, p_id: id, p_on: on }),
    reactMessage: (name, tok, id, emoji, on) => rpc("react_message", { p_name: name, p_pin: tok, p_id: id, p_emoji: emoji, p_on: on }),
    async setPlan(name, tok, day, going, time = null) {
      const args = { p_name: name, p_pin: tok, p_day: day, p_going: going };
      if (time) args.p_time = time; // sin hora funciona también con la versión anterior del SQL
      try { await rpc("set_plan", args); }
      catch (err) {
        if (time && /set_plan|function|schema cache/i.test(err.message || "")) throw new Error("Falta ejecutar migracion-v4-hora-y-toques.sql en Supabase");
        throw err;
      }
    },
    async sendNudge(name, tok, to) {
      try { await rpc("send_nudge", { p_name: name, p_pin: tok, p_to: to }); }
      catch (err) {
        if (/send_nudge|schema cache|Could not find the function/i.test(err.message || "")) throw new Error("Falta ejecutar migracion-v4-hora-y-toques.sql en Supabase");
        throw err;
      }
    },
    async addExcuse(name, tok, day, reason, kind = "dia", end = null) {
      const args = { p_name: name, p_pin: tok, p_day: day, p_reason: reason };
      if (kind !== "dia") Object.assign(args, { p_kind: kind, p_day_end: end || day });
      try { await rpc("add_excuse", args); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v21-vacaciones-ideas.sql en Supabase") : err; }
    },
    deleteExcuse: (name, tok, id) => rpc("delete_excuse", { p_name: name, p_pin: tok, p_id: id }),
    voteExcuse: (name, tok, id, accept) => rpc("vote_excuse", { p_name: name, p_pin: tok, p_id: id, p_accept: accept }),
    appealExcuse: (name, tok, id, text) => rpc("appeal_excuse", { p_name: name, p_pin: tok, p_id: id, p_text: text }),
    async laughExcuse(name, tok, id, on) {
      try { await rpc("laugh_excuse", { p_name: name, p_pin: tok, p_id: id, p_on: on }); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v27-museo.sql en Supabase") : err; }
    },
    giveKudos: (name, tok, checkinId, on) => rpc("give_kudos", { p_name: name, p_pin: tok, p_checkin: checkinId, p_on: on }),
    async setAvatar(name, tok, blob) {
      const path = blob ? await upload(`avatars/${slug(name)}/${randName()}.jpg`, blob) : null;
      try {
        const old = await rpc("set_avatar", { p_name: name, p_pin: tok, p_path: path });
        if (old) await removeQuiet([old]);
      } catch (err) { if (path) await removeQuiet([path]); throw err; }
    },
    // Avatar con emoji: guarda emoji y color y quita la foto si la había
    async setAvatarStyle(name, tok, emoji, color) {
      let old;
      try { old = await rpc("set_avatar_style", { p_name: name, p_pin: tok, p_emoji: emoji, p_color: color }); }
      catch (err) {
        if (/set_avatar_style|function|schema cache/i.test(err.message || "")) throw new Error("Falta ejecutar migracion-v3-avatares.sql en Supabase");
        throw err;
      }
      if (old) await removeQuiet([old]);
    },
    async savePush(name, tok, sub, prefs) {
      try { await rpc("save_push", { p_name: name, p_pin: tok, p_endpoint: sub.endpoint, p_p256dh: sub.keys.p256dh, p_auth: sub.keys.auth, p_prefs: prefs }); }
      catch (err) { if (missingFn(err.message)) throw new Error("Falta ejecutar migracion-v5-push.sql en Supabase"); throw err; }
    },
    deletePush: (name, tok, endpoint) => rpc("delete_push", { p_name: name, p_pin: tok, p_endpoint: endpoint }),
    async addPlayer(name, tok, who) {
      try { return await rpc("add_player", { p_name: name, p_pin: tok, p_new: who }); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v15-invitar.sql en Supabase") : err; }
    },
    setDinner: (name, tok, day) => rpc("set_dinner", { p_name: name, p_pin: tok, p_day: day }),
    removePlayer: (name, tok, who) => rpc("remove_player", { p_name: name, p_pin: tok, p_who: who }),
    async resetPin(name, tok, who) {
      try { await rpc("reset_pin", { p_name: name, p_pin: tok, p_who: who }); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v26-segunda-revision.sql en Supabase") : err; }
    },
    // Fallos reportados (migración v18)
    async reportBug(name, tok, { place, body, info, blob, kind = "fallo" }) {
      const path = blob ? await upload(`${slug(name)}/bug-${randName()}.jpg`, blob) : null;
      const args = { p_name: name, p_pin: tok, p_place: place, p_body: body, p_info: info, p_photo_path: path };
      if (kind === "idea") args.p_kind = kind; // migración v21
      try { await rpc("report_bug", args); }
      catch (err) { if (path) await removeQuiet([path]); throw missingFn(err.message) ? new Error(`Falta ejecutar ${kind === "idea" ? "migracion-v21-vacaciones-ideas" : "migracion-v18-fallos"}.sql en Supabase`) : err; }
    },
    async bugs(name, tok) {
      try { return (await rpc("bug_list", { p_name: name, p_pin: tok })).map((b) => ({ ...b, url: pub(b.photo_path) })); }
      catch (err) { if (missingFn(err.message)) return null; throw err; }
    },
    async backup(name, tok) {
      try { return await rpc("admin_backup", { p_name: name, p_pin: tok }); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v22-copia.sql en Supabase") : err; }
    },
    async setBugDone(name, tok, id, on) {
      const path = await rpc("set_bug_done", { p_name: name, p_pin: tok, p_id: id, p_done: on });
      if (path) await removeQuiet([path]);
    },
    async deleteBug(name, tok, id) {
      const path = await rpc("delete_bug", { p_name: name, p_pin: tok, p_id: id });
      if (path) await removeQuiet([path]);
    },
    whoami: (tok) => rpc("session_player", { p_token: tok }),
    async rename(name, tok, to) {
      try { return await rpc("rename_player", { p_name: name, p_pin: tok, p_new: to }); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v13-cambiar-nombre.sql en Supabase") : err; }
    },
    async reactStory(name, tok, story, emoji) {
      try { await rpc("react_story", { p_name: name, p_pin: tok, p_story: story, p_emoji: emoji }); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v12-reacciones.sql en Supabase") : err; }
    },
    openTrial: (name, tok, checkin, kind, reason) => rpc("open_trial", { p_name: name, p_pin: tok, p_checkin: checkin, p_kind: kind, p_reason: reason }),
    voteTrial: (name, tok, id, guilty) => rpc("vote_trial", { p_name: name, p_pin: tok, p_id: id, p_guilty: guilty }),
    appealTrial: (name, tok, id, text) => rpc("appeal_trial", { p_name: name, p_pin: tok, p_id: id, p_text: text }),
    deleteTrial: (name, tok, id) => rpc("delete_trial", { p_name: name, p_pin: tok, p_id: id }),
    // Apuestas (migración v10)
    async loadBets(name, tok) {
      try { return await rpc("bets_state", { p_name: name, p_pin: tok }); }
      catch (err) { if (missingFn(err.message)) return null; throw err; }
    },
    placeBet: (name, tok, legs, stake) => rpc("place_bet", { p_name: name, p_pin: tok, p_legs: legs, p_stake: stake }),
    async placeFuture(name, tok, o, stake) {
      try { return await rpc("place_future", { p_name: name, p_pin: tok, p_period: o.period, p_kind: o.kind, p_a: o.a, p_line: o.line, p_stake: stake, p_odds: o.odds }); }
      catch (err) { throw missingFn(err.message) ? new Error("Falta ejecutar migracion-v24-apuestas-futuro.sql en Supabase") : err; }
    },
    cashFuture: (name, tok, id, value) => rpc("cash_future", { p_name: name, p_pin: tok, p_id: id, p_value: value }),
    // Tienda (migración v29)
    async loadShop(name, tok) {
      try { return await rpc("shop_state", { p_name: name, p_pin: tok }); }
      catch (err) { if (missingFn(err.message)) return null; throw err; }
    },
    shopBuy: (name, tok, kind, target = null, body = null) => rpc("shop_buy", { p_name: name, p_pin: tok, p_kind: kind, p_target: target, p_body: body }),
    shopDone: (name, tok, id) => rpc("shop_done", { p_name: name, p_pin: tok, p_id: id }),
    shopWear: (name, tok, skin) => rpc("shop_wear", { p_name: name, p_pin: tok, p_skin: skin }),
    duelNew: (name, tok, rival, stake, prize) => rpc("duel_new", { p_name: name, p_pin: tok, p_rival: rival, p_stake: stake, p_prize: prize }),
    duelAnswer: (name, tok, id, ok) => rpc("duel_answer", { p_name: name, p_pin: tok, p_id: id, p_ok: ok }),
    duelCancel: (name, tok, id) => rpc("duel_cancel", { p_name: name, p_pin: tok, p_id: id }),
    duelPaid: (name, tok, id) => rpc("duel_paid", { p_name: name, p_pin: tok, p_id: id }),
    cancelFuture: (name, tok, id) => rpc("cancel_future", { p_name: name, p_pin: tok, p_id: id }),
    cancelBet: (name, tok, id) => rpc("cancel_bet", { p_name: name, p_pin: tok, p_id: id }),
    savePorra: (name, tok, guess) => rpc("save_porra", { p_name: name, p_pin: tok, p_guess: guess }),
    usePower: (name, tok, kind, text, target) => rpc("use_power", { p_name: name, p_pin: tok, p_kind: kind, p_body: text, p_target: target }),
    finishPower: (name, tok) => rpc("finish_power", { p_name: name, p_pin: tok }),
    createChallenge: (name, tok, c) => rpc("create_challenge", { p_name: name, p_pin: tok, p_title: c.title, p_kind: c.kind, p_target: c.target, p_week: c.week }),
    deleteChallenge: (name, tok, id) => rpc("delete_challenge", { p_name: name, p_pin: tok, p_id: id }),
    async cleanupOrphans() {
      if (!v2) return 0;
      const rows = check(await sb.rpc("orphan_photos"));
      const paths = rows.map((r) => (typeof r === "string" ? r : r.orphan_photos)).filter(Boolean);
      await removeQuiet(paths);
      return paths.length;
    },
  };
}

// Imita en el móvil las mismas reglas que aplica la base de datos real
export function makeDemoBackend() {
  const KEY = "brocoli-demo";
  const empty = { pins: {}, sessions: {}, avatars: {}, styles: {}, checkins: [], plans: [], nudges: [], excuses: [], kudos: [], messages: [], reactions: [], challenges: [] };
  const load = () => ({ ...empty, ...JSON.parse(localStorage.getItem(KEY) || "{}") });
  const save = (db) => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { throw new Error("El móvil se ha quedado sin espacio para la demo"); } };
  const auth = async (name, tok) => {
    const db = load();
    if (!tok || db.sessions[await sha256(tok)] !== name) throw new AuthError("Tu sesión ha caducado. Vuelve a entrar con tu PIN.");
    return db;
  };
  // Las fotos duran 24 h (en la app real las quita la base de datos)
  const fresh = (r) => Date.now() - Date.parse(r.created_at) < 86400000;
  const held = (db, c) => (db.trials || []).some((t) => { const st = t.checkin_id === c.id && trialVerdict(t).status; return st === "pending" || (st === "guilty" && !t.appeal_at && Date.now() - Date.parse(t.created_at) < 96 * 3600000); });
  const shop = async (name, tok, fn) => {
    const db = await auth(name, tok), out = fn(await import("./demo-shop.js"), db, namesOf(db));
    save(db);
    return out;
  };
  const duels = async (name, tok, fn) => {
    const db = await auth(name, tok), out = fn(await import("./demo-duels.js"), db, namesOf(db));
    save(db);
    return out;
  };
  const bets = async (name, tok, fn) => {
    const db = await auth(name, tok);
    const out = fn(await import("./demo-bets.js"), db, namesOf(db));
    save(db);
    return out;
  };
  const namesOf = (db) => db.names || CONFIG.PLAYERS;
  const pinHash = (db, name, pin) => sha256((db.salts?.[name] || name) + ":" + pin); // el PIN sigue valiendo tras cambiar de nombre
  const AUTO = /^(📋 Resumen|🎰 Apuestas|🛋️ Toque para|👑 Poder del mes|👑 Sentencia para|😈 Maldad|😈 Reto|⚔️ Duelo|🎲 Semana loca|🍽️ Cena de Navidad)/u;
  const counts = (msgs) => msgs.filter((m) => !/^(📋 Resumen|🎰 Apuestas|⚔️ Duelos|🎲 Semana loca)/u.test(m.body || "")).reduce((acc, m) => ((acc[m.player] = (acc[m.player] || 0) + 1), acc), {});
  const chat = (db) => ({
    messages: db.messages.slice(-300), messageCounts: counts(db.messages), reactions: db.reactions,
    pinnedMessage: db.messages.filter((m) => m.pinned_at).sort((a, b) => b.pinned_at.localeCompare(a.pinned_at))[0] || null,
  });

  return {
    v2: true,
    async players() { const db = load(); return namesOf(db).map((name) => ({ name, has_pin: !!db.pins[name], avatar: db.avatars[name] || null, emoji: db.styles?.[name]?.emoji || null, color: db.styles?.[name]?.color || null, admin: name === namesOf(db)[0], joined: db.joined?.[name] || null })); },
    async login(name, pin) {
      if (!/^[0-9]{4}$/.test(pin)) return { status: "bad_pin" };
      const db = load();
      let status;
      if (!db.pins[name]) { db.pins[name] = await pinHash(db, name, pin); status = "created"; }
      else status = db.pins[name] === (await pinHash(db, name, pin)) ? "ok" : "wrong";
      if (status === "wrong") return { status };
      const token = randomToken();
      db.sessions[await sha256(token)] = name;
      save(db);
      return { status, token, legacy: false };
    },
    async logout(name, token, all) {
      const db = load();
      const h = await sha256(token || "");
      if (all) for (const k of Object.keys(db.sessions)) { if (db.sessions[k] === name) delete db.sessions[k]; }
      else delete db.sessions[h];
      save(db);
    },
    async loadAll() {
      const db = load();
      return {
        stories: (db.stories || []).filter(fresh),
        trials: db.trials || [], hasTrials: true, storyReacts: db.storyReacts || [],
        allCheckins: db.checkins.map((c) => (fresh(c) || held(db, c) ? c : { ...c, url: null })).sort((a, b) => b.created_at.localeCompare(a.created_at)),
        dinner: db.dinner || null, plans: db.plans, nudges: db.nudges || [], excuses: db.excuses.map((e) => ({ votes: [], ...e })), kudos: db.kudos, challenges: db.challenges,
        ...chat(db),
      };
    },
    async loadMessages() { return chat(load()); },
    async loadGame() { const { allCheckins, excuses, stories, trials, storyReacts } = await this.loadAll(); return { allCheckins, excuses, stories, trials, storyReacts }; },
    // Directo simulado: otra pestaña del mismo navegador cambia los datos de la demo
    subscribe(onChange, onStatus) {
      const fn = (e) => { if (e.key === KEY) { onChange("messages"); onChange("checkins"); } };
      window.addEventListener("storage", fn);
      onStatus(true);
      return () => window.removeEventListener("storage", fn);
    },
    async addCheckin(name, tok, day, blob, photoDay, mates = []) {
      const db = await auth(name, tok);
      const today = todayStr();
      if (day < firstOpenDay() || day > today) throw new Error("El plazo de ese día se cerró a las 2:00 de la madrugada");
      if (db.checkins.some((c) => c.player === name && c.day === day)) throw new Error("Ya has subido el entreno de ese día");
      db.checkins.push({ id: uid(), player: name, day, photo_day: photoDay && photoDay < day ? photoDay : null, url: await blobToDataURL(blob), created_at: new Date().toISOString(), mates: namesOf(db).filter((n) => n !== name && mates.includes(n)) });
      save(db);
    },
    async untagMe(name, tok, id) {
      const db = await auth(name, tok), c = db.checkins.find((x) => x.id === id);
      if (c?.mates) c.mates = c.mates.filter((n) => n !== name);
      save(db);
    },
    async deleteCheckin(name, tok, id) {
      const db = await auth(name, tok);
      if ((db.trials || []).some((t) => t.checkin_id === id)) throw new Error("Este entreno ha pasado por un juicio: no se puede borrar");
      db.checkins = db.checkins.filter((c) => !(c.id === id && c.player === name));
      db.kudos = db.kudos.filter((k) => db.checkins.some((c) => c.id === k.checkin_id));
      save(db);
    },
    async addStory(name, tok, blob) {
      const db = await auth(name, tok);
      db.stories = (db.stories || []).filter(fresh);
      db.stories.push({ id: uid(), player: name, url: await blobToDataURL(blob), created_at: new Date().toISOString() });
      save(db);
    },
    async deleteStory(name, tok, id) {
      const db = await auth(name, tok);
      db.stories = (db.stories || []).filter((s) => !(s.id === id && s.player === name));
      save(db);
    },
    async sendMessage(name, tok, body, blob, replyTo) {
      const db = await auth(name, tok);
      body = (body || "").trim().slice(0, 500);
      if (!body && !blob) throw new Error("Mensaje vacío");
      if (AUTO.test(body)) throw new Error("Ese encabezado es solo para los mensajes automáticos");
      const url = blob ? await blobToDataURL(blob) : null;
      db.messages.push({ id: Date.now(), player: name, body, url, created_at: new Date().toISOString(), reply_to: db.messages.some((m) => m.id === replyTo) ? replyTo : null, pinned_at: null, pinned_by: null });
      save(db);
    },
    async pinMessage(name, tok, id, on) {
      const db = await auth(name, tok);
      const m = db.messages.find((x) => x.id === id);
      if (m) { m.pinned_at = on ? new Date().toISOString() : null; m.pinned_by = on ? name : null; }
      save(db);
    },
    async reactMessage(name, tok, id, emoji, on) {
      const db = await auth(name, tok);
      db.reactions = db.reactions.filter((r) => !(r.message_id === id && r.player === name && r.emoji === emoji));
      if (on) db.reactions.push({ message_id: id, player: name, emoji });
      save(db);
    },
    async setPlan(name, tok, day, going, time = null) {
      const db = await auth(name, tok);
      const today = todayStr();
      if (day !== today && day !== addDays(today, 1)) throw new Error("Solo puedes apuntarte para hoy o mañana");
      if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Hora no válida");
      const pl = db.plans.find((p) => p.player === name && p.day === day);
      if (going) {
        if (!pl) db.plans.push({ player: name, day, at_time: time || null, created_at: new Date().toISOString(), cancelled_at: null });
        else { pl.cancelled_at = null; pl.at_time = time || null; }
      } else if (pl && !pl.cancelled_at) {
        if (day > today || Date.now() - new Date(pl.created_at) < 10 * 60000) db.plans = db.plans.filter((p) => p !== pl);
        else pl.cancelled_at = new Date().toISOString();
      }
      save(db);
    },
    async sendNudge(name, tok, to) {
      const db = await auth(name, tok);
      const today = todayStr();
      if (!to || to === name) throw new Error("No puedes darte un toque a ti mismo");
      const last = db.checkins.filter((c) => c.player === to).map((c) => c.day).sort().pop();
      const idle = last ? Math.round((new Date(today) - new Date(last)) / 86400000) : null;
      if (idle !== null && idle < 3) throw new Error(`${to} fue hace poco: solo se puede dar un toque a quien lleva 3 días sin ir`);
      if (db.excuses.some((e) => e.player === to && e.day <= today && (e.day_end || e.day) >= today && verdict({ votes: [], ...e }).status !== "rejected")) throw new Error(`${to} tiene el día justificado: hoy no se le puede dar un toque`);
      db.nudges = db.nudges || [];
      if (db.nudges.some((n) => n.from_player === name && n.to_player === to && n.day === today)) throw new Error(`Ya le has dado un toque hoy a ${to}`);
      db.nudges.push({ from_player: name, to_player: to, day: today, created_at: new Date().toISOString() });
      const body = `🛋️ Toque para ${to}: ` + (idle === null ? "todavía no ha ido nunca. ¡Arriba!" : `lleva ${idle} días sin pisar el gym. ¡Arriba!`);
      db.messages.push({ id: Date.now(), player: name, body, url: null, created_at: new Date().toISOString(), reply_to: null, pinned_at: null, pinned_by: null });
      save(db);
    },
    async addExcuse(name, tok, day, reason, kind = "dia", end = null) {
      const db = await auth(name, tok);
      const today = todayStr(), vac = kind === "vacaciones", fin = kind === "dia" ? day : end || day;
      if (!day || day < firstOpenDay() || day > addDays(today, vac ? 60 : 14)) throw new Error(vac ? "Las vacaciones se piden como tarde el primer día y hasta 60 días antes" : "Solo se puede justificar el mismo día (hasta las 2:00) o hasta 14 días antes");
      if (!reason || reason.trim().length < 3) throw new Error("Explica el motivo");
      if (fin < day) throw new Error("El último día no puede ser anterior al primero");
      if (vac && fin > addDays(day, 13)) throw new Error("Las vacaciones son de 14 días como mucho");
      if (db.excuses.some((e) => e.player === name && e.day <= fin && (e.day_end || e.day) >= day && !(e.day_end && kind === "dia" && e.day !== day && verdict(e).status === "rejected")))
        throw new Error(fin === day ? "Ya hay una justificación para ese día" : "Ya tienes una justificación que coincide con esos días");
      db.excuses.push({ id: uid(), player: name, day, day_end: fin === day ? null : fin, kind, reason: reason.trim().slice(0, 200), created_at: new Date().toISOString(), appeal: null, appeal_at: null, votes: [] });
      save(db);
    },
    async deleteExcuse(name, tok, id) {
      const db = await auth(name, tok);
      if (db.excuses.some((e) => e.id === id && e.votes?.length)) throw new Error("Ya hay votos: no se puede retirar");
      db.excuses = db.excuses.filter((e) => !(e.id === id && e.player === name));
      save(db);
    },
    async voteExcuse(name, tok, id, accept) {
      const db = await auth(name, tok);
      const e = db.excuses.find((x) => x.id === id);
      if (!e) throw new Error("Ese juicio no existe");
      if (e.player === name) throw new Error("No puedes votar en tu propio juicio");
      e.votes = e.votes || [];
      const round = e.appeal_at ? 2 : 1;
      if (Date.now() > new Date(e.appeal_at || e.created_at).getTime() + JUDGE_MS) throw new Error("La votación ya está cerrada");
      if (e.votes.some((v) => v.voter === name && v.round === round)) throw new Error("Ya has votado. El voto es definitivo");
      e.votes.push({ voter: name, round, accept });
      save(db);
    },
    async appealExcuse(name, tok, id, text) {
      const db = await auth(name, tok);
      const e = db.excuses.find((x) => x.id === id && x.player === name);
      if (!e) throw new Error("Solo el acusado puede recurrir");
      if (e.appeal_at) throw new Error("Ya usaste tu recurso");
      if (verdict(e).status !== "rejected") throw new Error("Tu justificación no está rechazada");
      if (Date.now() >= Date.parse(e.created_at) + APPEAL_MS) throw new Error("Se ha pasado el plazo para recurrir");
      if (!text || text.trim().length < 5) throw new Error("Escribe tu alegato");
      e.appeal = text.trim().slice(0, 500);
      e.appeal_at = new Date().toISOString();
      save(db);
    },
    async giveKudos(name, tok, checkinId, on) {
      const db = await auth(name, tok);
      const c = db.checkins.find((x) => x.id === checkinId);
      if (!c) return;
      if (c.player === name) throw new Error("No vale darte ánimos a ti mismo");
      if (on && !db.kudos.some((k) => k.checkin_id === checkinId && k.player === name)) db.kudos.push({ checkin_id: checkinId, player: name, created_at: new Date().toISOString() });
      save(db);
    },
    async setAvatar(name, tok, blob) {
      const db = await auth(name, tok);
      if (blob) db.avatars[name] = await blobToDataURL(blob); else delete db.avatars[name];
      save(db);
    },
    async setAvatarStyle(name, tok, emoji, color) {
      const db = await auth(name, tok);
      db.styles = db.styles || {};
      db.styles[name] = { emoji, color };
      delete db.avatars[name];
      save(db);
    },
    async addPlayer(name, tok, who) {
      const db = await auth(name, tok), names = namesOf(db);
      who = who.trim().replace(/\s+/g, " ");
      if (name !== names[0]) throw new Error("Solo el administrador puede añadir gente");
      if (!/^[A-Za-z0-9ÁÉÍÓÚÜÑÇÀÈÒáéíóúüñçàèò ._-]{2,14}$/.test(who) || !/[A-Za-z0-9]/.test(who)) throw new Error("El nombre tiene que tener entre 2 y 14 letras o números");
      if (names.some((n) => n.toLowerCase() === who.toLowerCase())) throw new Error("Ya hay alguien que se llama así");
      db.names = [...names, who];
      db.joined = { ...db.joined, [who]: todayStr() };
      const w = db.bt?.weeks.find((x) => !x.settled_at);
      if (w) db.bt.grants.push({ player: who, week: w.week, amount: 1000 });
      db.messages.push({ id: Date.now(), player: name, body: `🥦 ${who} se une al Team Brócoli`, url: null, created_at: new Date().toISOString(), reply_to: null, pinned_at: null, pinned_by: null });
      save(db);
      return who;
    },
    async setDinner(name, tok, day) {
      const db = await auth(name, tok);
      if ((db.dinner || null) === day) return;
      db.dinner = day;
      (await import("./demo-bets.js")).say(db, name, `🍽️ Cena de Navidad: ${day ? `el ${new Date(day + "T12:00:00Z").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).replace(",", "")}` : "fecha por decidir"}`);
      save(db);
    },
    async removePlayer(name, tok, who) {
      const db = await auth(name, tok);
      if (db.pins[who]) throw new Error("Ya ha entrado en la app: no se puede quitar desde aquí");
      db.names = namesOf(db).filter((n) => n !== who);
      if (db.bt) for (const k of ["grants", "bets", "porra"]) db.bt[k] = db.bt[k].filter((x) => x.player !== who);
      save(db);
    },
    async resetPin(name, tok, who) {
      const db = await auth(name, tok);
      delete db.pins[who];
      for (const k of Object.keys(db.sessions)) if (db.sessions[k] === who) delete db.sessions[k];
      save(db);
    },
    async reportBug(name, tok, { place, body, info, blob, kind = "fallo" }) {
      const db = await auth(name, tok);
      if ((db.bugs || []).filter((b) => b.player === name && Date.now() - Date.parse(b.created_at) < 86400000).length >= 10) throw new Error("Ya has mandado 10 en un día. Dale un respiro al informático 😅");
      db.bugs = [...(db.bugs || []), { id: uid(), player: name, kind, place, body, info, url: blob ? await blobToDataURL(blob) : null, created_at: new Date().toISOString(), done_at: null }];
      save(db);
    },
    async bugs(name, tok) {
      const db = await auth(name, tok), adm = name === namesOf(db)[0];
      return (db.bugs || []).filter((b) => adm || b.player === name).map((b) => (adm ? b : { ...b, info: "" }))
        .sort((a, b) => !!a.done_at - !!b.done_at || b.created_at.localeCompare(a.created_at));
    },
    async setBugDone(name, tok, id, on) {
      const db = await auth(name, tok);
      db.bugs = (db.bugs || []).map((b) => (b.id === id ? { ...b, done_at: on ? new Date().toISOString() : null, url: on ? null : b.url } : b));
      save(db);
    },
    async deleteBug(name, tok, id) { const db = await auth(name, tok); db.bugs = (db.bugs || []).filter((b) => b.id !== id); save(db); },
    async whoami(tok) { return load().sessions[await sha256(tok)] || null; },
    async rename(name, tok, to) {
      const db = await auth(name, tok);
      to = to.trim().replace(/\s+/g, " ");
      if (!/^[A-Za-z0-9ÁÉÍÓÚÜÑÇÀÈÒáéíóúüñçàèò ._-]{2,14}$/.test(to) || !/[A-Za-z0-9]/.test(to)) throw new Error("El nombre tiene que tener entre 2 y 14 letras o números");
      if (namesOf(db).some((n) => n !== name && n.toLowerCase() === to.toLowerCase())) throw new Error("Ya hay alguien que se llama así");
      const salts = { ...db.salts, [to]: db.salts?.[name] || name };
      const word = (x) => (x === name ? to : /^(falla|cumple|mas|cero|mvp|duelo):/.test(x) ? x.split(":").map((p, i) => (i && p === name ? to : p)).join(":") : x);
      const walk = (x) => (typeof x === "string" ? word(x) : Array.isArray(x) ? x.map(walk) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [word(k), k === "body" || k === "url" ? v : walk(v)])) : x);
      const out = walk({ ...db, names: namesOf(db) });
      for (const m of out.bt?.markets || []) if (m.a === to || m.b === to) m.label = m.kind === "duelo" ? `${m.a} va más días que ${m.b}` : to + m.label.slice(name.length);
      out.salts = salts;
      out.messages.push({ id: Date.now(), player: to, body: `✏️ ${name} ahora se llama ${to}`, url: null, created_at: new Date().toISOString(), reply_to: null, pinned_at: null, pinned_by: null });
      save(out);
      return to;
    },
    async reactStory(name, tok, story, emoji) {
      const db = await auth(name, tok), id = story.slice(1), c = story[0] === "c";
      const s = (c ? db.checkins : db.stories).find((x) => x.id === id);
      if (!s || !fresh(s)) throw new Error("Esa story ya ha caducado");
      db.storyReacts = db.storyReacts || [];
      if (db.storyReacts.some((r) => r.story === story && r.player === name && r.emoji === emoji)) return;
      db.storyReacts.push({ story, owner: s.player, player: name, emoji, created_at: new Date().toISOString() });
      if (c && emoji === "💪" && !db.kudos.some((k) => k.checkin_id === id && k.player === name)) db.kudos.push({ checkin_id: id, player: name, created_at: new Date().toISOString() });
      save(db);
    },
    async openTrial(name, tok, id, kind, reason) {
      const db = await auth(name, tok);
      const c = db.checkins.find((x) => x.id === id);
      if (!c) throw new Error("Ese entreno ya no existe");
      if (c.player === name) throw new Error("No puedes denunciarte a ti mismo");
      if (!fresh(c)) throw new Error("Solo se puede denunciar durante las primeras 24 horas");
      if (kind === "otro" && reason.length < 3) throw new Error("Explica el motivo");
      if (db.trials.some((t) => t.checkin_id === id)) throw new Error("Ese entreno ya ha pasado por un juicio");
      db.trials.push({ id: uid(), checkin_id: id, player: c.player, accuser: name, day: c.day, kind, reason: reason || null, created_at: new Date().toISOString(), appeal: null, appeal_at: null, votes: [] });
      save(db);
    },
    async voteTrial(name, tok, id, guilty) {
      const db = await auth(name, tok), t = db.trials.find((x) => x.id === id), round = t?.appeal_at ? 2 : 1;
      if (!t) throw new Error("Ese juicio no existe");
      if (name === t.player || name === t.accuser) throw new Error("En este juicio no puedes votar");
      if (trialVerdict(t).status !== "pending") throw new Error("La votación ya está cerrada");
      if (t.votes.some((v) => v.voter === name && v.round === round)) throw new Error("Ya has votado. El voto es definitivo");
      t.votes.push({ voter: name, round, guilty });
      save(db);
    },
    async appealTrial(name, tok, id, text) {
      const db = await auth(name, tok), t = db.trials.find((x) => x.id === id && x.player === name);
      if (!t || t.appeal_at || trialVerdict(t).status !== "guilty") throw new Error("No puedes recurrir este juicio");
      if (!text || text.trim().length < 5) throw new Error("Escribe tu alegato");
      Object.assign(t, { appeal: text.trim().slice(0, 500), appeal_at: new Date().toISOString() });
      save(db);
    },
    async deleteTrial(name, tok, id) {
      const db = await auth(name, tok);
      if (db.trials.some((t) => t.id === id && t.votes.length)) throw new Error("Ya no se puede retirar");
      db.trials = db.trials.filter((t) => !(t.id === id && t.accuser === name));
      save(db);
    },
    loadBets: (name, tok) => bets(name, tok, (m, db, pl) => m.betsState(db, pl, name)),
    placeBet: (name, tok, legs, stake) => bets(name, tok, (m, db, pl) => m.placeBet(db, pl, name, legs, stake)),
    placeFuture: (name, tok, o, stake) => bets(name, tok, (m, db, pl) => m.placeFuture(db, pl, name, o, stake)),
    cashFuture: (name, tok, id, value) => bets(name, tok, (m, db) => m.cashFuture(db, name, id, value)),
    cancelFuture: (name, tok, id) => bets(name, tok, (m, db) => m.cancelFuture(db, name, id)),
    simulateMonth: (name, tok) => bets(name, tok, (m, db, pl) => m.simulateMonth(db, pl)),
    cancelBet: (name, tok, id) => bets(name, tok, (m, db) => m.cancelBet(db, name, id)),
    savePorra: (name, tok, guess) => bets(name, tok, (m, db, pl) => m.savePorra(db, pl, name, guess)),
    usePower: (name, tok, kind, text, target) => bets(name, tok, (m, db) => m.usePower(db, name, kind, text, target)),
    finishPower: (name, tok) => bets(name, tok, (m, db) => m.finishPower(db)),
    toggleBetsClosed: (name, tok) => bets(name, tok, (m, db, pl) => m.toggleClosed(db, pl)),
    simulateWeek: (name, tok) => bets(name, tok, (m, db, pl) => m.simulateWeek(db, pl, name)),
    loadShop: (name, tok) => shop(name, tok, (m, db, pl) => m.shopState(db, pl, name)),
    duelNew: (name, tok, rival, stake, prize) => duels(name, tok, (m, db, pl) => m.duelNew(db, pl, name, rival, stake, prize)),
    duelAnswer: (name, tok, id, ok) => duels(name, tok, (m, db, pl) => m.duelAnswer(db, pl, name, id, ok)),
    duelCancel: (name, tok, id) => duels(name, tok, (m, db) => m.duelCancel(db, name, id)),
    duelPaid: (name, tok, id) => duels(name, tok, (m, db) => m.duelPaid(db, name, id)),
    duelDemo: (name, tok, what) => duels(name, tok, (m, db, pl) => m.duelDemo(db, pl, name, what)),
    shopBuy: (name, tok, kind, target, body) => shop(name, tok, (m, db, pl) => m.shopBuy(db, pl, name, kind, target, body)),
    shopDone: (name, tok, id) => shop(name, tok, (m, db) => m.shopDone(db, name, id)),
    shopWear: (name, tok, skin) => shop(name, tok, (m, db) => m.shopWear(db, name, skin)),
    shopDemo: (name, tok, what) => shop(name, tok, (m, db, pl) => m.shopDemo(db, pl, name, what)),
    async laughExcuse(name, tok, id, on) {
      const db = await auth(name, tok), e = db.excuses.find((x) => x.id === id);
      if (!e || e.player === name) throw new Error("No puedes votar tu propia excusa");
      e.laughs = [...(e.laughs || []).filter((n) => n !== name), ...(on ? [name] : [])];
      save(db);
    },
    async createChallenge(name, tok, c) {
      const db = await auth(name, tok);
      const mon = mondayOf(todayStr());
      if (c.week !== mon && c.week !== addDays(mon, 7)) throw new Error("El reto es para esta semana o la siguiente");
      if (!c.title || c.title.trim().length < 3) throw new Error("Ponle un nombre al reto");
      if (db.challenges.filter((x) => x.week_start === c.week).length >= 5) throw new Error("Ya hay 5 retos esa semana");
      db.challenges.push({ id: uid(), title: c.title.trim().slice(0, 80), kind: c.kind, target: Math.max(1, Math.min(99, c.target | 0 || 1)), week_start: c.week, created_by: name, created_at: new Date().toISOString() });
      save(db);
    },
    async deleteChallenge(name, tok, id) {
      const db = await auth(name, tok);
      const c = db.challenges.find((x) => x.id === id && x.created_by === name);
      if (!c || !(c.week_start > todayStr() || Date.now() - new Date(c.created_at) < 3600000)) throw new Error("Solo quien lo creó puede borrarlo, y antes de que empiece");
      db.challenges = db.challenges.filter((x) => x !== c);
      save(db);
    },
    async savePush(name, tok) { await auth(name, tok); },
    async postSummary(name, tok, week, body) {
      const db = await auth(name, tok);
      db.summaries = db.summaries || [];
      if (db.summaries.includes(week)) return false;
      db.summaries.push(week);
      db.messages.push({ id: Date.now(), player: name, body: body.slice(0, 500), url: null, created_at: new Date().toISOString(), reply_to: null, pinned_at: null, pinned_by: null });
      save(db);
      return true;
    },
    async deletePush(name, tok) { await auth(name, tok); },
    async cleanupOrphans() { return 0; },
  };
}
