-- =================================================================
--  TEAM BRÓCOLI · migración v18: reportar un fallo
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v17
--  (se puede repetir).
--   · Cualquiera cuenta un fallo desde Configuración, con captura si quiere.
--   · Solo el administrador ve los de todos; cada uno ve los suyos.
--   · Al administrador le llega un aviso al móvil.
--   · Al marcarlo como arreglado se borra la captura, para no ocupar sitio.
-- =================================================================
create table if not exists brocoli.bug_reports (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on update cascade on delete cascade,
  place      text not null default '',
  body       text not null check (length(body) between 1 and 1000),
  info       text not null default '',
  photo_path text,
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists bug_reports_player on brocoli.bug_reports (player);
alter table brocoli.bug_reports enable row level security;
-- Nadie la lee directamente: solo a través de las funciones de abajo
revoke all on brocoli.bug_reports from public, anon, authenticated;

-- La captura de un reporte también cuenta como foto en uso
create or replace function brocoli._photo_in_use(p_path text)
returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select exists (select 1 from brocoli.checkins where photo_path = p_path)
      or exists (select 1 from brocoli.stories  where photo_path = p_path)
      or exists (select 1 from brocoli.messages where photo_path = p_path)
      or exists (select 1 from brocoli.players  where avatar_path = p_path)
      or exists (select 1 from brocoli.bug_reports where photo_path = p_path);
$$;
grant execute on function brocoli._photo_in_use(text) to anon, authenticated;

create or replace function brocoli.report_bug(p_name text, p_pin text, p_place text, p_body text, p_info text, p_photo_path text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := left(btrim(coalesce(p_body, '')), 1000);
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if length(txt) < 5 then raise exception 'Cuenta un poco más qué ha pasado'; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- dos envíos a la vez no se saltan el tope
  if (select count(*) from brocoli.bug_reports where player = p_name and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Ya has mandado 10 en un día. Dale un respiro al informático 😅';
  end if;
  if p_photo_path is not null then
    if p_photo_path !~ '^[a-z0-9-]+/bug-[a-z0-9-]+\.jpg$' or not brocoli._photo_exists(p_photo_path) then raise exception 'La captura no se ha subido bien. Prueba otra vez'; end if;
    if brocoli._photo_in_use(p_photo_path) then raise exception 'Esa foto ya está usada'; end if;
  end if;
  insert into brocoli.bug_reports (player, place, body, info, photo_path)
  values (p_name, left(btrim(coalesce(p_place, '')), 30), txt, left(coalesce(p_info, ''), 1500), p_photo_path);
  -- Va como 'reminder' porque la función de avisos ya conoce ese tipo
  perform brocoli._push('reminder', array(select name from brocoli.players where is_admin and name <> p_name),
    '🐞 ' || p_name || ' ha encontrado un fallo', left(txt, 140), './?go=settings');
end;
$$;

-- El administrador recibe los de todos, con los datos técnicos; el resto, solo los suyos
create or replace function brocoli.bug_list(p_name text, p_pin text)
returns table (id uuid, player text, place text, body text, info text, photo_path text, created_at timestamptz, done_at timestamptz)
language plpgsql security definer set search_path = brocoli
as $$
declare adm boolean;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select p.is_admin into adm from brocoli.players p where p.name = p_name;
  return query
    select b.id, b.player, b.place, b.body, case when adm then b.info else '' end, b.photo_path, b.created_at, b.done_at
      from brocoli.bug_reports b
     where adm or b.player = p_name
     order by b.done_at is not null, b.created_at desc limit 50;
end;
$$;

-- Marcar como arreglado (o volver a abrir). Devuelve la captura que hay que borrar.
create or replace function brocoli.set_bug_done(p_name text, p_pin text, p_id uuid, p_done boolean)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare path text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede hacer esto'; end if;
  select photo_path into path from brocoli.bug_reports where id = p_id for update;
  if not found then raise exception 'Ese reporte ya no existe'; end if;
  if p_done then update brocoli.bug_reports set done_at = now(), photo_path = null where id = p_id; return path; end if;
  update brocoli.bug_reports set done_at = null where id = p_id;
  return null;
end;
$$;

create or replace function brocoli.delete_bug(p_name text, p_pin text, p_id uuid)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare path text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede hacer esto'; end if;
  delete from brocoli.bug_reports where id = p_id returning photo_path into path;
  return path;
end;
$$;

grant execute on function brocoli.report_bug(text, text, text, text, text, text) to anon, authenticated;
grant execute on function brocoli.bug_list(text, text)                          to anon, authenticated;
grant execute on function brocoli.set_bug_done(text, text, uuid, boolean)       to anon, authenticated;
grant execute on function brocoli.delete_bug(text, text, uuid)                  to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.bug_reports') is not null as fallos;
