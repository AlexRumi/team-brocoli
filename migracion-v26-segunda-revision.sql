-- =================================================================
--  TEAM BRÓCOLI · migración v26: segunda revisión
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v25.
--  No borra ningún dato ni crea tablas: solo cambia funciones.
-- =================================================================
-- 1. Botón «PIN olvidado» (solo el administrador)
create or replace function brocoli.reset_pin(p_name text, p_pin text, p_who text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede borrar un PIN'; end if;
  if p_who = p_name then raise exception 'No puedes borrar tu propio PIN'; end if;
  update brocoli.players set pin_hash = null where name = p_who;
  if not found then raise exception 'Ese jugador no existe'; end if;
  delete from brocoli.sessions where player = p_who;
  delete from brocoli.login_attempts where player = p_who;
end;
$$;
revoke all on function brocoli.reset_pin(text, text, text) from public;
grant execute on function brocoli.reset_pin(text, text, text) to anon, authenticated;

-- 2. Las apuestas semanales abren con la temporada, no la semana de antes
CREATE OR REPLACE FUNCTION brocoli._bets_open()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'brocoli'
AS $function$
declare
  today date := brocoli._bet_today();
  mon   date := today - (extract(isodow from today)::int - 1);
  ends  timestamptz := (mon + 2)::timestamp at time zone 'Europe/Madrid';
  prev  date;
  since date;
  span  int;
  pl    text[];          -- jugadores, de más a menos constantes
  pr    float8[];
  np    int; i int; j int; k int; t int; x int := 0; line int;
  acc   float8; win float8; lose float8; q float8;
  dist  float8[]; nxt float8[];
begin
  if mon < brocoli._season_start() then return; end if;   -- la primera semana de apuestas es la primera de la temporada
  if now() >= ends or exists (select 1 from brocoli.bet_weeks where week = mon) then return; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-bets'));
  if exists (select 1 from brocoli.bet_weeks where week = mon) then return; end if;
  select max(week) into prev from brocoli.bet_weeks where week < mon;
  insert into brocoli.bet_weeks (week, closes_at) values (mon, ends);

  -- 1.000 para empezar; después 100 cada lunes, salvo a quien no jugó la semana anterior
  insert into brocoli.bet_grants (player, week, amount)
  select p.name, mon, case when not exists (select 1 from brocoli.bet_grants g where g.player = p.name) then 1000 else 100 end
    from brocoli.players p
   where not exists (select 1 from brocoli.bet_grants g where g.player = p.name)
      or prev is null
      or exists (select 1 from brocoli.bets b where b.player = p.name and b.week = prev)
      or exists (select 1 from brocoli.bet_porra o where o.player = p.name and o.week = prev);

  -- Probabilidad diaria: su historial mezclado con una media (pesa como 2 semanas)
  select greatest(mon - 56, min(day)) into since from brocoli.valid_checkins where day < mon;
  span := coalesce(mon - since, 0);
  select array_agg(name order by p desc, name), array_agg(p order by p desc, name) into pl, pr from (
    select p.name, brocoli._bet_rate(p.name, mon) as p
      from brocoli.players p) s;
  np := cardinality(pl);

  for i in 1..np loop
    q := 0; for k in 0..2 loop q := q + brocoli._bet_binom(k, pr[i]); end loop;
    acc := q + brocoli._bet_binom(3, pr[i]);
    insert into brocoli.bet_markets (week, key, kind, a, line, label, odds, pos) values
      (mon, 'falla:'  || pl[i], 'falla',  pl[i], null, pl[i] || ' falla la semana',     brocoli._bet_odds(q),       i * 10),
      (mon, 'cumple:' || pl[i], 'cumple', pl[i], null, pl[i] || ' cumple la semana',    brocoli._bet_odds(1 - q),   i * 10 + 1),
      (mon, 'mas:'    || pl[i], 'mas',    pl[i], 3,    pl[i] || ' hace más de 3 entrenos', brocoli._bet_odds(1 - acc), i * 10 + 2),
      (mon, 'cero:'   || pl[i], 'cero',   pl[i], null, pl[i] || ' no pisa el gym',      brocoli._bet_odds(brocoli._bet_binom(0, pr[i])), i * 10 + 3);
    -- MVP: el que más días va (si empatan, ganan todos los empatados)
    win := 0;
    for k in 1..7 loop
      q := brocoli._bet_binom(k, pr[i]);
      for j in 1..np loop
        if j <> i then
          acc := 0; for t in 0..k loop acc := acc + brocoli._bet_binom(t, pr[j]); end loop;
          q := q * acc;
        end if;
      end loop;
      win := win + q;
    end loop;
    insert into brocoli.bet_markets (week, key, kind, a, label, odds, pos)
    values (mon, 'mvp:' || pl[i], 'mvp', pl[i], pl[i] || ' es quien más va', brocoli._bet_odds(win), 1000 + i);
  end loop;

  -- Duelos entre los de nivel parecido (si empatan, se devuelve)
  i := 1;
  while np >= 2 and i <= np loop
    if i = np then i := np - 1; end if;
    win := 0; lose := 0;
    for k in 0..7 loop for t in 0..7 loop
      q := brocoli._bet_binom(k, pr[i]) * brocoli._bet_binom(t, pr[i + 1]);
      if k > t then win := win + q; elsif t > k then lose := lose + q; end if;
    end loop; end loop;
    insert into brocoli.bet_markets (week, key, kind, a, b, label, odds, pos) values
      (mon, 'duelo:' || pl[i] || ':' || pl[i + 1], 'duelo', pl[i], pl[i + 1], pl[i] || ' va más días que ' || pl[i + 1], brocoli._bet_odds(win / (win + lose)), 2000 + i * 2),
      (mon, 'duelo:' || pl[i + 1] || ':' || pl[i], 'duelo', pl[i + 1], pl[i], pl[i + 1] || ' va más días que ' || pl[i], brocoli._bet_odds(lose / (win + lose)), 2001 + i * 2);
    i := i + 2;
  end loop;

  perform brocoli._bets_duels(mon);

  -- Total del grupo
  dist := array[1.0::float8]; acc := 0;
  for i in 1..np loop
    acc := acc + 7 * pr[i];
    nxt := array_fill(0::float8, array[cardinality(dist) + 7]);
    for j in 1..cardinality(dist) loop for k in 0..7 loop
      nxt[j + k] := nxt[j + k] + dist[j] * brocoli._bet_binom(k, pr[i]);
    end loop; end loop;
    dist := nxt;
  end loop;
  line := floor(acc + 0.5)::int; win := 0;
  for j in line + 2..cardinality(dist) loop win := win + dist[j]; end loop; -- dist[1] = 0 entrenos
  insert into brocoli.bet_markets (week, key, kind, line, label, odds, pos)
  values (mon, 'total', 'total', line, 'El grupo suma más de ' || line || ' entrenos', brocoli._bet_odds(win), 3000);
end;
$function$;

-- 3. No se paga mientras quede un recurso por presentar
CREATE OR REPLACE FUNCTION brocoli._bets_tick()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'brocoli'
AS $function$
declare local timestamp := now() at time zone 'Europe/Madrid'; r record;
begin
  perform brocoli._bets_open();
  begin perform brocoli._futures_tick(); exception when others then raise warning 'apuestas a futuro: %', sqlerrm; end;
  -- Martes a las 20:00, a quien no haya jugado
  if extract(isodow from local) = 2 and extract(hour from local) >= 20 then
    for r in update brocoli.bet_weeks set reminded = true where not reminded and closes_at > now() returning week loop
      perform brocoli._push('reminder',
        array(select name from brocoli.players p
               where not exists (select 1 from brocoli.bets where week = r.week and player = p.name)
                 and not exists (select 1 from brocoli.bet_porra where week = r.week and player = p.name)),
        '🐔 ¿No apuestas?', 'Se cierra hoy a las 23:59. Si no juegas, te quedas sin los 100 brocoins del lunes.', './?go=bets');
    end loop;
  end if;
  if extract(hour from local) between 12 and 22 then
    for r in select week from brocoli.bet_weeks w
              where settled_at is null and local::date >= week + 8
                and not exists (select 1 from brocoli.excuse_days e
                                 where e.day between w.week and w.week + 6 and brocoli._excuse_status(e.id) = 'pending')
              and not exists (select 1 from brocoli.trials t where t.day between w.week and w.week + 6 and brocoli._trial_status(t.id) = 'pending')
                -- ni recursos que aún se puedan presentar
                and not exists (select 1 from brocoli.excuses x where x.day <= w.week + 6 and coalesce(x.day_end, x.day) >= w.week and x.appeal_at is null
                                  and x.created_at > now() - interval '96 hours' and brocoli._excuse_status(x.id) = 'rejected')
                and not exists (select 1 from brocoli.trials t where t.day <= w.week + 6 and t.day >= w.week and t.appeal_at is null
                                  and t.created_at > now() - interval '96 hours' and brocoli._trial_status(t.id) = 'guilty') order by week loop
      perform brocoli._bets_settle(r.week);
    end loop;
  end if;
  -- El registro de tareas de pg_cron no se borra solo: se guardan 3 días de las nuestras
  if extract(hour from local) = 4 then
    begin
      delete from cron.job_run_details d using cron.job j
       where j.jobid = d.jobid and j.jobname like 'brocoli-%' and d.end_time < now() - interval '3 days';
    exception when others then raise warning 'limpieza de cron: %', sqlerrm;
    end;
  end if;
end;
$function$;

-- 4. Apuestas a futuro: cuotas nuevas cada noche y no cada lunes
CREATE OR REPLACE FUNCTION brocoli._futures_tick()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'brocoli'
AS $function$
declare
  local timestamp := now() at time zone 'Europe/Madrid'; today date := local::date;
  s0 date := brocoli._season_start(); s1 date := brocoli._season_end(); o date; e date; r record;
begin
  if today between s0 and s1 then
    -- 270 días: del 4 de enero al 30 de septiembre
    insert into brocoli.bet_periods (period, opens, ends, closes_at)
    values (to_char(s0, 'YYYY'), s0, s1, (s0 + 270)::timestamp at time zone 'Europe/Madrid') on conflict do nothing;
    o := greatest(date_trunc('month', local)::date, s0); e := least((date_trunc('month', local) + interval '1 month - 1 day')::date, s1);
    if e - o >= 13 and today < o + 7 then
      insert into brocoli.bet_periods (period, opens, ends, closes_at)
      values (to_char(today, 'YYYY-MM'), o, e, (o + 7)::timestamp at time zone 'Europe/Madrid') on conflict do nothing;
    end if;
    for r in select period from brocoli.bet_periods where ends >= today and settled_at is null and (odds_week is null or (odds_week <> today and extract(hour from local) >= 2)) loop
      perform brocoli._futures_odds(r.period);
    end loop;
  end if;
  if extract(hour from local) between 12 and 22 then
    for r in select period from brocoli.bet_periods x where settled_at is null and today >= x.ends + 2
                and not exists (select 1 from brocoli.excuse_days d where d.day <= x.ends and brocoli._excuse_status(d.id) = 'pending')
                and not exists (select 1 from brocoli.trials t where t.day <= x.ends and brocoli._trial_status(t.id) = 'pending')
                and not exists (select 1 from brocoli.excuses y where y.day <= x.ends and coalesce(y.day_end, y.day) >= x.opens and y.appeal_at is null
                                  and y.created_at > now() - interval '96 hours' and brocoli._excuse_status(y.id) = 'rejected')
                and not exists (select 1 from brocoli.trials t where t.day <= x.ends and t.day >= x.opens and t.appeal_at is null
                                  and t.created_at > now() - interval '96 hours' and brocoli._trial_status(t.id) = 'guilty') order by ends, period desc loop
      perform brocoli._futures_settle(r.period);
    end loop;
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION brocoli._futures_odds(p_period text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'brocoli'
AS $function$
declare
  sims constant int := 1000;
  per   brocoli.bet_periods;
  today date := (now() at time zone 'Europe/Madrid')::date;
  mon   date := date_trunc('week', today)::date;
  year  boolean := length(p_period) = 4;
  pl text[]; pr float8[]; n0 int[]; m0 int[]; b0 int[]; r0 int[]; g0 int[]; wk0 int[]; lam float8[];
  np int; nw int; off int[]; i int; w int; s int; t int; x int; y int; g int; av int; rem int; k int; ws date; we date;
  nn int[]; mm int[]; bb int[]; gg int[]; p float8; run int; tot int; mx int; q float8; l int; pos int := 0;
  wr int[]; wl int[]; wb int[]; wg int[]; tots int[] := '{}';
begin
  select * into per from brocoli.bet_periods where period = p_period for update;
  if not found or per.settled_at is not null then return; end if;   -- cerrado el plazo se siguen calculando, para poder cerrar apuestas
  select array_agg(f.name order by f.name), array_agg(brocoli._bet_rate(f.name, today) order by f.name), array_agg(f.n order by f.name), array_agg(f.miss order by f.name),
         array_agg(f.best order by f.name), array_agg(f.run order by f.name), array_agg(f.ghosts order by f.name),
         array_agg((select count(distinct c.day)::int from brocoli.valid_checkins c where c.player = f.name and c.day between mon and today) order by f.name)
    into pl, pr, n0, m0, b0, r0, g0, wk0 from brocoli._future_stats(per.opens, per.ends) f;
  np := cardinality(pl);
  if np is null then return; end if;
  nw := (per.ends - mon) / 7 + 1;
  -- Días ya justificados (vacaciones, lesiones) de cada uno en cada semana que queda
  select array_agg((select count(distinct e.day)::int from brocoli.excuse_days e where e.player = pl[a.i] and e.day between greatest(today, mon + 7 * (b.w - 1)) and mon + 7 * (b.w - 1) + 6
                      and brocoli._excuse_status(e.id) <> 'rejected') order by a.i, b.w)
    into off from generate_series(1, np) a(i), generate_series(1, nw) b(w);
  select array_agg((g0[i2] + 1.0) / ((today - per.opens) + 30) * (per.ends - today + 1) order by i2) into lam from generate_series(1, np) i2;
  wr := array_fill(0, array[np]); wl := wr; wb := wr; wg := wr;

  for s in 1..sims loop
    nn := n0; mm := m0; bb := b0; gg := g0; tot := 0;
    for i in 1..np loop
      -- Nadie es igual de constante todo el año: su ritmo varía en cada intento
      p := least(0.95, greatest(0.03, pr[i] + (case when year then 0.10 else 0.06 end) * sqrt(-2 * ln(1 - random())) * cos(2 * pi() * random())));
      run := r0[i];
      for w in 1..nw loop
        ws := mon + 7 * (w - 1); we := least(ws + 6, brocoli._season_end());
        av := off[(i - 1) * nw + w];
        rem := greatest(0, (we - greatest(ws, today) + 1) - av);
        x := 0; y := 0;
        k := least(rem, greatest(0, least(we, per.ends) - greatest(ws, today, per.opens) + 1));
        for t in 1..rem loop
          if random() < p then x := x + 1; if t <= k then y := y + 1; end if; end if;
        end loop;
        nn[i] := nn[i] + y;
        if w = 1 then x := x + wk0[i]; end if;
        if we <= per.ends then
          g := greatest(0, round(3 * (we - ws + 1) / 7.0)::int - av);
          if x < g then mm[i] := mm[i] + g - x; run := 0; elsif g > 0 or x > 0 then run := run + 1; if run > bb[i] then bb[i] := run; end if; end if;
        end if;
      end loop;
      tot := tot + nn[i];
      if year then q := exp(-lam[i]); p := random(); while p > q loop gg[i] := gg[i] + 1; p := p * random(); end loop; end if;
    end loop;
    select max(v) into mx from unnest(nn) v; for i in 1..np loop if nn[i] = mx then wr[i] := wr[i] + 1; end if; end loop;
    select max(v) into mx from unnest(mm) v; for i in 1..np loop if mm[i] = mx then wl[i] := wl[i] + 1; end if; end loop;
    if year then
      select max(v) into mx from unnest(bb) v; for i in 1..np loop if bb[i] = mx then wb[i] := wb[i] + 1; end if; end loop;
      select max(v) into mx from unnest(gg) v; for i in 1..np loop if gg[i] = mx then wg[i] := wg[i] + 1; end if; end loop;
      tots := tots || tot;
    end if;
  end loop;

  delete from brocoli.bet_future_odds where period = p_period;
  for i in 1..np loop
    insert into brocoli.bet_future_odds (period, kind, a, prob, odds, pos) values
      (p_period, 'rey',   pl[i], (wr[i] + 1.0) / (sims + np), 0, i),
      (p_period, 'loser', pl[i], (wl[i] + 1.0) / (sims + np), 0, 100 + i);
    if year then
      insert into brocoli.bet_future_odds (period, kind, a, prob, odds, pos) values
        (p_period, 'racha',    pl[i], (wb[i] + 1.0) / (sims + np), 0, 200 + i),
        (p_period, 'fantasma', pl[i], (wg[i] + 1.0) / (sims + np), 0, 300 + i);
    end if;
  end loop;
  if year then   -- más de X entrenos entre todos: una fácil, una normal y una difícil
    foreach q in array array[0.25, 0.5, 0.8] loop
      select 10 * round(percentile_cont(q) within group (order by v) / 10)::int into l from unnest(tots) v;
      select count(*) into k from unnest(tots) v where v > l;
      pos := pos + 1;
      insert into brocoli.bet_future_odds (period, kind, line, prob, odds, pos)
      values (p_period, 'total', l, (k + 1.0) / (sims + 2), 0, 400 + pos) on conflict do nothing;
    end loop;
    -- Las que alguien cogió otra semana y ya no se ofrecen
    insert into brocoli.bet_future_odds (period, kind, line, prob, odds, offered, pos)
    select p_period, 'total', f.line, ((select count(*) from unnest(tots) v where v > f.line) + 1.0) / (sims + 2), 0, false, 500
      from (select distinct line from brocoli.bet_futures where period = p_period and kind = 'total' and status = 'open') f on conflict do nothing;
  end if;
  update brocoli.bet_future_odds set odds = brocoli._bet_odds(prob) where period = p_period;
  update brocoli.bet_periods set odds_week = today where period = p_period;
end;
$function$;

-- 5. Sin toques a quien está de vacaciones, lesionado o justificado
CREATE OR REPLACE FUNCTION brocoli.send_nudge(p_name text, p_pin text, p_to text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'brocoli'
AS $function$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
  last_day date;
  idle int;
  msg text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_to is null or p_to = p_name then raise exception 'No puedes darte un toque a ti mismo'; end if;
  if not exists (select 1 from brocoli.players where name = p_to) then raise exception 'Ese jugador no existe'; end if;
  select max(day) into last_day from brocoli.checkins where player = p_to;
  idle := case when last_day is null then null else today - last_day end;
  if idle is not null and idle < 3 then
    raise exception '% fue hace poco: solo se puede dar un toque a quien lleva 3 días sin ir', p_to;
  end if;
  if exists (select 1 from brocoli.excuse_days e where e.player = p_to and e.day = today and brocoli._excuse_status(e.id) <> 'rejected') then
    raise exception '% tiene el día justificado: hoy no se le puede dar un toque', p_to;
  end if;
  begin
    insert into brocoli.nudges (from_player, to_player, day) values (p_name, p_to, today);
  exception when unique_violation then
    raise exception 'Ya le has dado un toque hoy a %', p_to;
  end;
  msg := '🛋️ Toque para ' || p_to || ': ' ||
         case when idle is null then 'todavía no ha ido nunca. ¡Arriba!'
              else 'lleva ' || idle || ' días sin pisar el gym. ¡Arriba!' end;
  insert into brocoli.messages (player, body) values (p_name, msg);
end;
$function$;

-- 6. Textos: fechas entre dos meses y coma decimal
CREATE OR REPLACE FUNCTION brocoli._weekly_summary()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'brocoli'
AS $function$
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
      (select count(distinct e.day) from brocoli.excuse_days e where e.player = p.name and e.day between d1 and d2 and brocoli._excuse_status(e.id) <> 'rejected'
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

  txt := '📋 Resumen ' || extract(day from mon) || case when extract(month from mon) <> extract(month from sun) then ' ' || mes[extract(month from mon)::int] else '' end || '–' || extract(day from sun) || ' ' || mes[extract(month from sun)::int];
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
$function$;

CREATE OR REPLACE FUNCTION brocoli._bets_settle(p_week date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'brocoli'
AS $function$
declare
  cnt    jsonb; miss jsonb; best int; total int;
  tit    jsonb := '[]'; ym text := to_char(p_week, 'YYYY-MM');
  names  text[]; v numeric; msg text; w text; l text; n int;
begin
  perform 1 from brocoli.bet_weeks where week = p_week and settled_at is null for update;
  if not found then return; end if;

  with d as (
    select p.name,
      (select count(distinct c.day) from brocoli.valid_checkins c where c.player = p.name and c.day between p_week and p_week + 6)::int as n,
      (select count(distinct e.day) from brocoli.excuse_days e where e.player = p.name and e.day between p_week and p_week + 6
          and brocoli._excuse_status(e.id) <> 'rejected'
          and not exists (select 1 from brocoli.valid_checkins c where c.player = p.name and c.day = e.day))::int as j
      from brocoli.players p)
  select jsonb_object_agg(name, d.n), jsonb_object_agg(name, greatest(0, 3 - d.j - d.n)), max(d.n), sum(d.n)
    into cnt, miss, best, total from d;

  update brocoli.bet_markets m set result = case m.kind
      when 'falla'  then case when (miss->>m.a)::int > 0 then 'won' else 'lost' end
      when 'cumple' then case when (miss->>m.a)::int = 0 then 'won' else 'lost' end
      when 'mas'    then case when (cnt->>m.a)::int > m.line then 'won' else 'lost' end
      when 'cero'   then case when (cnt->>m.a)::int = 0 then 'won' else 'lost' end
      when 'mvp'    then case when best > 0 and (cnt->>m.a)::int = best then 'won' else 'lost' end
      when 'duelo'  then case when (cnt->>m.a)::int = (cnt->>m.b)::int then 'void' when (cnt->>m.a)::int > (cnt->>m.b)::int then 'won' else 'lost' end
      when 'total'  then case when total > m.line then 'won' else 'lost' end end
   where m.week = p_week;

  -- De vacaciones o lesionado 3 días o más (ya no tenía que ir): sus apuestas se devuelven
  update brocoli.bet_markets m set result = 'void'
   where m.week = p_week and exists (
     select 1 from brocoli.excuses x
      where x.player in (m.a, m.b) and x.day_end is not null and brocoli._excuse_status(x.id) <> 'rejected'
        and least(x.day_end, p_week + 6) - greatest(x.day, p_week) >= 2);

  -- Quien ya no está en el grupo: nula
  update brocoli.bet_markets set result = 'void'
   where week = p_week and ((a is not null and not cnt ? a) or (b is not null and not cnt ? b));

  -- Un empate en un duelo cuenta como cuota 1
  update brocoli.bets b set status = r.st, odds = case when r.st = 'won' then r.o else b.odds end,
         payout = case r.st when 'won' then round(b.stake * r.o) when 'void' then b.stake else 0 end
    from (select x.id,
            case when bool_or(m.result = 'lost') then 'lost' when bool_and(m.result = 'void') then 'void' else 'won' end as st,
            least(100, round(exp(sum(case when m.result = 'won' then ln(m.odds) else 0 end)), 2)) as o
            from brocoli.bets x join brocoli.bet_markets m on m.week = x.week and m.key = any(x.legs)
           where x.week = p_week group by x.id) r
   where b.id = r.id;

  -- Porra: más aciertos exactos y, si empatan, menos error. Bote de 500 si juegan al menos dos
  update brocoli.bet_porra o set hits = (select count(*) from jsonb_each_text(o.guess) g where g.value::int = (cnt->>g.key)::int) where week = p_week;
  if (select count(*) from brocoli.bet_porra where week = p_week) >= 2 then
    with s as (select player, rank() over (order by hits desc,
                 (select sum(abs(g.value::int - coalesce((cnt->>g.key)::int, 0))) from jsonb_each_text(guess) g)) as r
                 from brocoli.bet_porra where week = p_week)
    update brocoli.bet_porra o set prize = 500 / (select count(*) from s where r = 1)
     where o.week = p_week and o.player in (select player from s where r = 1);
  end if;
  update brocoli.bet_weeks set settled_at = now(), counts = cnt where week = p_week;

  -- Títulos de la semana
  select max(brocoli._bet_net(name, p_week, p_week)) into v from brocoli.players;
  if v > 0 then
    select array_agg(name) into names from brocoli.players where brocoli._bet_net(name, p_week, p_week) = v;
    tit := tit || jsonb_build_object('key', 'tahur', 'names', names, 'text', '+' || v || ' brocoins');
  end if;
  select max(c) into v from (select count(*) c from brocoli.bets where week = p_week group by player) s;
  if v >= 2 then
    select array_agg(player) into names from (select player from brocoli.bets where week = p_week group by player having count(*) = v) s;
    tit := tit || jsonb_build_object('key', 'freno', 'names', names, 'text', v || ' apuestas');
  end if;
  select min(brocoli._bet_net(name, p_week, p_week)) into v from brocoli.players;
  if v < 0 then
    select array_agg(name) into names from brocoli.players where brocoli._bet_net(name, p_week, p_week) = v;
    tit := tit || jsonb_build_object('key', 'arruinado', 'names', names, 'text', v || ' brocoins');
  end if;
  select max(odds) into v from brocoli.bets where week = p_week and status = 'won';
  if v is not null then
    select array_agg(distinct player) into names from brocoli.bets where week = p_week and status = 'won' and odds = v;
    tit := tit || jsonb_build_object('key', 'vidente', 'names', names, 'text', 'cuota ' || replace(v::text, '.', ','));
  end if;
  select array_agg(name) into names from brocoli.players p
   where not exists (select 1 from brocoli.bets where week = p_week and player = p.name)
     and not exists (select 1 from brocoli.bet_porra where week = p_week and player = p.name);
  if names is not null then
    tit := tit || jsonb_build_object('key', 'gallina', 'names', names, 'text', 'no jugó: sin los 100 brocoins');
  end if;
  update brocoli.bet_weeks set titles = tit where week = p_week;

  -- Resultado en el chat, solo si alguien jugó
  if exists (select 1 from brocoli.bets where week = p_week) or exists (select 1 from brocoli.bet_porra where week = p_week) then
    msg := '🎰 Apuestas ' || to_char(p_week, case when extract(month from p_week) <> extract(month from p_week + 6) then 'FMDD/MM' else 'FMDD' end) || '–' || to_char(p_week + 6, 'FMDD/MM');
    select msg || coalesce(string_agg(E'\n' || case t->>'key' when 'tahur' then '🎰 El Tahúr' when 'freno' then '🎲 El Sin Freno'
             when 'arruinado' then '💸 El Arruinado' when 'vidente' then '🔮 El Vidente' else '🐔 El Gallina' end
             || ': ' || (select string_agg(x, ', ') from jsonb_array_elements_text(t->'names') x) || ' (' || (t->>'text') || ')', ''), '')
      into msg from jsonb_array_elements(tit) t;
    select string_agg(player, ', ') into w from brocoli.bet_porra where week = p_week and prize > 0;
    if w is not null then msg := msg || E'\n🎯 Porra: ' || w; end if;
    insert into brocoli.messages (player, body)
    select name, left(msg, 500) from brocoli.players order by created_at, name limit 1;
  end if;

  -- Poder del mes: al pagar la última semana del mes
  if exists (select 1 from brocoli.bet_weeks where to_char(week, 'YYYY-MM') = ym and to_char(week + 7, 'YYYY-MM') <> ym) and not exists (
       select 1 from brocoli.bet_weeks where to_char(week, 'YYYY-MM') = ym and settled_at is null) then
    select name, brocoli._bet_net(name, (ym || '-01')::date, ((ym || '-01')::date + interval '1 month - 1 day')::date) into w, n from brocoli.players
     order by 2 desc, brocoli._bet_balance(name) desc, name limit 1;
    select name into l from brocoli.players where name <> w
     order by brocoli._bet_net(name, (ym || '-01')::date, ((ym || '-01')::date + interval '1 month - 1 day')::date), brocoli._bet_balance(name), name limit 1;
    if n > 0 and l is not null then
      insert into brocoli.bet_powers (month, winner, loser, net) values (ym, w, l, n) on conflict do nothing;
      if found then
        perform brocoli._push('chat', array[w], '👑 Tienes el poder del mes', 'Has ganado las apuestas del mes. Entra y elige qué le toca a ' || l || '.', './?go=bets');
      end if;
    end if;
  end if;
end;
$function$;

notify pgrst, 'reload schema';

-- Comprobación: tienen que salir dos "true"
select to_regprocedure('brocoli.reset_pin(text,text,text)') is not null as pin_olvidado,
       pg_get_functiondef('brocoli._futures_odds(text)'::regprocedure) like '%odds_week = today%' as cuotas_cada_noche;
