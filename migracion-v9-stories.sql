-- =================================================================
--  TEAM BRÓCOLI · migración v9: stories de 24 horas 📸
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  OJO: las fotos de fichar con más de 24 h desaparecen. Los fichajes,
--  las faltas y las estadísticas no cambian. Las fotos del chat y los
--  avatares tampoco.
-- =================================================================

-- Un fichaje se queda sin foto cuando esta caduca
alter table brocoli.checkins alter column photo_path drop not null;

-- Stories sueltas (las fotos de fichar salen solas, sin guardarse aquí)
create table if not exists brocoli.stories (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on delete cascade,
  photo_path text not null unique,
  created_at timestamptz not null default now()
);
alter table brocoli.stories enable row level security;
revoke all on brocoli.stories from anon, authenticated;
grant select on brocoli.stories to anon, authenticated;
drop policy if exists "todos ven stories" on brocoli.stories;
create policy "todos ven stories" on brocoli.stories for select to anon, authenticated using (true);

create or replace function brocoli._photo_in_use(p_path text)
returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select exists (select 1 from brocoli.checkins where photo_path = p_path)
      or exists (select 1 from brocoli.stories  where photo_path = p_path)
      or exists (select 1 from brocoli.messages where photo_path = p_path)
      or exists (select 1 from brocoli.players  where avatar_path = p_path);
$$;

create or replace function brocoli.add_story(p_name text, p_pin text, p_photo_path text)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_photo_path is null or p_photo_path !~ '^[a-z0-9-]+/story-[a-z0-9]+\.jpg$' then raise exception 'Falta la foto'; end if;
  if not brocoli._photo_exists(p_photo_path) then raise exception 'La foto no se ha subido bien. Prueba otra vez'; end if;
  if brocoli._photo_in_use(p_photo_path) then raise exception 'Esa foto ya está usada'; end if;
  insert into brocoli.stories (player, photo_path) values (p_name, p_photo_path) returning id into new_id;
  return new_id;
end;
$$;

-- Devuelve la ruta de la foto para que la app la elimine
create or replace function brocoli.delete_story(p_name text, p_pin text, p_id uuid)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare path text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.stories where id = p_id and player = p_name returning photo_path into path;
  return path;
end;
$$;
grant execute on function brocoli.add_story(text, text, text)    to anon, authenticated;
grant execute on function brocoli.delete_story(text, text, uuid) to anon, authenticated;

-- -----------------------------------------------------------------
-- CADUCIDAD: cada 15 minutos se sueltan las fotos de más de 24 h.
-- El archivo ya no lo usa nadie y la app lo borra de Storage al abrirse.
-- -----------------------------------------------------------------

-- ¿Hay que conservar la foto de este fichaje? Lo usarán los juicios a fichajes
do $$
begin
  if to_regprocedure('brocoli._photo_hold(uuid)') is null then
    create function brocoli._photo_hold(p_checkin uuid) returns boolean
    language sql stable security definer set search_path = brocoli as 'select false';
  end if;
end $$;
revoke all on function brocoli._photo_hold(uuid) from public, anon, authenticated;

create or replace function brocoli._expire_photos()
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  delete from brocoli.stories where created_at < now() - interval '24 hours';
  update brocoli.checkins set photo_path = null
   where photo_path is not null and created_at < now() - interval '24 hours' and not brocoli._photo_hold(id);
end;
$$;
revoke all on function brocoli._expire_photos() from public, anon, authenticated;

select cron.unschedule('brocoli-stories') where exists (select 1 from cron.job where jobname = 'brocoli-stories');
select cron.schedule('brocoli-stories', '*/15 * * * *', 'select brocoli._expire_photos()');

-- Las stories nuevas también llegan en directo
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename = 'stories') then
    alter publication supabase_realtime add table brocoli.stories;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Comprobación: debe salir una fila con "brocoli-stories"
select jobname, schedule from cron.job where jobname = 'brocoli-stories';
