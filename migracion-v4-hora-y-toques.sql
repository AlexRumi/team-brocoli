-- =================================================================
--  TEAM BRÓCOLI · migración v4: hora en "¿Quién va?" y toques 🛋️
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir sin
--  problema). No borra ni cambia fichajes, faltas ni votaciones.
-- =================================================================

-- -----------------------------------------------------------------
-- 1. HORA EN LOS PLANES: "voy a las 19:00"
-- -----------------------------------------------------------------
alter table brocoli.plans add column if not exists at_time text;
alter table brocoli.plans drop constraint if exists plans_at_time_check;
alter table brocoli.plans add constraint plans_at_time_check
  check (at_time is null or at_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- Igual que antes, más p_time (opcional). Si ya estabas apuntado y
-- mandas otra hora, solo cambia la hora.
drop function if exists brocoli.set_plan(text, text, date, boolean);
drop function if exists brocoli.set_plan(text, text, date, boolean, text);
create function brocoli.set_plan(p_name text, p_pin text, p_day date, p_going boolean, p_time text default null)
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
  select * into pl from brocoli.plans where player = p_name and day = p_day;
  if p_going then
    if not found then
      insert into brocoli.plans (player, day, at_time) values (p_name, p_day, p_time);
    else
      update brocoli.plans set cancelled_at = null, at_time = p_time where player = p_name and day = p_day;
    end if;
  else
    if not found or pl.cancelled_at is not null then return; end if;
    if p_day > today or now() - pl.created_at < interval '10 minutes' then
      delete from brocoli.plans where player = p_name and day = p_day;
    else
      update brocoli.plans set cancelled_at = now() where player = p_name and day = p_day;
    end if;
  end if;
end;
$$;
grant execute on function brocoli.set_plan(text, text, date, boolean, text) to anon, authenticated;

-- -----------------------------------------------------------------
-- 2. TOQUES 🛋️: a quien lleva 3 días o más sin fichar
--    Uno al día por persona y destinatario. Sale en el chat.
-- -----------------------------------------------------------------
create table if not exists brocoli.nudges (
  id         bigint generated always as identity primary key,
  from_player text not null references brocoli.players(name) on delete cascade,
  to_player   text not null references brocoli.players(name) on delete cascade,
  day         date not null,
  created_at  timestamptz not null default now(),
  unique (from_player, to_player, day)
);
alter table brocoli.nudges enable row level security;
revoke all on brocoli.nudges from anon, authenticated;
grant select on brocoli.nudges to anon, authenticated;
drop policy if exists "todos ven los toques" on brocoli.nudges;
create policy "todos ven los toques" on brocoli.nudges for select to anon, authenticated using (true);

create or replace function brocoli.send_nudge(p_name text, p_pin text, p_to text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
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
    raise exception '% fichó hace poco: solo se puede dar un toque a quien lleva 3 días sin ir', p_to;
  end if;
  begin
    insert into brocoli.nudges (from_player, to_player, day) values (p_name, p_to, today);
  exception when unique_violation then
    raise exception 'Ya le has dado un toque hoy a %', p_to;
  end;
  msg := '🛋️ Toque para ' || p_to || ': ' ||
         case when idle is null then 'todavía no ha fichado nunca. ¡Arriba!'
              else 'lleva ' || idle || ' días sin pisar el gym. ¡Arriba!' end;
  insert into brocoli.messages (player, body) values (p_name, msg);
end;
$$;
grant execute on function brocoli.send_nudge(text, text, text) to anon, authenticated;

-- Para que la API vea los cambios al momento
notify pgrst, 'reload schema';
