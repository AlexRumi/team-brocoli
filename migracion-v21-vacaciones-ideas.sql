-- =================================================================
--  TEAM BRÓCOLI · migración v21: vacaciones, lesiones e ideas
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v20
--  (se puede repetir).
--   · Justificar varios días seguidos con una sola votación:
--     vacaciones (14 días como mucho) o lesión (sin máximo).
--   · Quien pase fuera 3 días o más de una semana sale de las apuestas
--     de esa semana: se devuelven los puntos.
--   · «Proponer una novedad»: igual que los fallos, en la misma tabla.
-- =================================================================

-- ---------- 1. Justificaciones de varios días ----------
alter table brocoli.excuses add column if not exists day_end date;
alter table brocoli.excuses add column if not exists kind text not null default 'dia';
alter table brocoli.excuses drop constraint if exists excuses_kind_ok;
alter table brocoli.excuses add  constraint excuses_kind_ok check (kind in ('dia', 'vacaciones', 'lesion'));
alter table brocoli.excuses drop constraint if exists excuses_end_ok;
alter table brocoli.excuses add  constraint excuses_end_ok check (day_end is null or day_end > day);

-- Una fila por cada día justificado: así las cuentas de siempre valen igual
create or replace view brocoli.excuse_days as
  select e.id, e.player, d::date as day
    from brocoli.excuses e
   cross join lateral generate_series(e.day::timestamp, coalesce(e.day_end, e.day)::timestamp, interval '1 day') d;
revoke all on brocoli.excuse_days from public, anon, authenticated;

drop function if exists brocoli.add_excuse(text, text, date, text);
create or replace function brocoli.add_excuse(p_name text, p_pin text, p_day date, p_reason text, p_day_end date default null, p_kind text default 'dia')
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
  fin   date := case when p_kind = 'dia' then p_day else coalesce(p_day_end, p_day) end;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_kind is null or p_kind not in ('dia', 'vacaciones', 'lesion') then raise exception 'Tipo de justificación no válido'; end if;
  if p_day is null or p_day < brocoli._first_open_day() or p_day > today + (case when p_kind = 'vacaciones' then 60 else 14 end) then
    raise exception '%', case when p_kind = 'vacaciones' then 'Las vacaciones se piden como tarde el primer día y hasta 60 días antes'
                         else 'Solo se puede justificar el mismo día (hasta las 2:00) o hasta 14 días antes' end;
  end if;
  if fin < p_day then raise exception 'El último día no puede ser anterior al primero'; end if;
  if p_kind = 'vacaciones' and fin - p_day > 13 then raise exception 'Las vacaciones son de 14 días como mucho'; end if;
  if fin - p_day > 365 then raise exception 'Revisa las fechas: es más de un año'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Explica el motivo'; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- dos envíos a la vez no se pisan
  -- Dentro de unas vacaciones rechazadas sí se puede justificar un día suelto (p. ej., enfermo)
  if exists (select 1 from brocoli.excuses e
              where e.player = p_name and e.day <= fin and coalesce(e.day_end, e.day) >= p_day
                and not (e.day_end is not null and p_kind = 'dia' and e.day <> p_day and brocoli._excuse_status(e.id) = 'rejected')) then
    raise exception '%', case when fin = p_day then 'Ya hay una justificación para ese día' else 'Ya tienes una justificación que coincide con esos días' end;
  end if;
  insert into brocoli.excuses (player, day, day_end, kind, reason)
  values (p_name, p_day, nullif(fin, p_day), p_kind, left(trim(p_reason), 200));
exception when unique_violation then
  raise exception 'Ya hay una justificación para ese día';
end;
$$;
grant execute on function brocoli.add_excuse(text, text, date, text, date, text) to anon, authenticated;

create or replace function brocoli._push_on_excuse()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
begin
  if tg_op = 'INSERT' then
    perform brocoli._push('juicio',
      array(select name from brocoli.players where name <> new.player),
      '⚖️ Juicio pendiente: ' || new.player,
      case new.kind when 'vacaciones' then 'Vacaciones' when 'lesion' then 'Lesión' else 'Justifica el' end
        || case when new.day_end is not null then ' del ' || to_char(new.day, 'DD/MM') || ' al ' || to_char(new.day_end, 'DD/MM')
                when new.kind <> 'dia' then ' el ' || to_char(new.day, 'DD/MM') else ' ' || to_char(new.day, 'DD/MM') end
        || ': "' || left(new.reason, 80) || '". Te toca votar.',
      './?go=chat&juicio=' || new.id);
  elsif new.appeal_at is not null and old.appeal_at is null then
    perform brocoli._push('juicio',
      array(select name from brocoli.players where name <> new.player),
      '⚖️ ' || new.player || ' recurre',
      'Ha presentado su alegato. Vuelve a votar.',
      './?go=chat&juicio=' || new.id);
  end if;
  return new;
