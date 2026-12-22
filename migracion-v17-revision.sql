-- =================================================================
--  TEAM BRÓCOLI · migración v17: revisión general y nuevas normas
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v16
--  (se puede repetir). No borra ni cambia fichajes, votos ni apuestas.
--   · El entreno se sube el mismo día, con margen hasta las 2:00 de la
--     madrugada. Las justificaciones, igual (o con antelación).
--   · Una justificación rechazada se recurre hasta 4 días después.
--   · El resumen de la semana lo manda la base de datos los lunes a las
--     12:00, y las apuestas se pagan los martes a las 12:00.
--   · «Entreno» en lugar de «fichaje» en todos los avisos.
--   · Un entreno con juicio ya no se puede borrar (se podía borrar el
--     anulado y volver a fichar el mismo día).
--   · Una justificación con votos ya no se puede retirar, y solo se
--     recurre cuando está rechazada, no a mitad de votación.
--   · Cuotas: quien lleva poco tiempo (o nadie ha fichado todavía)
--     parte de la media, no de "no va nunca".
--   · El recordatorio de las 21:00 solo habla de faltas en temporada.
--   · El poder del mes sale aunque las semanas se paguen desordenadas.
--   · Si se quita a alguien, las apuestas sobre él se devuelven.
-- =================================================================

-- -----------------------------------------------------------------
-- 0. FECHAS
-- -----------------------------------------------------------------
-- Temporada: igual que SEASON_START y SEASON_END en config.js
create or replace function brocoli._season_start() returns date language sql immutable as $$ select date '2027-01-04' $$;
create or replace function brocoli._season_end()   returns date language sql immutable as $$ select date '2027-12-26' $$;
-- Primer día que sigue abierto: hasta las 2:00 todavía vale el de ayer
create or replace function brocoli._first_open_day() returns date
language sql stable as $$ select ((now() at time zone 'Europe/Madrid') - interval '2 hours')::date $$;
revoke all on function brocoli._season_start(), brocoli._season_end(), brocoli._first_open_day() from public, anon, authenticated;

create or replace function brocoli.add_checkin(p_name text, p_pin text, p_day date, p_photo_path text, p_photo_day date default null)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  today  date := (now() at time zone 'Europe/Madrid')::date;
  new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_day is null or p_day > today then raise exception 'Solo se puede subir el entreno de hoy'; end if;
  if p_day < brocoli._first_open_day() then raise exception 'El plazo de ese día se cerró a las 2:00 de la madrugada'; end if;
  if p_photo_path is null or length(p_photo_path) < 5 or p_photo_path ~ '^(chat|avatars)/' then
    raise exception 'Falta la foto';
  end if;
  if not brocoli._photo_exists(p_photo_path) then raise exception 'La foto no se ha subido bien. Prueba otra vez'; end if;
  if brocoli._photo_in_use(p_photo_path) then raise exception 'Esa foto ya está usada'; end if;
  -- Solo se guarda si la foto es de un día anterior al del entreno (y es una fecha razonable)
  if p_photo_day is not null and (p_photo_day >= p_day or p_photo_day < date '2000-01-01') then
    p_photo_day := null;
  end if;
  insert into brocoli.checkins (player, day, photo_path, photo_day)
  values (p_name, p_day, p_photo_path, p_photo_day)
  returning id into new_id;
  return new_id;
exception when unique_violation then
  raise exception 'Ya has subido el entreno de ese día';
end;
$$;

