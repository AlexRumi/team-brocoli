-- =================================================================
--  v28 · Un solo MVP de la semana en el resumen de los lunes
--  Ejecutar una vez en Supabase > SQL Editor. Se puede repetir sin problema.
--  Solo cambia funciones: no crea tablas ni toca ningún dato.
-- =================================================================
-- Quién es el Brócoli de la semana p_week (un lunes). Es la misma cuenta que weekWinner en js/stats.js.
-- Si empatan a entrenos deciden, en orden: ánimos recibidos antes de cerrar la semana (lunes a las 2:00),
-- racha de semanas cumpliendo, más tiempo sin ganarlo y quien llegó antes a ese número de entrenos.
create or replace function brocoli._week_winner(p_week date)
returns table (name text, n int)
language plpgsql stable security definer set search_path = brocoli
as $$
declare
  first date := date_trunc('week', brocoli._season_start())::date;
  w     date := least(p_week, date_trunc('week', brocoli._season_start())::date); -- en pretemporada, solo esa semana
  won   jsonb := '{}';   -- última semana que ganó cada uno
  cand  text[]; best int; win text;
begin
  if p_week >= first then w := first; end if;
  while w <= p_week loop
    cand := null; best := null; win := null;
    select max(t.c) into best from (select count(distinct v.day)::int as c from brocoli.valid_checkins v where v.day between w and w + 6 group by v.player) t;
    if best > 0 then
      select array_agg(t.p) into cand from (select v.player as p from brocoli.valid_checkins v where v.day between w and w + 6 group by v.player having count(distinct v.day) = best) t;
      if cardinality(cand) > 1 then
        with k as (select x.p, (select count(*) from brocoli.kudos kd join brocoli.valid_checkins v on v.id = kd.checkin_id
                     where v.player = x.p and kd.player <> x.p and v.day between w and w + 6
                       and ((kd.created_at - interval '2 hours') at time zone 'Europe/Madrid')::date <= w + 6) as c from unnest(cand) x(p))
        select array_agg(k.p) into cand from k where k.c = (select max(c) from k);
      end if;
      if cardinality(cand) > 1 then
        with r as (select f.name as p, f.run as c from brocoli._future_stats(brocoli._season_start(), w + 6) f where f.name = any(cand))
        select array_agg(r.p) into cand from r where r.c = (select max(c) from r);
      end if;
      select x.p into win from unnest(cand) x(p) join brocoli.players pl on pl.name = x.p
       order by coalesce(won->>x.p, ''), (select max(v.created_at) from brocoli.valid_checkins v where v.player = x.p and v.day between w and w + 6), pl.pos nulls last limit 1;
      if p_week >= first then won := won || jsonb_build_object(win, w); end if;
    end if;
    w := w + 7;
  end loop;
  if win is null then return; end if;
  name := win; n := best; return next;
end;
$$;
revoke all on function brocoli._week_winner(date) from public, anon, authenticated;

-- El resumen de los lunes, igual que antes salvo la línea del MVP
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
    -- Un solo MVP: el mismo que sale en la portada y en el cromo de la semana
    select w.name into x from brocoli._week_winner(mon) w;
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
revoke all on function brocoli._weekly_summary() from public, anon, authenticated;

-- Comprobación: tiene que salir "true"
select pg_get_functiondef('brocoli._weekly_summary()'::regprocedure) like '%_week_winner%' as listo;
