-- =================================================================
--  TEAM BRÓCOLI · migración v31: la fecha de la cena de Navidad
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v30 (se puede repetir).
--  Añade una tabla con la fecha. No cambia ni borra ningún dato.
--   · La pone y la cambia el administrador, en Más → La cena.
--   · Del 1 de diciembre al 31 de enero. Cada cambio sale en el chat.
-- =================================================================
create table if not exists brocoli.dinners (
  year       int primary key,                   -- año de la competición que se paga
  day        date not null,
  updated_at timestamptz not null default now()
);
alter table brocoli.dinners enable row level security;
revoke all on brocoli.dinners from public, anon, authenticated;
grant select on brocoli.dinners to anon, authenticated;
drop policy if exists "todos ven la fecha de la cena" on brocoli.dinners;
create policy "todos ven la fecha de la cena" on brocoli.dinners for select to anon, authenticated using (true);

-- p_day vacío: se quita la fecha
create or replace function brocoli.set_dinner(p_name text, p_pin text, p_day date default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  y   int := extract(year from brocoli._season_end());
  old date;
  wd  text[] := array['lunes','martes','miércoles','jueves','viernes','sábado','domingo'];
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede cambiar la fecha'; end if;
  if p_day is not null and p_day not between make_date(y, 12, 1) and make_date(y + 1, 1, 31) then
    raise exception 'La cena tiene que ser entre el 1 de diciembre y el 31 de enero';
  end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-dinner'));
  select day into old from brocoli.dinners where year = y;
  if old is not distinct from p_day then return; end if;
  if p_day is null then delete from brocoli.dinners where year = y;
  else insert into brocoli.dinners (year, day) values (y, p_day) on conflict (year) do update set day = excluded.day, updated_at = now();
  end if;
  insert into brocoli.messages (player, body) values (p_name, '🍽️ Cena de Navidad: ' || case when p_day is null then 'fecha por decidir'
    else 'el ' || wd[extract(isodow from p_day)::int] || ' ' || extract(day from p_day) || case when extract(month from p_day) = 12 then ' de diciembre de ' else ' de enero de ' end || extract(year from p_day) end);
end;
$$;
revoke all on function brocoli.set_dinner(text, text, date) from public;
grant execute on function brocoli.set_dinner(text, text, date) to anon, authenticated;

-- Nadie puede escribir un mensaje que parezca un cambio de fecha
do $$
declare f text; g text;
begin
  foreach g in array array['shop_buy(text,text,text,text,text)', 'send_message(text,text,text,text,bigint)'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    if f like '%🍽️ Cena de Navidad%' then continue; end if;
    if position('|🎲 Semana loca)' in f) = 0 then raise exception 'No encuentro los encabezados en %. ¿Está ejecutada la v30?', g; end if;
    execute replace(f, '|🎲 Semana loca)', '|🎲 Semana loca|🍽️ Cena de Navidad)');
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.dinners') is not null and to_regprocedure('brocoli.set_dinner(text,text,date)') is not null
   and pg_get_functiondef('brocoli.send_message(text,text,text,text,bigint)'::regprocedure) like '%🍽️ Cena de Navidad%' as cena;