create or replace function brocoli.add_excuse(p_name text, p_pin text, p_day date, p_reason text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_day is null or p_day < brocoli._first_open_day() or p_day > (now() at time zone 'Europe/Madrid')::date + 14 then
    raise exception 'Solo se puede justificar el mismo día (hasta las 2:00) o hasta 14 días antes';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Explica el motivo'; end if;
  insert into brocoli.excuses (player, day, reason) values (p_name, p_day, left(trim(p_reason), 200));
exception when unique_violation then
  raise exception 'Ya hay una justificación para ese día';
end;
$$;

-- -----------------------------------------------------------------
-- 1. JUICIOS
-- -----------------------------------------------------------------
create or replace function brocoli.delete_checkin(p_name text, p_pin text, p_id uuid)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare path text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.checkins where id = p_id and player = p_name for update;   -- que no entre una denuncia a la vez
  if exists (select 1 from brocoli.trials where checkin_id = p_id and player = p_name) then
    raise exception 'Este entreno ha pasado por un juicio: no se puede borrar';
  end if;
  delete from brocoli.checkins where id = p_id and player = p_name returning photo_path into path;
  return path;
end;
$$;

create or replace function brocoli.delete_excuse(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.excuses where id = p_id and player = p_name for update;
  if exists (select 1 from brocoli.excuse_votes where excuse_id = p_id) then raise exception 'Ya hay votos: no se puede retirar'; end if;
  delete from brocoli.excuses where id = p_id and player = p_name;
end;
$$;

create or replace function brocoli.vote_excuse(p_name text, p_pin text, p_id uuid, p_accept boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare ex brocoli.excuses;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into ex from brocoli.excuses where id = p_id for update;
  if not found then raise exception 'Ese juicio no existe'; end if;
  if ex.player = p_name then raise exception 'No puedes votar en tu propio juicio'; end if;
  if p_accept is null then raise exception 'Voto no válido'; end if;
  if exists (select 1 from brocoli.excuse_votes where excuse_id = p_id and voter = p_name
              and round = case when ex.appeal_at is null then 1 else 2 end) then
    raise exception 'Ya has votado. El voto es definitivo';
  end if;
  if brocoli._excuse_status(p_id) <> 'pending' then raise exception 'La votación ya está cerrada'; end if;
  insert into brocoli.excuse_votes (excuse_id, voter, round, accept)
  values (p_id, p_name, case when ex.appeal_at is null then 1 else 2 end, p_accept);
end;
$$;

create or replace function brocoli.appeal_excuse(p_name text, p_pin text, p_id uuid, p_text text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare ex brocoli.excuses;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into ex from brocoli.excuses where id = p_id and player = p_name for update;
  if not found then raise exception 'Solo el acusado puede recurrir'; end if;
  if ex.appeal_at is not null then raise exception 'Ya usaste tu recurso'; end if;
  if brocoli._excuse_status(p_id) <> 'rejected' then raise exception 'Tu justificación no está rechazada'; end if;
  if now() >= ex.created_at + interval '96 hours' then raise exception 'Se ha pasado el plazo para recurrir'; end if;
  if length(trim(coalesce(p_text, ''))) < 5 then raise exception 'Escribe tu alegato'; end if;
  update brocoli.excuses set appeal = left(trim(p_text), 500), appeal_at = now() where id = p_id;
end;
$$;

-- -----------------------------------------------------------------
-- 2. PLANES Y CHAT
-- -----------------------------------------------------------------
-- Dos móviles a la vez ya no dan error
create or replace function brocoli.set_plan(p_name text, p_pin text, p_day date, p_going boolean, p_time text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
  pl    brocoli.plans;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_day is null or p_day not in (today, today + 1) then
    raise exception 'Solo puedes apuntarte para hoy o mañana';
  end if;
  p_time := nullif(btrim(p_time), '');
  if p_time is not null and p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Hora no válida';
  end if;
  if p_going then
    insert into brocoli.plans (player, day, at_time) values (p_name, p_day, p_time)
    on conflict (player, day) do update set cancelled_at = null, at_time = excluded.at_time;
    return;
  end if;
  select * into pl from brocoli.plans where player = p_name and day = p_day;
  if not found or pl.cancelled_at is not null then return; end if;
  if p_day > today or now() - pl.created_at < interval '10 minutes' then
    delete from brocoli.plans where player = p_name and day = p_day;
  else
    update brocoli.plans set cancelled_at = now() where player = p_name and day = p_day;
  end if;
end;
$$;

-- Nadie puede escribir un mensaje que parezca de la propia app
create or replace function brocoli.send_message(p_name text, p_pin text, p_body text, p_photo_path text default null, p_reply_to bigint default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and p_photo_path is null then raise exception 'Mensaje vacío'; end if;
  if btrim(coalesce(p_body, '')) ~ '^(📋 Resumen|🎰 Apuestas|🛋️ Toque para|👑 Poder del mes|👑 Sentencia para)' then
    raise exception 'Ese encabezado es solo para los mensajes automáticos';
  end if;
  if p_photo_path is not null and (p_photo_path !~ '^chat/' or not brocoli._photo_exists(p_photo_path)) then
    raise exception 'La foto no se ha subido bien. Prueba otra vez';
  end if;
  if p_reply_to is not null and not exists (select 1 from brocoli.messages where id = p_reply_to) then
    p_reply_to := null;
  end if;
  insert into brocoli.messages (player, body, photo_path, reply_to)
  values (p_name, left(trim(coalesce(p_body, '')), 500), p_photo_path, p_reply_to);
end;
$$;

-- -----------------------------------------------------------------
-- 2b. RESUMEN DE LA SEMANA: lunes a las 12:00 (hora de Madrid), sin que
--     nadie tenga que abrir la app. Mismas cuentas que la app.
-- -----------------------------------------------------------------
drop function if exists brocoli.post_weekly_summary(text, text, date, text);

create or replace function brocoli._weekly_summary()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  local timestamp := now() at time zone 'Europe/Madrid';
  mon   date := date_trunc('week', local)::date - 7;
  sun   date := mon + 6;
  goal  int  := 3;                         -- igual que WEEKLY_GOAL en config.js
  mes   text[] := array['ene','feb','mar','abr','may','jun','jul','ago','sept','oct','nov','dic'];
  wd    text[] := array['lun','mar','mié','jue','vie','sáb','dom'];
  counted boolean := sun >= brocoli._season_start() and mon <= brocoli._season_end();
  d jsonb; best int; total int; txt text; x text; mid bigint;
begin
  if extract(isodow from local) <> 1 or extract(hour from local) <> 12 then return; end if;
  if exists (select 1 from brocoli.weekly_summaries where week = mon) then return; end if;

  with p as (
    select name, pos, greatest(mon, brocoli._season_start(), (created_at at time zone 'Europe/Madrid')::date) as d1,
           least(sun, brocoli._season_end()) as d2
      from brocoli.players),
  c as (
    select p.*,
      (select count(distinct v.day) from brocoli.valid_checkins v where v.player = p.name and v.day between mon and sun)::int as n,
      (select count(distinct v.day) from brocoli.valid_checkins v where v.player = p.name and v.day between d1 and d2)::int as ns,
      (select count(*) from brocoli.excuses e where e.player = p.name and e.day between d1 and d2 and brocoli._excuse_status(e.id) <> 'rejected'
          and not exists (select 1 from brocoli.valid_checkins v where v.player = p.name and v.day = e.day))::int as j,
      (select count(*) from brocoli.kudos k join brocoli.valid_checkins v on v.id = k.checkin_id
        where v.player = p.name and k.player <> p.name and v.day between mon and sun)::int as k,
      (select string_agg(wd[extract(isodow from pl.day)::int], ', ' order by pl.day) from brocoli.plans pl
        where pl.player = p.name and pl.day between mon and sun and pl.cancelled_at is not null
          and not exists (select 1 from brocoli.valid_checkins v where v.player = p.name and v.day = pl.day)) as raj
      from p),
  g as (select c.*, case when counted and d2 >= d1 then greatest(0, round(goal * (d2 - d1 + 1) / 7.0)::int - j) end as goal_p from c)
  select jsonb_agg(jsonb_build_object('name', name, 'pos', pos, 'n', n, 'k', k, 'raj', raj, 'goal', goal_p, 'miss', greatest(0, goal_p - ns)) order by pos), max(n), sum(n)
    into d, best, total from g;
  if total = 0 and not exists (select 1 from jsonb_array_elements(d) e where (e->>'miss')::int > 0) then return; end if;

  txt := '📋 Resumen ' || extract(day from mon) || '–' || extract(day from sun) || ' ' || mes[extract(month from sun)::int];
  if best > 0 then
    -- Si empatan a entrenos, quien recibió más ánimos
    select string_agg(e->>'name', ' y ' order by (e->>'pos')::int) into x from jsonb_array_elements(d) e
     where (e->>'n')::int = best and (e->>'k')::int = (select max((f->>'k')::int) from jsonb_array_elements(d) f where (f->>'n')::int = best);
    txt := txt || E'\n🏆 MVP: ' || x || ' (' || best || case when best = 1 then ' entreno)' else ' entrenos)' end;
  else txt := txt || E'\n🏆 MVP: desierto. Nadie fue 🛋️';
  end if;
  if counted then
    select string_agg((e->>'name') || ' ' || (e->>'miss'), ', ' order by (e->>'miss')::int desc, (e->>'pos')::int) into x from jsonb_array_elements(d) e where (e->>'miss')::int > 0;
    txt := txt || E'\n❌ Faltas: ' || coalesce(x, 'ninguna 🎉');
  end if;
  select string_agg((e->>'name') || ' (' || (e->>'raj') || ')', ', ' order by (e->>'pos')::int) into x from jsonb_array_elements(d) e where e->>'raj' is not null;
  if x is not null then txt := txt || E'\n🐔 Rajadas: ' || x; end if;
  if counted then
    select string_agg(e->>'name', ', ' order by (e->>'pos')::int) into x from jsonb_array_elements(d) e where (e->>'miss')::int = 0 and (e->>'goal')::int > 0;
    if x is not null then txt := txt || E'\n✅ Cumplen: ' || x; end if;
  end if;
  txt := txt || E'\nEquipo: ' || total || case when total = 1 then ' entreno' else ' entrenos' end || '. ¡Nueva semana, a por ella! 🥦';

  insert into brocoli.weekly_summaries (week) values (mon) on conflict (week) do nothing;
  if not found then return; end if;
  insert into brocoli.messages (player, body) select name, left(txt, 500) from brocoli.players order by pos nulls last, created_at, name limit 1 returning id into mid;
  update brocoli.weekly_summaries set message_id = mid where week = mon;
end;
$$;
revoke all on function brocoli._weekly_summary() from public, anon, authenticated;

-- pg_cron va en UTC: se lanza a las 10 y a las 11 UTC y solo actúa cuando en Madrid son las 12
select cron.unschedule('brocoli-resumen') where exists (select 1 from cron.job where jobname = 'brocoli-resumen');
select cron.schedule('brocoli-resumen', '0,20 10,11 * * 1', 'select brocoli._weekly_summary()');

-- -----------------------------------------------------------------
-- 3. APUESTAS
-- -----------------------------------------------------------------
-- Probabilidad diaria: sus fichajes de las últimas 8 semanas (o desde que
-- se unió, o desde que el grupo empezó a fichar) mezclados con una media.
create or replace function brocoli._bet_rate(p_player text, p_week date) returns float8
language plpgsql stable security definer set search_path = brocoli
as $$
declare since date; n int;
begin
  select least(p_week, greatest(p_week - 56,
           coalesce((select min(day) from brocoli.valid_checkins where day < p_week), p_week),
           (select (created_at at time zone 'Europe/Madrid')::date from brocoli.players where name = p_player))) into since;
  select count(distinct day) into n from brocoli.valid_checkins where player = p_player and day >= since and day < p_week;
  return (n + 6.0) / ((p_week - since) + 14);
end;
$$;
revoke all on function brocoli._bet_rate(text, date) from public, anon, authenticated;

do $$
declare f text; g text; wk text;
begin
  -- Cuotas nuevas al abrir la semana y en los duelos
  foreach g in array array['_bets_open()', '_bets_duels(date)'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    if f not like '%_bet_rate%' then
      wk := case when g like '_bets_open%' then 'mon' else 'p_week' end;
      f := regexp_replace(f, 'select p\.name, \(\(select count.*?\(span \+ 14\) as p', 'select p.name, brocoli._bet_rate(p.name, ' || wk || ') as p');
      if f not like '%_bet_rate%' then raise exception 'No encuentro las cuotas en %', g; end if;
      execute f;
    end if;
  end loop;

  f := pg_get_functiondef('brocoli._bets_settle(date)'::regprocedure);
  -- Apuestas sobre alguien que ya no está: se devuelven
  if f not like '%Quien ya no está%' then
    if f not like '%  -- Un empate en un duelo cuenta como cuota 1%' then raise exception 'No encuentro el pago de apuestas'; end if;
    f := replace(f, '  -- Un empate en un duelo cuenta como cuota 1',
      E'  -- Quien ya no está en el grupo: nula\n  update brocoli.bet_markets set result = ''void''\n   where week = p_week and ((a is not null and not cnt ? a) or (b is not null and not cnt ? b));\n\n  -- Un empate en un duelo cuenta como cuota 1');
  end if;
  -- Poder del mes: cuando están pagadas todas las semanas del mes, sea cual sea la última en pagarse
  if f like '%if to_char(p_week + 7, ''YYYY-MM'') <> ym and not exists (%' then
    f := replace(f, 'if to_char(p_week + 7, ''YYYY-MM'') <> ym and not exists (',
      'if exists (select 1 from brocoli.bet_weeks where to_char(week, ''YYYY-MM'') = ym and to_char(week + 7, ''YYYY-MM'') <> ym) and not exists (');
    f := replace(f, '(ym || ''-01'')::date, p_week)', '(ym || ''-01'')::date, ((ym || ''-01'')::date + interval ''1 month - 1 day'')::date)');
  end if;
  if f not like '%to_char(week + 7,%' or f like '%-01'')::date, p_week)%' then raise exception 'No encuentro el poder del mes'; end if;
  execute f;

  -- Se paga (y se avisa) los martes a las 12:00, no a las 9:00
  f := pg_get_functiondef('brocoli._bets_tick()'::regprocedure);
  if f like '%between 9 and 22%' then execute replace(f, 'between 9 and 22', 'between 12 and 22');
  elsif f not like '%between 12 and 22%' then raise exception 'No encuentro la hora de pago'; end if;
end $$;

-- -----------------------------------------------------------------
-- 4. RECORDATORIO DE LAS 21:00: las faltas solo existen en temporada
-- -----------------------------------------------------------------
create or replace function brocoli._push_reminder()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  goal  int := 3;                          -- igual que WEEKLY_GOAL en config.js
  local timestamp := now() at time zone 'Europe/Madrid';
  today date := local::date;
  mon   date := date_trunc('week', local)::date;
  days_left int := (mon + 6) - today + 1;  -- hoy incluido, hasta el domingo
  going text[];
  risk  text[];
begin
  if extract(hour from local) <> 21 then return; end if;
  -- 1. Dijeron "hoy voy" y no han subido su entreno
  select coalesce(array_agg(p.player), '{}') into going
    from brocoli.plans p
   where p.day = today and p.cancelled_at is null
     and not exists (select 1 from brocoli.checkins c where c.player = p.player and c.day = today);
  perform brocoli._push('reminder', going, '📸 ¿Fuiste al final?', 'Dijiste que ibas hoy y aún no has subido tu entreno. Tienes hasta las 2:00.', './?go=home');
  if today not between brocoli._season_start() and brocoli._season_end() then return; end if;
  -- 2. En riesgo: si hoy no cuenta, ya no llegan al mínimo de la semana. Cada día justificado
  --    baja el mínimo en 1. Quien se ha unido esta semana tiene un mínimo menor: no se le avisa.
  select coalesce(array_agg(pl.name), '{}') into risk
    from brocoli.players pl
   where pl.name <> all(going)
     and (pl.created_at at time zone 'Europe/Madrid')::date <= mon
     and not exists (select 1 from brocoli.checkins c where c.player = pl.name and c.day = today)
     and not exists (select 1 from brocoli.excuses e where e.player = pl.name and e.day = today and brocoli._excuse_status(e.id) <> 'rejected')
     and goal
         - (select count(*) from brocoli.valid_checkins c where c.player = pl.name and c.day between mon and mon + 6)
         - (select count(*) from brocoli.excuses e where e.player = pl.name and e.day between mon and mon + 6 and brocoli._excuse_status(e.id) <> 'rejected'
              and not exists (select 1 from brocoli.valid_checkins c where c.player = pl.name and c.day = e.day))
         >= days_left;
  perform brocoli._push('reminder', risk, '⚠️ Hoy te juegas una falta', 'Si no entrenas hoy, no llegas al mínimo de la semana. Tienes hasta las 2:00 para subirlo.', './?go=home');
end;
$$;
revoke all on function brocoli._push_reminder() from public, anon, authenticated;

-- -----------------------------------------------------------------
-- 5. «ENTRENO» EN LUGAR DE «FICHAJE» en el resto de avisos y errores
-- -----------------------------------------------------------------
do $$
declare f text; g text; p text[];
begin
  foreach g in array array['open_trial(text,text,uuid,text,text)', 'vote_trial(text,text,uuid,boolean)', '_push_on_trial()', 'send_nudge(text,text,text)'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    foreach p slice 1 in array array[['Ese fichaje', 'Ese entreno'], ['El fichaje del', 'El entreno del'], ['su fichaje del', 'su entreno del'], ['tu fichaje del', 'tu entreno del'],
                                     ['todavía no ha fichado nunca', 'todavía no ha ido nunca'], ['% fichó hace poco', '% fue hace poco']] loop
      f := replace(f, p[1], p[2]);
    end loop;
    if f ~ 'fich(aj|ad|ó)' then raise exception 'Queda «fichaje» en %', g; end if;
    execute f;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true" cinco veces
select pg_get_functiondef('brocoli._bets_open()'::regprocedure) like '%_bet_rate%' as cuotas,
       pg_get_functiondef('brocoli._bets_settle(date)'::regprocedure) like '%Quien ya no está%' as pagos,
       pg_get_functiondef('brocoli.delete_checkin(text,text,uuid)'::regprocedure) like '%juicio%' as juicios,
       pg_get_functiondef('brocoli._bets_tick()'::regprocedure) like '%between 12 and 22%' as horas,
       exists (select 1 from cron.job where jobname = 'brocoli-resumen') as resumen;
