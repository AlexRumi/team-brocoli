-- =================================================================
--  TEAM BRÓCOLI · BASE DE DATOS (dentro del proyecto de Hall of Bets)
--  Todo va en su propia sección ("schema") llamada brocoli y las fotos
--  en el almacén brocoli-fotos. No toca nada de Hall of Bets.
--  Pega TODO esto en Supabase > SQL Editor > New query y pulsa Run.
--  Se puede ejecutar más de una vez sin romper nada.
--  Después: Project Settings > Data API > Exposed schemas > añade "brocoli".
-- =================================================================

create schema if not exists brocoli;
grant usage on schema brocoli to anon, authenticated;

create extension if not exists pgcrypto with schema extensions;

-- Jugadores (el PIN se guarda cifrado y nadie puede leerlo)
create table if not exists brocoli.players (
  name       text primary key,
  pin_hash   text,
  created_at timestamptz not null default now()
);

-- Fichajes: uno por persona y día, siempre con foto
create table if not exists brocoli.checkins (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on delete cascade,
  day        date not null,
  photo_path text not null,
  created_at timestamptz not null default now(),
  unique (player, day)
);

alter table brocoli.players  enable row level security;
alter table brocoli.checkins enable row level security;

-- Nadie toca las tablas directamente: solo se lee checkins y el resto va por funciones
revoke all on brocoli.players  from anon, authenticated;
revoke all on brocoli.checkins from anon, authenticated;
grant select on brocoli.checkins to anon, authenticated;

-- Todo el mundo puede VER los fichajes; solo se crean/borran con PIN
drop policy if exists "todos ven fichajes" on brocoli.checkins;
create policy "todos ven fichajes" on brocoli.checkins
  for select to anon, authenticated using (true);

-- Los brócolis (cambia los nombres aquí si hace falta)
insert into brocoli.players (name) values
  ('Alex'), ('Fran'), ('Rúben'), ('John'), ('Greg')
on conflict (name) do nothing;

-- ---------- Funciones ----------

drop function if exists brocoli.player_status();
create function brocoli.player_status()
returns table (name text, has_pin boolean)
language sql security definer set search_path = brocoli
as $$
  select p.name, p.pin_hash is not null from brocoli.players p order by p.created_at, p.name;
$$;

create or replace function brocoli._pin_ok(p_name text, p_pin text)
returns boolean
language sql security definer set search_path = brocoli, extensions
as $$
  select exists (
    select 1 from brocoli.players
    where name = p_name and pin_hash is not null
      and pin_hash = extensions.crypt(p_pin, pin_hash)
  );
$$;

-- La primera vez que alguien entra, el PIN que escriba queda como suyo
create or replace function brocoli.login_player(p_name text, p_pin text)
returns text
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare h text;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then return 'bad_pin'; end if;
  select pin_hash into h from brocoli.players where name = p_name;
  if not found then return 'unknown'; end if;
  if h is null then
    update brocoli.players set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf'))
     where name = p_name;
    return 'created';
  end if;
  if h = extensions.crypt(p_pin, h) then return 'ok'; end if;
  return 'wrong';
end;
$$;

create or replace function brocoli.add_checkin(p_name text, p_pin text, p_day date, p_photo_path text)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  today  date := (now() at time zone 'Europe/Madrid')::date;
  new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  if p_day is null or p_day not in (today, today - 1) then
    raise exception 'Solo se puede fichar hoy o ayer';
  end if;
  if p_photo_path is null or length(p_photo_path) < 5 then
    raise exception 'Falta la foto';
  end if;
  insert into brocoli.checkins (player, day, photo_path)
  values (p_name, p_day, p_photo_path)
  returning id into new_id;
  return new_id;
exception when unique_violation then
  raise exception 'Ya fichaste ese día';
end;
$$;