end;
$$;

-- Faltas, resumen del lunes, aviso de las 21:00 y apuestas: cuentan cada día del periodo
do $$
declare g text; f text;
begin
  foreach g in array array['_bets_settle(date)', '_bets_tick()', '_weekly_summary()', '_push_reminder()'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    if f like '%excuse_days%' then continue; end if;      -- ya estaba cambiada
    if f not like '%brocoli.excuses e%' then raise exception 'No encuentro las justificaciones en %', g; end if;
    f := replace(f, '(select count(*) from brocoli.excuses e', '(select count(distinct e.day) from brocoli.excuse_days e');
    f := replace(f, 'from brocoli.excuses e', 'from brocoli.excuse_days e');
    if g = '_bets_settle(date)' then
      if f not like '%   where m.week = p_week;%' then raise exception 'No encuentro el reparto en %', g; end if;
      f := replace(f, '   where m.week = p_week;', $x$   where m.week = p_week;

  -- De vacaciones o lesionado 3 días o más (ya no tenía que ir): sus apuestas se devuelven
  update brocoli.bet_markets m set result = 'void'
   where m.week = p_week and exists (
     select 1 from brocoli.excuses x
      where x.player in (m.a, m.b) and x.day_end is not null and brocoli._excuse_status(x.id) <> 'rejected'
        and least(x.day_end, p_week + 6) - greatest(x.day, p_week) >= 2);$x$);
    end if;
    execute f;
  end loop;
end $$;

-- ---------- 2. Proponer una novedad ----------
alter table brocoli.bug_reports add column if not exists kind text not null default 'fallo';
alter table brocoli.bug_reports drop constraint if exists bug_reports_kind_ok;
alter table brocoli.bug_reports add  constraint bug_reports_kind_ok check (kind in ('fallo', 'idea'));

drop function if exists brocoli.report_bug(text, text, text, text, text, text);
create or replace function brocoli.report_bug(p_name text, p_pin text, p_place text, p_body text, p_info text, p_photo_path text default null, p_kind text default 'fallo')
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := left(btrim(coalesce(p_body, '')), 1000); idea boolean := coalesce(p_kind, '') = 'idea';
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if length(txt) < 5 then raise exception '%', case when idea then 'Cuenta un poco más tu idea' else 'Cuenta un poco más qué ha pasado' end; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- dos envíos a la vez no se saltan el tope
  if (select count(*) from brocoli.bug_reports where player = p_name and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Ya has mandado 10 en un día. Dale un respiro al informático 😅';
  end if;
  if p_photo_path is not null then
    if p_photo_path !~ '^[a-z0-9-]+/bug-[a-z0-9-]+\.jpg$' or not brocoli._photo_exists(p_photo_path) then raise exception 'La captura no se ha subido bien. Prueba otra vez'; end if;
    if brocoli._photo_in_use(p_photo_path) then raise exception 'Esa foto ya está usada'; end if;
  end if;
  insert into brocoli.bug_reports (player, place, body, info, photo_path, kind)
  values (p_name, left(btrim(coalesce(p_place, '')), 30), txt, left(coalesce(p_info, ''), 1500), p_photo_path, case when idea then 'idea' else 'fallo' end);
  perform brocoli._push('bug', array(select name from brocoli.players where is_admin and name <> p_name),
    case when idea then '💡 ' || p_name || ' propone una novedad' else '🐞 ' || p_name || ' ha encontrado un fallo' end, left(txt, 140), './?go=settings');
end;
$$;
grant execute on function brocoli.report_bug(text, text, text, text, text, text, text) to anon, authenticated;

drop function if exists brocoli.bug_list(text, text);
create or replace function brocoli.bug_list(p_name text, p_pin text)
returns table (id uuid, player text, place text, body text, info text, photo_path text, created_at timestamptz, done_at timestamptz, kind text)
language plpgsql security definer set search_path = brocoli
as $$
declare adm boolean;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select p.is_admin into adm from brocoli.players p where p.name = p_name;
  return query
    select b.id, b.player, b.place, b.body, case when adm then b.info else '' end, b.photo_path, b.created_at, b.done_at, b.kind
      from brocoli.bug_reports b
     where adm or b.player = p_name
     order by b.done_at is not null, b.created_at desc limit 100;
end;
$$;
grant execute on function brocoli.bug_list(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tienen que salir dos "true"
select to_regclass('brocoli.excuse_days') is not null as vacaciones,
       exists (select 1 from information_schema.columns where table_schema = 'brocoli' and table_name = 'bug_reports' and column_name = 'kind') as ideas;