drop function if exists brocoli.delete_checkin(text, text, uuid);
create function brocoli.delete_checkin(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  delete from brocoli.checkins where id = p_id and player = p_name;
end;
$$;

revoke all on function brocoli._pin_ok(text, text) from public, anon, authenticated;
grant execute on function brocoli.player_status()                        to anon, authenticated;
grant execute on function brocoli.login_player(text, text)               to anon, authenticated;
grant execute on function brocoli.add_checkin(text, text, date, text)    to anon, authenticated;
grant execute on function brocoli.delete_checkin(text, text, uuid)       to anon, authenticated;

-- ---------- Chat ----------
create table if not exists brocoli.messages (
  id         bigint generated always as identity primary key,
  player     text not null references brocoli.players(name) on delete cascade,
  body       text not null default '',
  created_at timestamptz not null default now()
);
alter table brocoli.messages add column if not exists photo_path text;
alter table brocoli.messages drop constraint if exists messages_body_check;
alter table brocoli.messages add constraint messages_body_check
  check (length(body) <= 500 and (length(body) >= 1 or photo_path is not null));
alter table brocoli.messages enable row level security;
revoke all on brocoli.messages from anon, authenticated;
grant select on brocoli.messages to anon, authenticated;
drop policy if exists "todos leen el chat" on brocoli.messages;
create policy "todos leen el chat" on brocoli.messages for select to anon, authenticated using (true);

drop function if exists brocoli.send_message(text, text, text);
drop function if exists brocoli.send_message(text, text, text, text, bigint);
create or replace function brocoli.send_message(p_name text, p_pin text, p_body text, p_photo_path text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and p_photo_path is null then raise exception 'Mensaje vacío'; end if;
  insert into brocoli.messages (player, body, photo_path)
  values (p_name, left(trim(coalesce(p_body, '')), 500), p_photo_path);
end;
$$;

-- Reacciones a mensajes
create table if not exists brocoli.message_reactions (
  message_id bigint not null references brocoli.messages(id) on delete cascade,
  player     text not null references brocoli.players(name) on delete cascade,
  emoji      text not null check (emoji in ('👍','😂','💪','🔥','😮','👎','🥦')),
  created_at timestamptz not null default now(),
  primary key (message_id, player, emoji)
);
alter table brocoli.message_reactions enable row level security;
revoke all on brocoli.message_reactions from anon, authenticated;
grant select on brocoli.message_reactions to anon, authenticated;
drop policy if exists "todos ven reacciones" on brocoli.message_reactions;
create policy "todos ven reacciones" on brocoli.message_reactions for select to anon, authenticated using (true);

create or replace function brocoli.react_message(p_name text, p_pin text, p_id bigint, p_emoji text, p_on boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  if p_on then
    insert into brocoli.message_reactions (message_id, player, emoji) values (p_id, p_name, p_emoji) on conflict do nothing;
  else
    delete from brocoli.message_reactions where message_id = p_id and player = p_name and emoji = p_emoji;
  end if;
end;
$$;

-- ---------- "Hoy voy": planes y cancelaciones ----------
create table if not exists brocoli.plans (
  player       text not null references brocoli.players(name) on delete cascade,
  day          date not null,
  created_at   timestamptz not null default now(),
  cancelled_at timestamptz,
  primary key (player, day)
);
alter table brocoli.plans enable row level security;
revoke all on brocoli.plans from anon, authenticated;
grant select on brocoli.plans to anon, authenticated;
drop policy if exists "todos ven los planes" on brocoli.plans;
create policy "todos ven los planes" on brocoli.plans for select to anon, authenticated using (true);

-- p_going = true: me apunto. false: me desapunto.
-- Desapuntarse cuenta como cancelación si es el mismo día y han pasado
-- más de 10 minutos desde que te apuntaste (los 10 min son para errores).
create or replace function brocoli.set_plan(p_name text, p_pin text, p_day date, p_going boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
  pl    brocoli.plans;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  if p_day is null or p_day not in (today, today + 1) then
    raise exception 'Solo puedes apuntarte para hoy o mañana';
  end if;
  select * into pl from brocoli.plans where player = p_name and day = p_day;
  if p_going then
    if not found then
      insert into brocoli.plans (player, day) values (p_name, p_day);
    elsif pl.cancelled_at is not null then
      update brocoli.plans set cancelled_at = null where player = p_name and day = p_day;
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

grant execute on function brocoli.send_message(text, text, text, text)   to anon, authenticated;
grant execute on function brocoli.react_message(text, text, bigint, text, boolean) to anon, authenticated;
grant execute on function brocoli.set_plan(text, text, date, boolean)     to anon, authenticated;

-- ---------- Faltas justificadas: juicio en el chat ----------
-- Cada justificación se vota (aceptar / rechazar) durante 48 h. Si sale
-- rechazada, el acusado tiene UN recurso: escribe su alegato y se vota otra vez.
create table if not exists brocoli.excuses (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on delete cascade,
  day        date not null,
  reason     text not null check (length(reason) between 3 and 200),
  created_at timestamptz not null default now(),
  unique (player, day)
);
alter table brocoli.excuses add column if not exists appeal    text;
alter table brocoli.excuses add column if not exists appeal_at timestamptz;
drop function if exists brocoli.reject_excuse(text, text, uuid, boolean);
drop table if exists brocoli.excuse_rejections;
create table if not exists brocoli.excuse_votes (
  excuse_id  uuid not null references brocoli.excuses(id) on delete cascade,
  voter      text not null references brocoli.players(name) on delete cascade,
  round      smallint not null check (round in (1, 2)),
  accept     boolean not null,
  created_at timestamptz not null default now(),
  primary key (excuse_id, voter, round)
);
-- "Ánimos" 💪 en las fotos de los demás
create table if not exists brocoli.kudos (
  checkin_id uuid not null references brocoli.checkins(id) on delete cascade,
  player     text not null references brocoli.players(name) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (checkin_id, player)
);

alter table brocoli.excuses           enable row level security;
alter table brocoli.excuse_votes      enable row level security;
alter table brocoli.kudos             enable row level security;
revoke all on brocoli.excuses, brocoli.excuse_votes, brocoli.kudos from anon, authenticated;
grant select on brocoli.excuses, brocoli.excuse_votes, brocoli.kudos to anon, authenticated;
drop policy if exists "todos ven justificaciones" on brocoli.excuses;
create policy "todos ven justificaciones" on brocoli.excuses for select to anon, authenticated using (true);
drop policy if exists "todos ven votos" on brocoli.excuse_votes;
create policy "todos ven votos" on brocoli.excuse_votes for select to anon, authenticated using (true);
drop policy if exists "todos ven animos" on brocoli.kudos;
create policy "todos ven animos" on brocoli.kudos for select to anon, authenticated using (true);

create or replace view brocoli.message_counts with (security_invoker = true) as
  select player, count(*)::int as n from brocoli.messages group by player;
grant select on brocoli.message_counts to anon, authenticated;

create or replace function brocoli.add_excuse(p_name text, p_pin text, p_day date, p_reason text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare today date := (now() at time zone 'Europe/Madrid')::date;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  if p_day is null or p_day < today - 1 or p_day > today + 14 then
    raise exception 'Solo se puede justificar desde ayer hasta dentro de 14 días';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Explica el motivo'; end if;
  insert into brocoli.excuses (player, day, reason) values (p_name, p_day, left(trim(p_reason), 200));
exception when unique_violation then
  raise exception 'Ya hay una justificación para ese día';
end;
$$;

create or replace function brocoli.delete_excuse(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  delete from brocoli.excuses where id = p_id and player = p_name;
end;
$$;

create or replace function brocoli.vote_excuse(p_name text, p_pin text, p_id uuid, p_accept boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare ex brocoli.excuses; r smallint; started timestamptz;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  select * into ex from brocoli.excuses where id = p_id;
  if not found then raise exception 'Ese juicio no existe'; end if;
  if ex.player = p_name then raise exception 'No puedes votar en tu propio juicio'; end if;
  r := case when ex.appeal_at is null then 1 else 2 end;
  started := coalesce(ex.appeal_at, ex.created_at);
  if now() > started + interval '48 hours' then raise exception 'La votación ya está cerrada'; end if;
  if exists (select 1 from brocoli.excuse_votes where excuse_id = p_id and voter = p_name and round = r) then
    raise exception 'Ya has votado. El voto es definitivo';
  end if;
  insert into brocoli.excuse_votes (excuse_id, voter, round, accept) values (p_id, p_name, r, p_accept);
end;
$$;

create or replace function brocoli.appeal_excuse(p_name text, p_pin text, p_id uuid, p_text text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare ex brocoli.excuses; acc int; rej int;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  select * into ex from brocoli.excuses where id = p_id and player = p_name;
  if not found then raise exception 'Solo el acusado puede recurrir'; end if;
  if ex.appeal_at is not null then raise exception 'Ya usaste tu recurso'; end if;
  select count(*) filter (where accept), count(*) filter (where not accept) into acc, rej
    from brocoli.excuse_votes where excuse_id = p_id and round = 1;
  if rej <= acc then raise exception 'Tu justificación no está rechazada'; end if;
  if length(trim(coalesce(p_text, ''))) < 5 then raise exception 'Escribe tu alegato'; end if;
  update brocoli.excuses set appeal = left(trim(p_text), 500), appeal_at = now() where id = p_id;
end;
$$;

create or replace function brocoli.give_kudos(p_name text, p_pin text, p_checkin uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'PIN incorrecto'; end if;
  if exists (select 1 from brocoli.checkins where id = p_checkin and player = p_name) then
    raise exception 'No vale darte ánimos a ti mismo';
  end if;
  if p_on then
    insert into brocoli.kudos (checkin_id, player) values (p_checkin, p_name) on conflict do nothing;
  else
    delete from brocoli.kudos where checkin_id = p_checkin and player = p_name;
  end if;
end;
$$;

grant execute on function brocoli.add_excuse(text, text, date, text)        to anon, authenticated;
grant execute on function brocoli.delete_excuse(text, text, uuid)           to anon, authenticated;
grant execute on function brocoli.vote_excuse(text, text, uuid, boolean)    to anon, authenticated;
grant execute on function brocoli.appeal_excuse(text, text, uuid, text)     to anon, authenticated;
grant execute on function brocoli.give_kudos(text, text, uuid, boolean)     to anon, authenticated;

-- ---------- Almacén de fotos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brocoli-fotos', 'brocoli-fotos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "brocoli: brocolis suben fotos" on storage.objects;
create policy "brocoli: brocolis suben fotos" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'brocoli-fotos');

-- =================================================================
--  V2 · Rediseño + seguridad (incluido aquí para instalaciones nuevas;
--  si ya tenías la app, basta con ejecutar migracion-v2.sql)
-- =================================================================


-- -----------------------------------------------------------------
-- 1. SESIONES: el móvil guarda un token aleatorio, nunca el PIN
-- -----------------------------------------------------------------
create table if not exists brocoli.sessions (
  token_hash text primary key,                 -- sha256 del token; el token en claro no se guarda
  player     text not null references brocoli.players(name) on delete cascade,
  created_at timestamptz not null default now(),
  last_used  timestamptz not null default now()
);
create index if not exists sessions_player on brocoli.sessions(player);
alter table brocoli.sessions enable row level security;
revoke all on brocoli.sessions from anon, authenticated;

-- Intentos fallidos de PIN (para frenar a quien intente adivinarlo)
create table if not exists brocoli.login_attempts (
  player text not null,
  at     timestamptz not null default now()
);
create index if not exists login_attempts_player_at on brocoli.login_attempts(player, at);
alter table brocoli.login_attempts enable row level security;
revoke all on brocoli.login_attempts from anon, authenticated;

-- Foto de perfil
alter table brocoli.players add column if not exists avatar_path text;

-- Comprueba el PIN con límite de intentos.
-- Devuelve: ok | created | wrong | bad_pin | unknown | locked
create or replace function brocoli._pin_check(p_name text, p_pin text)
returns text
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare h text; f15 int; f24 int;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then return 'bad_pin'; end if;
  select pin_hash into h from brocoli.players where name = p_name;
  if not found then return 'unknown'; end if;
  select count(*) filter (where at > now() - interval '15 minutes'), count(*)
    into f15, f24
    from brocoli.login_attempts where player = p_name and at > now() - interval '24 hours';
  if f15 >= 5 or f24 >= 20 then return 'locked'; end if;
  if h is null then
    update brocoli.players set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf')) where name = p_name;
    return 'created';
  end if;
  if h = extensions.crypt(p_pin, h) then
    delete from brocoli.login_attempts where player = p_name;
    return 'ok';
  end if;
  insert into brocoli.login_attempts (player) values (p_name);
  delete from brocoli.login_attempts where at < now() - interval '7 days';
  return 'wrong';
end;
$$;

-- A partir de ahora TODAS las acciones (fichar, votar, chat…) se validan
-- con el token de sesión. Un PIN de 4 cifras ya no sirve aquí, así que
-- no se puede adivinar probando desde estas funciones.
create or replace function brocoli._pin_ok(p_name text, p_pin text)
returns boolean
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare h text; lu timestamptz;
begin
  if p_name is null or p_pin is null or length(p_pin) < 40 then return false; end if;
  h := encode(extensions.digest(p_pin, 'sha256'), 'hex');
  select last_used into lu from brocoli.sessions
   where token_hash = h and player = p_name and last_used > now() - interval '180 days';
  if not found then return false; end if;
  if lu < now() - interval '1 hour' then
    update brocoli.sessions set last_used = now() where token_hash = h;
  end if;
  return true;
end;
$$;

-- Entrar: devuelve {"status": "...", "token": "..."}
create or replace function brocoli.login_session(p_name text, p_pin text)
returns json
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare st text; tok text;
begin
  st := brocoli._pin_check(p_name, p_pin);
  if st not in ('ok', 'created') then return json_build_object('status', st); end if;
  tok := encode(extensions.gen_random_bytes(32), 'hex');
  insert into brocoli.sessions (token_hash, player) values (encode(extensions.digest(tok, 'sha256'), 'hex'), p_name);
  delete from brocoli.sessions where last_used < now() - interval '180 days';
  return json_build_object('status', st, 'token', tok);
end;
$$;

create or replace function brocoli.logout_session(p_name text, p_token text, p_all boolean default false)
returns void
language plpgsql security definer set search_path = brocoli, extensions
as $$
begin
  if not brocoli._pin_ok(p_name, p_token) then return; end if;
  if p_all then
    delete from brocoli.sessions where player = p_name;
  else
    delete from brocoli.sessions where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  end if;
end;
$$;

-- La función antigua sigue existiendo (por si alguien tiene la app vieja
-- abierta) pero ahora también tiene límite de intentos.
create or replace function brocoli.login_player(p_name text, p_pin text)
returns text
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare st text;
begin
  st := brocoli._pin_check(p_name, p_pin);
  return case when st = 'locked' then 'wrong' else st end;
end;
$$;

drop function if exists brocoli.player_status();
create function brocoli.player_status()
returns table (name text, has_pin boolean, avatar_path text)
language sql security definer set search_path = brocoli
as $$
  select p.name, p.pin_hash is not null, p.avatar_path from brocoli.players p order by p.created_at, p.name;
$$;

revoke all on function brocoli._pin_check(text, text) from public, anon, authenticated;
revoke all on function brocoli._pin_ok(text, text)    from public, anon, authenticated;
grant execute on function brocoli.player_status()                          to anon, authenticated;
grant execute on function brocoli.login_session(text, text)                to anon, authenticated;
grant execute on function brocoli.logout_session(text, text, boolean)      to anon, authenticated;
grant execute on function brocoli.login_player(text, text)                 to anon, authenticated;

-- -----------------------------------------------------------------
-- 2. FOTOS: solo rutas válidas, comprobación al fichar y limpieza
-- -----------------------------------------------------------------
update storage.buckets
   set file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id = 'brocoli-fotos';

-- Solo se suben .jpg a carpetas con el formato de la app
drop policy if exists "brocoli: brocolis suben fotos" on storage.objects;
create policy "brocoli: brocolis suben fotos" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'brocoli-fotos' and name ~ '^((chat|avatars)/)?[a-z0-9-]+/[a-z0-9-]+\.jpg$');

-- ¿Alguna tabla usa esta foto?
create or replace function brocoli._photo_in_use(p_path text)
returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select exists (select 1 from brocoli.checkins where photo_path = p_path)
      or exists (select 1 from brocoli.messages where photo_path = p_path)
      or exists (select 1 from brocoli.players  where avatar_path = p_path);
$$;
grant execute on function brocoli._photo_in_use(text) to anon, authenticated;

-- Solo se pueden borrar fotos que ya no usa nadie (huérfanas)
drop policy if exists "brocoli: borrar fotos huerfanas" on storage.objects;
create policy "brocoli: borrar fotos huerfanas" on storage.objects
  for delete to anon, authenticated
  using (bucket_id = 'brocoli-fotos' and not brocoli._photo_in_use(name));
drop policy if exists "brocoli: ver fotos huerfanas" on storage.objects;
create policy "brocoli: ver fotos huerfanas" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'brocoli-fotos' and not brocoli._photo_in_use(name));

-- Lista de fotos huérfanas de más de un día (la app las limpia sola)
create or replace function brocoli.orphan_photos()
returns setof text
language sql stable security definer set search_path = brocoli
as $$
  select o.name from storage.objects o
   where o.bucket_id = 'brocoli-fotos' and o.created_at < now() - interval '1 day'
     and not brocoli._photo_in_use(o.name)
   order by o.created_at limit 50;
$$;
grant execute on function brocoli.orphan_photos() to anon, authenticated;

create or replace function brocoli._photo_exists(p_path text)
returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select exists (select 1 from storage.objects where bucket_id = 'brocoli-fotos' and name = p_path);
$$;
revoke all on function brocoli._photo_exists(text) from public, anon, authenticated;

-- Fichar: además de lo de siempre, la foto tiene que existir y no estar usada
create or replace function brocoli.add_checkin(p_name text, p_pin text, p_day date, p_photo_path text)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  today  date := (now() at time zone 'Europe/Madrid')::date;
  new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_day is null or p_day not in (today, today - 1) then
    raise exception 'Solo se puede fichar hoy o ayer';
  end if;
  if p_photo_path is null or length(p_photo_path) < 5 or p_photo_path ~ '^(chat|avatars)/' then
    raise exception 'Falta la foto';
  end if;
  if not brocoli._photo_exists(p_photo_path) then raise exception 'La foto no se ha subido bien. Prueba otra vez'; end if;
  if brocoli._photo_in_use(p_photo_path) then raise exception 'Esa foto ya está usada'; end if;
  insert into brocoli.checkins (player, day, photo_path)
  values (p_name, p_day, p_photo_path)
  returning id into new_id;
  return new_id;
exception when unique_violation then
  raise exception 'Ya fichaste ese día';
end;
$$;

-- Borrar fichaje: devuelve la ruta de la foto para que la app la elimine
drop function if exists brocoli.delete_checkin(text, text, uuid);
create function brocoli.delete_checkin(p_name text, p_pin text, p_id uuid)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare path text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.checkins where id = p_id and player = p_name returning photo_path into path;
  return path;
end;
$$;
grant execute on function brocoli.delete_checkin(text, text, uuid) to anon, authenticated;

-- Foto de perfil: devuelve la anterior para borrarla
create or replace function brocoli.set_avatar(p_name text, p_pin text, p_path text)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare old text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_path is not null and (p_path !~ '^avatars/' or not brocoli._photo_exists(p_path)) then
    raise exception 'Foto no válida';
  end if;
  select avatar_path into old from brocoli.players where name = p_name;
  update brocoli.players set avatar_path = p_path where name = p_name;
  return old;
end;
$$;
grant execute on function brocoli.set_avatar(text, text, text) to anon, authenticated;

-- -----------------------------------------------------------------
-- 3. CHAT: responder a mensajes y mensajes fijados
-- -----------------------------------------------------------------
alter table brocoli.messages add column if not exists reply_to  bigint references brocoli.messages(id) on delete set null;
alter table brocoli.messages add column if not exists pinned_at timestamptz;
alter table brocoli.messages add column if not exists pinned_by text;

drop function if exists brocoli.send_message(text, text, text);
drop function if exists brocoli.send_message(text, text, text, text);
create or replace function brocoli.send_message(p_name text, p_pin text, p_body text, p_photo_path text default null, p_reply_to bigint default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and p_photo_path is null then raise exception 'Mensaje vacío'; end if;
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
grant execute on function brocoli.send_message(text, text, text, text, bigint) to anon, authenticated;

create or replace function brocoli.pin_message(p_name text, p_pin text, p_id bigint, p_on boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  update brocoli.messages
     set pinned_at = case when p_on then now() else null end,
         pinned_by = case when p_on then p_name else null end
   where id = p_id;
end;
$$;
grant execute on function brocoli.pin_message(text, text, bigint, boolean) to anon, authenticated;

-- -----------------------------------------------------------------
-- 4. RETOS SEMANALES (no cambian faltas ni premios: son por diversión)
-- -----------------------------------------------------------------
create table if not exists brocoli.challenges (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (length(title) between 3 and 80),
  kind       text not null check (kind in ('each', 'all', 'total', 'duel', 'streak')),
  target     int  not null check (target between 1 and 99),
  week_start date not null check (extract(isodow from week_start) = 1),
  created_by text not null references brocoli.players(name) on delete cascade,
  created_at timestamptz not null default now()
);
alter table brocoli.challenges enable row level security;
revoke all on brocoli.challenges from anon, authenticated;
grant select on brocoli.challenges to anon, authenticated;
drop policy if exists "todos ven retos" on brocoli.challenges;
create policy "todos ven retos" on brocoli.challenges for select to anon, authenticated using (true);

create or replace function brocoli.create_challenge(p_name text, p_pin text, p_title text, p_kind text, p_target int, p_week date)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := (now() at time zone 'Europe/Madrid')::date;
  mon   date := today - (extract(isodow from today)::int - 1);
  new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_week is null or p_week not in (mon, mon + 7) then raise exception 'El reto es para esta semana o la siguiente'; end if;
  if length(trim(coalesce(p_title, ''))) < 3 then raise exception 'Ponle un nombre al reto'; end if;
  if (select count(*) from brocoli.challenges where week_start = p_week) >= 5 then
    raise exception 'Ya hay 5 retos esa semana';
  end if;
  insert into brocoli.challenges (title, kind, target, week_start, created_by)
  values (left(trim(p_title), 80), p_kind, greatest(1, least(99, coalesce(p_target, 1))), p_week, p_name)
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function brocoli.delete_challenge(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare today date := (now() at time zone 'Europe/Madrid')::date;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.challenges
   where id = p_id and created_by = p_name
     and (week_start > today or created_at > now() - interval '1 hour');
  if not found then raise exception 'Solo quien lo creó puede borrarlo, y antes de que empiece'; end if;
end;
$$;
grant execute on function brocoli.create_challenge(text, text, text, text, int, date) to anon, authenticated;
grant execute on function brocoli.delete_challenge(text, text, uuid)                  to anon, authenticated;

-- -----------------------------------------------------------------
-- 5. Mensajes de error coherentes en el resto de funciones
--    (mismas reglas; solo cambia el texto si la sesión no vale)
-- -----------------------------------------------------------------
-- Las funciones de juicios, planes, reacciones y ánimos no cambian:
-- siguen llamando a _pin_ok, que ahora valida el token de sesión.

-- Para resetear el PIN de alguien que lo olvide (cierra también sus sesiones):
--   update brocoli.players set pin_hash = null where name = 'Greg';
--   delete from brocoli.sessions where player = 'Greg';
--   delete from brocoli.login_attempts where player = 'Greg';


-- -----------------------------------------------------------------
-- 6. AVATARES CON EMOJI (igual que migracion-v3-avatares.sql)
-- -----------------------------------------------------------------
alter table brocoli.players add column if not exists avatar_emoji text;
alter table brocoli.players add column if not exists avatar_color text;

-- 2. La lista de jugadores devuelve también el emoji y el color
drop function if exists brocoli.player_status();
create function brocoli.player_status()
returns table (name text, has_pin boolean, avatar_path text, avatar_emoji text, avatar_color text)
language sql security definer set search_path = brocoli
as $$
  select p.name, p.pin_hash is not null, p.avatar_path, p.avatar_emoji, p.avatar_color
    from brocoli.players p order by p.created_at, p.name;
$$;
grant execute on function brocoli.player_status() to anon, authenticated;

-- 3. Guardar emoji + color. Si había foto de perfil, se quita y se
--    devuelve su ruta para que la app borre el archivo.
create or replace function brocoli.set_avatar_style(p_name text, p_pin text, p_emoji text, p_color text)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare old text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  p_emoji := nullif(btrim(p_emoji), '');
  if p_emoji is not null and (char_length(p_emoji) > 12 or p_emoji ~ '[[:alnum:][:space:]<>"''&]') then
    raise exception 'Emoji no válido';
  end if;
  if p_color is not null and p_color !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'Color no válido';
  end if;
  select avatar_path into old from brocoli.players where name = p_name;
  update brocoli.players
     set avatar_emoji = p_emoji, avatar_color = lower(p_color), avatar_path = null
   where name = p_name;
  return old;
end;
$$;
grant execute on function brocoli.set_avatar_style(text, text, text, text) to anon, authenticated;

-- Para que la API vea los cambios al momento
notify pgrst, 'reload schema';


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


-- =================================================================
--  TEAM BRÓCOLI · migración v5: notificaciones push 🔔
--  Antes de ejecutar:
--    1. Database > Extensions: activa pg_net y pg_cron.
--    2. Crea la Edge Function "brocoli-push" con sus secretos.
--    3. Después de ejecutarla, guarda el secreto con UNA línea aparte
--       (no lo pegues en este archivo, que va a GitHub):
--       update brocoli.push_config set hook_secret = 'tu PUSH_HOOK_SECRET';
--  Se puede ejecutar más de una vez sin romper nada.
-- =================================================================

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- -----------------------------------------------------------------
-- 0. CONFIGURACIÓN (solo la lee la base de datos, nunca la app)
-- -----------------------------------------------------------------
create table if not exists brocoli.push_config (
  id           int primary key default 1 check (id = 1),
  function_url text not null,
  hook_secret  text not null
);
alter table brocoli.push_config enable row level security;
revoke all on brocoli.push_config from anon, authenticated;

insert into brocoli.push_config (id, function_url, hook_secret) values (
  1,
  'https://ebnujfvqrthlugcmjacj.supabase.co/functions/v1/brocoli-push',
  'PEGA_AQUI_TU_PUSH_HOOK_SECRET'
)
on conflict (id) do nothing;   -- volver a ejecutar no borra el secreto ya guardado

-- -----------------------------------------------------------------
-- 1. SUSCRIPCIONES: una por móvil. Va ligada a la sesión, así que al
--    cerrar sesión (o "en todos los móviles") se borra sola.
-- -----------------------------------------------------------------
create table if not exists brocoli.push_subscriptions (
  endpoint   text primary key,
  player     text not null references brocoli.players(name) on delete cascade,
  token_hash text not null references brocoli.sessions(token_hash) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  prefs      jsonb not null default '{"plan": true, "juicio": true, "reminder": true, "nudge": true, "chat": true}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_player on brocoli.push_subscriptions(player);
alter table brocoli.push_subscriptions enable row level security;
revoke all on brocoli.push_subscriptions from anon, authenticated;
grant select, delete on brocoli.push_subscriptions to service_role;
grant usage on schema brocoli to service_role;

create or replace function brocoli.save_push(p_name text, p_pin text, p_endpoint text, p_p256dh text, p_auth text, p_prefs jsonb)
returns void
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare h text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Suscripción no válida'; end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then raise exception 'Suscripción no válida'; end if;
  h := encode(extensions.digest(p_pin, 'sha256'), 'hex');
  p_prefs := jsonb_build_object(
    'plan',     coalesce((p_prefs->>'plan')::boolean, true),
    'juicio',   coalesce((p_prefs->>'juicio')::boolean, true),
    'reminder', coalesce((p_prefs->>'reminder')::boolean, true),
    'nudge',    coalesce((p_prefs->>'nudge')::boolean, true),
    'chat',     coalesce((p_prefs->>'chat')::boolean, true));
  insert into brocoli.push_subscriptions (endpoint, player, token_hash, p256dh, auth, prefs)
  values (p_endpoint, p_name, h, p_p256dh, p_auth, p_prefs)
  on conflict (endpoint) do update
    set player = excluded.player, token_hash = excluded.token_hash, p256dh = excluded.p256dh,
        auth = excluded.auth, prefs = excluded.prefs, updated_at = now();
end;
$$;

create or replace function brocoli.delete_push(p_name text, p_pin text, p_endpoint text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.push_subscriptions where endpoint = p_endpoint and player = p_name;
end;
$$;
grant execute on function brocoli.save_push(text, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function brocoli.delete_push(text, text, text) to anon, authenticated;

-- -----------------------------------------------------------------
-- 2. ENVÍO: pide a la Edge Function que mande el aviso. Nunca hace
--    fallar la acción que lo provoca (fichar, votar, apuntarse…).
-- -----------------------------------------------------------------
create or replace function brocoli._push(p_kind text, p_to text[], p_title text, p_body text, p_url text default './')
returns void
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare cfg brocoli.push_config;
begin
  if p_to is null or cardinality(p_to) = 0 then return; end if;
  select * into cfg from brocoli.push_config where id = 1;
  if not found or cfg.hook_secret like 'PEGA_AQUI%' then return; end if;
  perform net.http_post(
    url     := cfg.function_url,
    body    := jsonb_build_object('kind', p_kind, 'to', to_jsonb(p_to), 'title', p_title, 'body', p_body, 'url', p_url),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', cfg.hook_secret),
    timeout_milliseconds := 5000);
exception when others then
  raise warning 'push no enviado: %', sqlerrm;
end;
$$;
revoke all on function brocoli._push(text, text[], text, text, text) from public, anon, authenticated;

-- Alguien se apunta HOY → al resto
create or replace function brocoli._push_on_plan()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare today date := (now() at time zone 'Europe/Madrid')::date;
begin
  if new.day <> today or new.cancelled_at is not null then return new; end if;
  if tg_op = 'UPDATE' and old.cancelled_at is null then return new; end if; -- solo cambió la hora
  perform brocoli._push('plan',
    array(select name from brocoli.players where name <> new.player),
    '🥦 ' || new.player || ' va hoy al gym',
    case when new.at_time is not null then 'A las ' || new.at_time || '. ¿Te apuntas?' else '¿Te apuntas?' end,
    './?go=home');
  return new;
end;
$$;
drop trigger if exists push_on_plan on brocoli.plans;
create trigger push_on_plan after insert or update on brocoli.plans
  for each row execute function brocoli._push_on_plan();

-- Juicio nuevo o recurso → a todos menos al acusado (aún no han votado)
create or replace function brocoli._push_on_excuse()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
begin
  if tg_op = 'INSERT' then
    perform brocoli._push('juicio',
      array(select name from brocoli.players where name <> new.player),
      '⚖️ Juicio pendiente: ' || new.player,
      'Justifica el ' || to_char(new.day, 'DD/MM') || ': "' || left(new.reason, 80) || '". Te toca votar.',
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
drop trigger if exists push_on_excuse on brocoli.excuses;
create trigger push_on_excuse after insert or update on brocoli.excuses
  for each row execute function brocoli._push_on_excuse();

-- Toque recibido → solo al que lo recibe
create or replace function brocoli._push_on_nudge()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
begin
  perform brocoli._push('nudge', array[new.to_player],
    '🛋️ ' || new.from_player || ' te ha dado un toque',
    'Llevas días sin pisar el gym. ¡Arriba!',
    './?go=chat');
  return new;
end;
$$;
drop trigger if exists push_on_nudge on brocoli.nudges;
create trigger push_on_nudge after insert on brocoli.nudges
  for each row execute function brocoli._push_on_nudge();

-- Mensaje en el chat → a todos menos a quien escribe. El aviso del
-- toque ya llega aparte, así que su mensaje automático no se repite.
create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  perform brocoli._push('chat',
    array(select name from brocoli.players where name <> new.player),
    '💬 ' || new.player,
    case when txt = '' then '📷 Ha mandado una foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    './?go=chat');
  return new;
end;
$$;
drop trigger if exists push_on_message on brocoli.messages;
create trigger push_on_message after insert on brocoli.messages
  for each row execute function brocoli._push_on_message();

-- -----------------------------------------------------------------
-- 3. RECORDATORIO DE LAS 21:00 (hora de Madrid)
--    pg_cron va en UTC: se lanza a las 19:00 y 20:00 UTC y solo actúa
--    cuando en Madrid son las 21, así funciona en invierno y verano.
-- -----------------------------------------------------------------
create or replace function brocoli._push_reminder()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  goal  int := 3;   -- igual que WEEKLY_GOAL en config.js
  local timestamp := now() at time zone 'Europe/Madrid';
  today date := local::date;
  mon   date := date_trunc('week', local)::date;
  days_left int := (mon + 6) - today + 1;   -- hoy incluido, hasta el domingo
  going text[];
  risk  text[];
begin
  if extract(hour from local) <> 21 then return; end if;
  -- 1. Dijeron "hoy voy" y no han fichado
  select coalesce(array_agg(p.player), '{}') into going
    from brocoli.plans p
   where p.day = today and p.cancelled_at is null
     and not exists (select 1 from brocoli.checkins c where c.player = p.player and c.day = today);
  -- 2. En riesgo: si hoy no cuenta, ya no llegan al mínimo de la semana
  --    (cada día justificado baja el mínimo en 1)
  select coalesce(array_agg(pl.name), '{}') into risk
    from brocoli.players pl
   where pl.name <> all(going)
     and not exists (select 1 from brocoli.checkins c where c.player = pl.name and c.day = today)
     and not exists (select 1 from brocoli.excuses e where e.player = pl.name and e.day = today)
     and goal
         - (select count(*) from brocoli.checkins c where c.player = pl.name and c.day between mon and mon + 6)
         - (select count(*) from brocoli.excuses e where e.player = pl.name and e.day between mon and mon + 6)
         >= days_left;
  perform brocoli._push('reminder', going, '📸 ¿Fuiste al final?', 'Dijiste que ibas hoy y aún no has fichado.', './?go=home');
  perform brocoli._push('reminder', risk, '⚠️ Hoy te juegas una falta', 'Si no fichas hoy, ya no llegas al mínimo de la semana.', './?go=home');
end;
$$;
revoke all on function brocoli._push_reminder() from public, anon, authenticated;

select cron.unschedule('brocoli-reminder') where exists (select 1 from cron.job where jobname = 'brocoli-reminder');
select cron.schedule('brocoli-reminder', '0 19,20 * * *', 'select brocoli._push_reminder()');

-- Para que la API vea los cambios al momento
notify pgrst, 'reload schema';


-- =================================================================
--  TEAM BRÓCOLI · migración v6: resumen de los lunes 📋
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  El resumen lo calcula la app con las mismas cuentas que el ranking;
--  la base de datos solo se asegura de que salga UNA vez por semana.
-- =================================================================

create table if not exists brocoli.weekly_summaries (
  week       date primary key,              -- lunes de la semana resumida
  message_id bigint references brocoli.messages(id) on delete set null,
  posted_by  text,
  created_at timestamptz not null default now()
);
alter table brocoli.weekly_summaries enable row level security;
revoke all on brocoli.weekly_summaries from anon, authenticated;

-- Devuelve true si lo ha publicado, false si ya estaba
create or replace function brocoli.post_weekly_summary(p_name text, p_pin text, p_week date, p_body text)
returns boolean
language plpgsql security definer set search_path = brocoli
as $$
declare
  last_mon date := date_trunc('week', (now() at time zone 'Europe/Madrid'))::date - 7;
  mid bigint;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_week is distinct from last_mon then raise exception 'Solo se puede publicar el resumen de la semana pasada'; end if;
  if p_body is null or p_body not like '📋 Resumen%' or length(p_body) > 1000 then raise exception 'Resumen no válido'; end if;
  insert into brocoli.weekly_summaries (week, posted_by) values (p_week, p_name)
  on conflict (week) do nothing;
  if not found then return false; end if;
  insert into brocoli.messages (player, body) values (p_name, p_body) returning id into mid;
  update brocoli.weekly_summaries set message_id = mid where week = p_week;
  return true;
end;
$$;
grant execute on function brocoli.post_weekly_summary(text, text, date, text) to anon, authenticated;

-- El resumen no cuenta como mensaje de quien lo publica (premio El Motivador)
create or replace view brocoli.message_counts with (security_invoker = true) as
  select player, count(*)::int as n from brocoli.messages
   where body is null or body not like '📋 Resumen%'
   group by player;
grant select on brocoli.message_counts to anon, authenticated;

-- Aviso push del resumen: con su propio título y a todos
create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  if txt like '📋 Resumen%' then
    perform brocoli._push('chat',
      array(select name from brocoli.players),
      '📋 Resumen de la semana',
      coalesce(nullif(split_part(txt, E'\n', 2), ''), 'Ya está el resumen en el chat'),
      './?go=chat');
    return new;
  end if;
  perform brocoli._push('chat',
    array(select name from brocoli.players where name <> new.player),
    '💬 ' || new.player,
    case when txt = '' then '📷 Ha mandado una foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    './?go=chat');
  return new;
end;
$$;

notify pgrst, 'reload schema';


-- =================================================================
--  TEAM BRÓCOLI · migración v7: fecha de la foto al fichar 📅
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  La app lee la fecha de la foto antes de comprimirla; si no es del
--  día que se ficha, se guarda aquí y el grupo lo ve en el chat.
-- =================================================================

alter table brocoli.checkins add column if not exists photo_day date;

drop function if exists brocoli.add_checkin(text, text, date, text);
create or replace function brocoli.add_checkin(p_name text, p_pin text, p_day date, p_photo_path text, p_photo_day date default null)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  today  date := (now() at time zone 'Europe/Madrid')::date;
  new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_day is null or p_day not in (today, today - 1) then
    raise exception 'Solo se puede fichar hoy o ayer';
  end if;
  if p_photo_path is null or length(p_photo_path) < 5 or p_photo_path ~ '^(chat|avatars)/' then
    raise exception 'Falta la foto';
  end if;
  if not brocoli._photo_exists(p_photo_path) then raise exception 'La foto no se ha subido bien. Prueba otra vez'; end if;
  if brocoli._photo_in_use(p_photo_path) then raise exception 'Esa foto ya está usada'; end if;
  -- Solo se guarda si no coincide con el día fichado (y es una fecha razonable)
  if p_photo_day is not null and (p_photo_day = p_day or p_photo_day < date '2000-01-01' or p_photo_day > today + 1) then
    p_photo_day := null;
  end if;
  insert into brocoli.checkins (player, day, photo_path, photo_day)
  values (p_name, p_day, p_photo_path, p_photo_day)
  returning id into new_id;
  return new_id;
exception when unique_violation then
  raise exception 'Ya fichaste ese día';
end;
$$;
grant execute on function brocoli.add_checkin(text, text, date, text, date) to anon, authenticated;

notify pgrst, 'reload schema';


-- =================================================================
--  TEAM BRÓCOLI · migración v8: chat en directo ⚡
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  Añade las tablas del chat a la publicación de Supabase Realtime
--  para que la app reciba un aviso en cuanto cambian. No modifica
--  datos ni permisos, y no toca las tablas de otros proyectos.
-- =================================================================

do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['messages', 'message_reactions', 'checkins', 'excuses', 'excuse_votes'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename = t) then
      execute format('alter publication supabase_realtime add table brocoli.%I', t);
    end if;
  end loop;
end $$;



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

