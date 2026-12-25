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
  ('Alex'), ('Fran'), ('Rubén'), ('John'), ('Greg')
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



-- =================================================================
--  TEAM BRÓCOLI · migración v10: apuestas con puntos ficticios 🎰
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  Cuotas, cierre y pagos los calcula la base de datos: la app solo
--  manda la selección. No toca faltas, ranking ni la cena.
--   · Se apuesta de lunes a martes 23:59 (hora de Madrid).
--   · Se paga desde el martes siguiente a las 9:00, cuando ya no se
--     puede fichar el domingo y no quedan juicios de esa semana.
-- =================================================================

create table if not exists brocoli.bet_weeks (
  week       date primary key,             -- lunes
  closes_at  timestamptz not null,
  reminded   boolean not null default false,
  counts     jsonb,                        -- {jugador: entrenos} al pagar
  titles     jsonb,                        -- [{key, names, text}]
  settled_at timestamptz
);
create table if not exists brocoli.bet_markets (
  week   date not null references brocoli.bet_weeks(week) on delete cascade,
  key    text not null,                    -- falla:Alex, duelo:John:Greg…
  kind   text not null check (kind in ('falla','cumple','mas','cero','mvp','duelo','total')),
  a      text, b text, line int,
  label  text not null,
  odds   numeric(6,2) not null,
  result text check (result in ('won','lost','void')),
  pos    int not null,
  primary key (week, key)
);
create table if not exists brocoli.bets (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on delete cascade,
  week       date not null references brocoli.bet_weeks(week) on delete cascade,
  stake      int not null check (stake >= 10),
  odds       numeric(8,2) not null,
  legs       text[] not null,
  status     text not null default 'open' check (status in ('open','won','lost','void')),
  payout     int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists bets_week on brocoli.bets(week);
create table if not exists brocoli.bet_porra (
  week   date not null references brocoli.bet_weeks(week) on delete cascade,
  player text not null references brocoli.players(name) on delete cascade,
  guess  jsonb not null,                   -- {jugador: entrenos}
  hits   int, prize int not null default 0,
  primary key (week, player)
);
-- Puntos que se reparten sin apostar: los 1.000 del principio y los 100 de cada lunes
create table if not exists brocoli.bet_grants (
  player text not null references brocoli.players(name) on delete cascade,
  week   date not null references brocoli.bet_weeks(week) on delete cascade,
  amount int not null,
  primary key (player, week)
);
create table if not exists brocoli.bet_powers (
  month   text primary key,                -- AAAA-MM
  winner  text not null references brocoli.players(name) on delete cascade,
  loser   text not null references brocoli.players(name) on delete cascade,
  net     int not null,
  kind    text check (kind in ('mote','reto','sentencia')),
  body    text,
  used_at timestamptz, done_at timestamptz
);
-- Nadie lee estas tablas directamente: las apuestas ajenas son secretas hasta el cierre
do $$
declare t text;
begin
  foreach t in array array['bet_weeks','bet_markets','bets','bet_porra','bet_grants','bet_powers'] loop
    execute format('alter table brocoli.%I enable row level security', t);
    execute format('revoke all on brocoli.%I from anon, authenticated', t);
  end loop;
end $$;

-- -----------------------------------------------------------------
-- CUENTAS
-- -----------------------------------------------------------------
create or replace function brocoli._bet_today() returns date
language sql stable as $$ select (now() at time zone 'Europe/Madrid')::date $$;

create or replace function brocoli._bet_balance(p_player text) returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0))::int;
$$;

-- Lo ganado o perdido en semanas ya pagadas (sin los puntos regalados)
create or replace function brocoli._bet_net(p_player text, p_from date, p_to date) returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(b.payout - b.stake) from brocoli.bets b join brocoli.bet_weeks w using (week)
                     where b.player = p_player and w.settled_at is not null and b.week between p_from and p_to), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player and week between p_from and p_to), 0))::int;
$$;

-- Mismo resultado que verdict() en la app: pending | accepted | rejected
create or replace function brocoli._excuse_status(p_id uuid) returns text
language plpgsql stable security definer set search_path = brocoli
as $$
declare e brocoli.excuses; r int; y int; n int; need int;
begin
  select * into e from brocoli.excuses where id = p_id;
  r := case when e.appeal_at is null then 1 else 2 end;
  select count(*) filter (where accept), count(*) filter (where not accept) into y, n
    from brocoli.excuse_votes where excuse_id = p_id and round = r;
  select (count(*) - 1) / 2 + 1 into need from brocoli.players;
  if n >= need then return 'rejected'; end if;
  if y >= need then return 'accepted'; end if;
  if now() <= coalesce(e.appeal_at, e.created_at) + interval '48 hours' then return 'pending'; end if;
  return case when n > y then 'rejected' else 'accepted' end;
end;
$$;

-- Probabilidad de entrenar k días de 7 con probabilidad diaria p
create or replace function brocoli._bet_binom(k int, p float8) returns float8
language sql immutable as $$ select (array[1,7,21,35,35,21,7,1])[k + 1] * power(p, k) * power(1 - p, 7 - k) $$;

create or replace function brocoli._bet_odds(p float8) returns numeric
language sql immutable as $$ select round(least(15, greatest(1.05, 0.95 / greatest(p, 0.0001)))::numeric, 2) $$;

-- -----------------------------------------------------------------
-- ABRIR LA SEMANA: mercados con cuota según las últimas 8 semanas
-- -----------------------------------------------------------------
create or replace function brocoli._bets_open()
returns void
language plpgsql security definer set search_path = brocoli
as $$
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
  select greatest(mon - 56, min(day)) into since from brocoli.checkins where day < mon;
  span := coalesce(mon - since, 0);
  select array_agg(name order by p desc, name), array_agg(p order by p desc, name) into pl, pr from (
    select p.name, ((select count(distinct c.day) from brocoli.checkins c where c.player = p.name and c.day >= since and c.day < mon) + 6.0)
                   / (span + 14) as p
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
$$;

-- -----------------------------------------------------------------
-- PAGAR LA SEMANA, repartir títulos y dar el poder del mes
-- -----------------------------------------------------------------
create or replace function brocoli._bets_settle(p_week date)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  cnt    jsonb; miss jsonb; best int; total int;
  tit    jsonb := '[]'; ym text := to_char(p_week, 'YYYY-MM');
  names  text[]; v numeric; msg text; w text; l text; n int;
begin
  perform 1 from brocoli.bet_weeks where week = p_week and settled_at is null for update;
  if not found then return; end if;

  with d as (
    select p.name,
      (select count(distinct c.day) from brocoli.checkins c where c.player = p.name and c.day between p_week and p_week + 6)::int as n,
      (select count(*) from brocoli.excuses e where e.player = p.name and e.day between p_week and p_week + 6
          and brocoli._excuse_status(e.id) <> 'rejected'
          and not exists (select 1 from brocoli.checkins c where c.player = p.name and c.day = e.day))::int as j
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
    tit := tit || jsonb_build_object('key', 'tahur', 'names', names, 'text', '+' || v || ' puntos');
  end if;
  select max(c) into v from (select count(*) c from brocoli.bets where week = p_week group by player) s;
  if v >= 2 then
    select array_agg(player) into names from (select player from brocoli.bets where week = p_week group by player having count(*) = v) s;
    tit := tit || jsonb_build_object('key', 'freno', 'names', names, 'text', v || ' apuestas');
  end if;
  select min(brocoli._bet_net(name, p_week, p_week)) into v from brocoli.players;
  if v < 0 then
    select array_agg(name) into names from brocoli.players where brocoli._bet_net(name, p_week, p_week) = v;
    tit := tit || jsonb_build_object('key', 'arruinado', 'names', names, 'text', v || ' puntos');
  end if;
  select max(odds) into v from brocoli.bets where week = p_week and status = 'won';
  if v is not null then
    select array_agg(distinct player) into names from brocoli.bets where week = p_week and status = 'won' and odds = v;
    tit := tit || jsonb_build_object('key', 'vidente', 'names', names, 'text', 'cuota ' || v);
  end if;
  select array_agg(name) into names from brocoli.players p
   where not exists (select 1 from brocoli.bets where week = p_week and player = p.name)
     and not exists (select 1 from brocoli.bet_porra where week = p_week and player = p.name);
  if names is not null then
    tit := tit || jsonb_build_object('key', 'gallina', 'names', names, 'text', 'no jugó: sin los 100 puntos');
  end if;
  update brocoli.bet_weeks set titles = tit where week = p_week;

  -- Resultado en el chat, solo si alguien jugó
  if exists (select 1 from brocoli.bets where week = p_week) or exists (select 1 from brocoli.bet_porra where week = p_week) then
    msg := '🎰 Apuestas ' || extract(day from p_week) || '–' || to_char(p_week + 6, 'FMDD/MM');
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
  if to_char(p_week + 7, 'YYYY-MM') <> ym and not exists (
       select 1 from brocoli.bet_weeks where to_char(week, 'YYYY-MM') = ym and settled_at is null) then
    select name, brocoli._bet_net(name, (ym || '-01')::date, p_week) into w, n from brocoli.players
     order by 2 desc, brocoli._bet_balance(name) desc, name limit 1;
    select name into l from brocoli.players where name <> w
     order by brocoli._bet_net(name, (ym || '-01')::date, p_week), brocoli._bet_balance(name), name limit 1;
    if n > 0 and l is not null then
      insert into brocoli.bet_powers (month, winner, loser, net) values (ym, w, l, n) on conflict do nothing;
      if found then
        perform brocoli._push('chat', array[w], '👑 Tienes el poder del mes', 'Has ganado las apuestas del mes. Entra y elige qué le toca a ' || l || '.', './?go=bets');
      end if;
    end if;
  end if;
end;
$$;

-- Cada 15 minutos: abre, recuerda y paga lo que toque
create or replace function brocoli._bets_tick()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare local timestamp := now() at time zone 'Europe/Madrid'; r record;
begin
  perform brocoli._bets_open();
  -- Martes a las 20:00, a quien no haya jugado
  if extract(isodow from local) = 2 and extract(hour from local) >= 20 then
    for r in update brocoli.bet_weeks set reminded = true where not reminded and closes_at > now() returning week loop
      perform brocoli._push('reminder',
        array(select name from brocoli.players p
               where not exists (select 1 from brocoli.bets where week = r.week and player = p.name)
                 and not exists (select 1 from brocoli.bet_porra where week = r.week and player = p.name)),
        '🐔 ¿No apuestas?', 'Se cierra hoy a las 23:59. Si no juegas, te quedas sin los 100 puntos del lunes.', './?go=bets');
    end loop;
  end if;
  if extract(hour from local) between 9 and 22 then
    for r in select week from brocoli.bet_weeks w
              where settled_at is null and local::date >= week + 8
                and not exists (select 1 from brocoli.excuses e
                                 where e.day between w.week and w.week + 6 and brocoli._excuse_status(e.id) = 'pending')
              order by week loop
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
$$;

-- -----------------------------------------------------------------
-- LO QUE USA LA APP
-- -----------------------------------------------------------------
create or replace function brocoli.bets_state(p_name text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := brocoli._bet_today();
  mon   date := today - (extract(isodow from today)::int - 1);
  since date := mon - 14;   -- solo lo reciente, para gastar poca transferencia
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform brocoli._bets_open();
  return jsonb_build_object(
    'week', mon,
    'weeks', (select coalesce(jsonb_agg(jsonb_build_object('week', week, 'closes_at', closes_at, 'settled_at', settled_at,
                'counts', counts, 'titles', titles) order by week desc), '[]') from brocoli.bet_weeks where week >= since),
    'markets', (select coalesce(jsonb_agg(jsonb_build_object('week', week, 'key', key, 'kind', kind, 'a', a, 'b', b, 'line', line,
                'label', label, 'odds', odds, 'result', result) order by week desc, pos), '[]') from brocoli.bet_markets where week >= since),
    'bets', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'player', b.player, 'week', b.week, 'stake', b.stake, 'odds', b.odds,
                'legs', b.legs, 'status', b.status, 'payout', b.payout) order by b.created_at desc), '[]')
               from brocoli.bets b join brocoli.bet_weeks w using (week)
              where b.week >= since and (b.player = p_name or w.closes_at <= now())),
    'porra', (select coalesce(jsonb_agg(jsonb_build_object('player', o.player, 'week', o.week, 'guess', o.guess, 'hits', o.hits, 'prize', o.prize)
                order by o.hits desc nulls last, o.player), '[]')
               from brocoli.bet_porra o join brocoli.bet_weeks w using (week)
              where o.week >= since and (o.player = p_name or w.closes_at <= now())),
    -- Saldo de los demás sin contar lo que tienen apostado antes del cierre (daría pistas)
    'table', (select jsonb_agg(jsonb_build_object('player', p.name,
                'balance', brocoli._bet_balance(p.name) + case when p.name = p_name then 0 else
                   coalesce((select sum(b.stake) from brocoli.bets b join brocoli.bet_weeks w using (week)
                              where b.player = p.name and w.closes_at > now()), 0) end,
                'month', brocoli._bet_net(p.name, date_trunc('month', mon)::date, mon),
                'played', exists (select 1 from brocoli.bets b where b.player = p.name and b.week = mon)
                       or exists (select 1 from brocoli.bet_porra o where o.player = p.name and o.week = mon)))
               from brocoli.players p),
    'power', (select to_jsonb(x) from brocoli.bet_powers x order by month desc limit 1));
end;
$$;

create or replace function brocoli.place_bet(p_name text, p_pin text, p_legs text[], p_stake int)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  wk date; n int; o numeric; who text[]; new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- una apuesta cada vez: no gastar dos veces el saldo
  select week into wk from brocoli.bet_weeks where closes_at > now() order by week desc limit 1;
  if wk is null then raise exception 'Las apuestas están cerradas hasta el lunes'; end if;
  p_legs := array(select distinct unnest(p_legs));
  if cardinality(p_legs) not between 1 and 8 then raise exception 'Elige entre 1 y 8 selecciones'; end if;
  if p_stake is null or p_stake < 10 then raise exception 'Lo mínimo son 10 puntos'; end if;
  if p_stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos puntos'; end if;
  select count(*), least(100, round(exp(sum(ln(odds))), 2)) into n, o
    from brocoli.bet_markets where week = wk and key = any(p_legs);
  if n <> cardinality(p_legs) then raise exception 'Alguna apuesta ya no existe. Vuelve a entrar en Apuestas'; end if;
  if exists (select 1 from brocoli.bet_markets where week = wk and key = any(p_legs)
              and ((kind in ('falla', 'cero') and a = p_name) or (kind = 'duelo' and b = p_name))) then
    raise exception 'No puedes apostar contra ti';
  end if;
  select array_agg(x) into who from brocoli.bet_markets m, unnest(array[m.a, m.b]) x
   where m.week = wk and m.key = any(p_legs) and x is not null;
  if cardinality(who) <> (select count(distinct x) from unnest(who) x) then
    raise exception 'En una combinada cada jugador solo puede salir una vez';
  end if;
  if (select count(*) from brocoli.bet_markets where week = wk and key = any(p_legs) and kind = 'mvp') > 1 then
    raise exception 'En una combinada solo cabe un «quien más va»';
  end if;
  insert into brocoli.bets (player, week, stake, odds, legs) values (p_name, wk, p_stake, o, p_legs) returning id into new_id;
  return new_id;
end;
$$;

create or replace function brocoli.cancel_bet(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.bets b using brocoli.bet_weeks w
   where b.id = p_id and b.player = p_name and w.week = b.week and w.closes_at > now();
  if not found then raise exception 'Ya no se puede retirar'; end if;
end;
$$;

create or replace function brocoli.save_porra(p_name text, p_pin text, p_guess jsonb)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare wk date; g jsonb;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select week into wk from brocoli.bet_weeks where closes_at > now() order by week desc limit 1;
  if wk is null then raise exception 'La porra está cerrada hasta el lunes'; end if;
  if exists (select 1 from brocoli.players p where p.name <> p_name and coalesce(p_guess->>p.name, '') !~ '^[0-7]$') then
    raise exception 'Pon un número de 0 a 7 para cada compañero';
  end if;
  select jsonb_object_agg(p.name, (p_guess->>p.name)::int) into g from brocoli.players p where p.name <> p_name;
  insert into brocoli.bet_porra (week, player, guess) values (wk, p_name, g)
  on conflict (week, player) do update set guess = excluded.guess;
end;
$$;

create or replace function brocoli.use_power(p_name text, p_pin text, p_kind text, p_body text, p_target int default 3)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  pw  brocoli.bet_powers; txt text := trim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  today date := brocoli._bet_today(); mon date := today - (extract(isodow from today)::int - 1);
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into pw from brocoli.bet_powers order by month desc limit 1 for update;
  if not found or pw.winner <> p_name then raise exception 'El poder del mes no es tuyo'; end if;
  if pw.used_at is not null then raise exception 'Ya has usado el poder de este mes'; end if;
  if p_kind not in ('mote', 'reto', 'sentencia') then raise exception 'Elige un poder'; end if;
  if length(txt) < 2 or length(txt) > (case p_kind when 'mote' then 20 when 'reto' then 70 else 200 end) then
    raise exception 'El texto es demasiado corto o demasiado largo';
  end if;
  update brocoli.bet_powers set kind = p_kind, body = txt, used_at = now() where month = pw.month;
  if p_kind = 'reto' then
    insert into brocoli.challenges (title, kind, target, week_start, created_by)
    values ('👑 ' || txt, 'each', greatest(1, least(7, coalesce(p_target, 3))), mon + 7, p_name);
  end if;
  if p_kind = 'sentencia' then update brocoli.messages set pinned_at = null, pinned_by = null where pinned_at is not null; end if;
  insert into brocoli.messages (player, body, pinned_at, pinned_by) values (p_name,
    case p_kind when 'mote' then '👑 Poder del mes: durante una semana, ' || pw.loser || ' se llama «' || txt || '»'
                when 'reto' then '👑 Poder del mes: el reto de la semana que viene es «' || txt || '»'
                else '👑 Sentencia para ' || pw.loser || ': ' || txt end,
    case when p_kind = 'sentencia' then now() end, case when p_kind = 'sentencia' then p_name end);
end;
$$;

-- El ganador da por cumplida la sentencia
create or replace function brocoli.finish_power(p_name text, p_pin text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare pw brocoli.bet_powers;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into pw from brocoli.bet_powers order by month desc limit 1;
  if not found or pw.winner <> p_name or pw.kind is distinct from 'sentencia' or pw.done_at is not null then raise exception 'No hay ninguna sentencia tuya pendiente'; end if;
  update brocoli.bet_powers set done_at = now() where month = pw.month;
  update brocoli.messages set pinned_at = null, pinned_by = null where pinned_at is not null and body like '👑 Sentencia para %';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['_bet_today()','_bet_balance(text)','_bet_net(text,date,date)','_excuse_status(uuid)','_bet_binom(int,float8)',
                           '_bet_odds(float8)','_bets_open()','_bets_settle(date)','_bets_tick()'] loop
    execute 'revoke all on function brocoli.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['bets_state(text,text)','place_bet(text,text,text[],int)','cancel_bet(text,text,uuid)',
                           'save_porra(text,text,jsonb)','use_power(text,text,text,text,int)','finish_power(text,text)'] loop
    execute 'grant execute on function brocoli.' || f || ' to anon, authenticated';
  end loop;
end $$;

-- El mensaje de resultados no cuenta como escrito por nadie (premio El Motivador)
create or replace view brocoli.message_counts with (security_invoker = true) as
  select player, count(*)::int as n from brocoli.messages
   where body is null or (body not like '📋 Resumen%' and body not like '🎰 Apuestas%')
   group by player;
grant select on brocoli.message_counts to anon, authenticated;

create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  if txt like '📋 Resumen%' or txt like '🎰 Apuestas%' then
    perform brocoli._push('chat',
      array(select name from brocoli.players),
      case when txt like '📋%' then '📋 Resumen de la semana' else '🎰 Apuestas pagadas' end,
      coalesce(nullif(split_part(txt, E'\n', 2), ''), 'Ya está el resumen en el chat'),
      case when txt like '📋%' then './?go=chat' else './?go=bets' end);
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

select cron.unschedule('brocoli-apuestas') where exists (select 1 from cron.job where jobname = 'brocoli-apuestas');
select cron.schedule('brocoli-apuestas', '*/15 * * * *', 'select brocoli._bets_tick()');

notify pgrst, 'reload schema';



-- =================================================================
--  TEAM BRÓCOLI · migración v11: juicios a fichajes ⚖️
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v10
--  (se puede repetir). Si el jurado dice culpable, el fichaje deja de
--  contar pero no se borra. Si es inocente, quien denunció paga 100
--  puntos de apuestas al acusado.
-- =================================================================

create table if not exists brocoli.trials (
  id         uuid primary key default gen_random_uuid(),
  checkin_id uuid not null unique references brocoli.checkins(id) on delete cascade,
  player     text not null references brocoli.players(name) on delete cascade,  -- acusado
  accuser    text not null references brocoli.players(name) on delete cascade,
  day        date not null,
  kind       text not null check (kind in ('antigua', 'sospechosa', 'gym', 'otro')),
  reason     text check (length(reason) <= 200),
  created_at timestamptz not null default now(),
  appeal     text,
  appeal_at  timestamptz,
  check (player <> accuser)
);
create table if not exists brocoli.trial_votes (
  trial_id   uuid not null references brocoli.trials(id) on delete cascade,
  voter      text not null references brocoli.players(name) on delete cascade,
  round      smallint not null check (round in (1, 2)),
  guilty     boolean not null,
  created_at timestamptz not null default now(),
  primary key (trial_id, voter, round)
);
alter table brocoli.trials      enable row level security;
alter table brocoli.trial_votes enable row level security;
revoke all on brocoli.trials, brocoli.trial_votes from anon, authenticated;
grant select on brocoli.trials, brocoli.trial_votes to anon, authenticated;
drop policy if exists "todos ven juicios" on brocoli.trials;
create policy "todos ven juicios" on brocoli.trials for select to anon, authenticated using (true);
drop policy if exists "todos ven votos de juicios" on brocoli.trial_votes;
create policy "todos ven votos de juicios" on brocoli.trial_votes for select to anon, authenticated using (true);

-- pending | guilty | innocent (igual que trialVerdict() en la app). No votan ni el
-- acusado ni quien denuncia. Sin mayoría a las 48 h, más votos; el empate es inocente.
create or replace function brocoli._trial_status(p_id uuid) returns text
language plpgsql stable security definer set search_path = brocoli
as $$
declare t brocoli.trials; g int; i int; need int;
begin
  select * into t from brocoli.trials where id = p_id;
  select count(*) filter (where guilty), count(*) filter (where not guilty) into g, i
    from brocoli.trial_votes where trial_id = p_id and round = case when t.appeal_at is null then 1 else 2 end;
  select (count(*) - 2) / 2 + 1 into need from brocoli.players;
  if g >= need then return 'guilty'; end if;
  if i >= need then return 'innocent'; end if;
  if now() <= coalesce(t.appeal_at, t.created_at) + interval '48 hours' then return 'pending'; end if;
  return case when g > i then 'guilty' else 'innocent' end;
end;
$$;

-- Fichajes que cuentan: todos menos los declarados culpables
create or replace view brocoli.valid_checkins as
  select c.* from brocoli.checkins c
   where not exists (select 1 from brocoli.trials t where t.checkin_id = c.id and brocoli._trial_status(t.id) = 'guilty');
revoke all on brocoli.valid_checkins from anon, authenticated;

-- La foto se conserva mientras se vota y mientras el culpable pueda recurrir
create or replace function brocoli._photo_hold(p_checkin uuid) returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select exists (select 1 from brocoli.trials t where t.checkin_id = p_checkin
    and (brocoli._trial_status(t.id) = 'pending'
      or (brocoli._trial_status(t.id) = 'guilty' and t.appeal_at is null and now() < t.created_at + interval '96 hours')));
$$;

-- -----------------------------------------------------------------
-- ACCIONES
-- -----------------------------------------------------------------
create or replace function brocoli.open_trial(p_name text, p_pin text, p_checkin uuid, p_kind text, p_reason text)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare c brocoli.checkins; txt text := nullif(left(trim(coalesce(p_reason, '')), 200), ''); new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into c from brocoli.checkins where id = p_checkin;
  if not found then raise exception 'Ese fichaje ya no existe'; end if;
  if c.player = p_name then raise exception 'No puedes denunciarte a ti mismo'; end if;
  if c.photo_path is null or c.created_at < now() - interval '24 hours' then raise exception 'Solo se puede denunciar durante las primeras 24 horas'; end if;
  if p_kind is null or p_kind not in ('antigua', 'sospechosa', 'gym', 'otro') then raise exception 'Elige un motivo'; end if;
  if p_kind = 'otro' and length(coalesce(txt, '')) < 3 then raise exception 'Explica el motivo'; end if;
  insert into brocoli.trials (checkin_id, player, accuser, day, kind, reason)
  values (c.id, c.player, p_name, c.day, p_kind, txt) returning id into new_id;
  return new_id;
exception when unique_violation then raise exception 'Ese fichaje ya ha pasado por un juicio';
end;
$$;

create or replace function brocoli.vote_trial(p_name text, p_pin text, p_id uuid, p_guilty boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare t brocoli.trials; st text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into t from brocoli.trials where id = p_id for update;
  if not found then raise exception 'Ese juicio no existe'; end if;
  if p_name in (t.player, t.accuser) then raise exception 'En este juicio no puedes votar'; end if;
  if p_guilty is null then raise exception 'Voto no válido'; end if;
  if brocoli._trial_status(p_id) <> 'pending' then raise exception 'La votación ya está cerrada'; end if;
  insert into brocoli.trial_votes (trial_id, voter, round, guilty)
  values (p_id, p_name, case when t.appeal_at is null then 1 else 2 end, p_guilty);
  st := brocoli._trial_status(p_id);
  if st <> 'pending' then
    perform brocoli._push('juicio', array[t.player, t.accuser],
      '⚖️ ' || t.player || ', ' || case st when 'guilty' then 'culpable' else 'inocente' end,
      case when st = 'innocent' then t.accuser || ' le paga 100 puntos.'
           when t.appeal_at is null then 'El fichaje del ' || to_char(t.day, 'DD/MM') || ' deja de contar. Puede recurrir.'
           else 'El fichaje del ' || to_char(t.day, 'DD/MM') || ' no cuenta. Sentencia firme.' end,
      './?go=chat&juicio=' || t.id);
  end if;
exception when unique_violation then raise exception 'Ya has votado. El voto es definitivo';
end;
$$;

create or replace function brocoli.appeal_trial(p_name text, p_pin text, p_id uuid, p_text text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare t brocoli.trials;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into t from brocoli.trials where id = p_id and player = p_name for update;
  if not found then raise exception 'Solo el acusado puede recurrir'; end if;
  if t.appeal_at is not null then raise exception 'Ya usaste tu recurso'; end if;
  if brocoli._trial_status(p_id) <> 'guilty' then raise exception 'No te han declarado culpable'; end if;
  if now() >= t.created_at + interval '96 hours' then raise exception 'Se ha pasado el plazo para recurrir'; end if;
  if length(trim(coalesce(p_text, ''))) < 5 then raise exception 'Escribe tu alegato'; end if;
  update brocoli.trials set appeal = left(trim(p_text), 500), appeal_at = now() where id = p_id;
end;
$$;

-- Retirar la denuncia: solo antes del primer voto
create or replace function brocoli.delete_trial(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.trials t where t.id = p_id and t.accuser = p_name
     and brocoli._trial_status(t.id) = 'pending' and not exists (select 1 from brocoli.trial_votes where trial_id = t.id);
  if not found then raise exception 'Ya no se puede retirar'; end if;
end;
$$;

-- Avisos: al jurado para que vote y al acusado para que se entere
create or replace function brocoli._push_on_trial()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare
  jury text[] := array(select name from brocoli.players where name not in (new.player, new.accuser));
  url  text := './?go=chat&juicio=' || new.id;
begin
  if tg_op = 'INSERT' then
    perform brocoli._push('juicio', jury, '⚖️ ' || new.accuser || ' denuncia a ' || new.player, 'Dice que su fichaje del ' || to_char(new.day, 'DD/MM') || ' no vale. Te toca votar.', url);
    perform brocoli._push('juicio', array[new.player], '⚖️ Te han denunciado', new.accuser || ' dice que tu fichaje del ' || to_char(new.day, 'DD/MM') || ' no vale.', url);
  elsif new.appeal_at is not null and old.appeal_at is null then
    perform brocoli._push('juicio', jury, '⚖️ ' || new.player || ' recurre', 'Ha presentado su alegato. Vuelve a votar.', url);
  end if;
  return new;
end;
$$;
drop trigger if exists push_on_trial on brocoli.trials;
create trigger push_on_trial after insert or update on brocoli.trials
  for each row execute function brocoli._push_on_trial();

-- -----------------------------------------------------------------
-- APUESTAS Y RECORDATORIO: los fichajes anulados no cuentan
-- -----------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['_bets_open()', '_bets_settle(date)'] loop
    execute replace(pg_get_functiondef(('brocoli.' || f)::regprocedure), 'brocoli.checkins', 'brocoli.valid_checkins');
  end loop;
  -- La semana no se paga con juicios abiertos, tampoco los de fichajes
  f := pg_get_functiondef('brocoli._bets_tick()'::regprocedure);
  if f not like '%brocoli.trials%' then
    execute replace(f, 'order by week loop',
      'and not exists (select 1 from brocoli.trials t where t.day between w.week and w.week + 6 and brocoli._trial_status(t.id) = ''pending'') order by week loop');
  end if;
end $$;

-- Saldo: 100 puntos del denunciante al acusado cuando sale inocente
create or replace function brocoli._bet_balance(p_player text) returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0)
        + coalesce((select sum(case when player = p_player then 100 else -100 end) from brocoli.trials
                     where p_player in (player, accuser) and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;

do $$
declare f text;
begin
  foreach f in array array['_trial_status(uuid)', '_photo_hold(uuid)', '_push_on_trial()', '_bet_balance(text)'] loop
    execute 'revoke all on function brocoli.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['open_trial(text,text,uuid,text,text)', 'vote_trial(text,text,uuid,boolean)', 'appeal_trial(text,text,uuid,text)', 'delete_trial(text,text,uuid)'] loop
    execute 'grant execute on function brocoli.' || f || ' to anon, authenticated';
  end loop;
  foreach f in array array['trials', 'trial_votes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename = f) then
      execute format('alter publication supabase_realtime add table brocoli.%I', f);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';



-- =================================================================
--  TEAM BRÓCOLI · migración v12: reacciones a stories y ánimos fijos
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  Un ánimo o una reacción ya no se puede quitar. Las reacciones se
--  borran solas a los 3 días; los ánimos 💪 de los fichajes se quedan.
-- =================================================================

create table if not exists brocoli.story_reactions (
  story      text not null check (story ~ '^[cs][0-9a-f-]{36}$'),  -- c+id de fichaje o s+id de story
  owner      text not null references brocoli.players(name) on delete cascade,
  player     text not null references brocoli.players(name) on delete cascade,
  emoji      text not null check (emoji in ('💪', '🔥', '😂', '😮', '👏', '🥦')),
  created_at timestamptz not null default now(),
  primary key (story, player, emoji)
);
alter table brocoli.story_reactions enable row level security;
revoke all on brocoli.story_reactions from anon, authenticated;
grant select on brocoli.story_reactions to anon, authenticated;
drop policy if exists "todos ven reacciones a stories" on brocoli.story_reactions;
create policy "todos ven reacciones a stories" on brocoli.story_reactions for select to anon, authenticated using (true);

create or replace function brocoli.react_story(p_name text, p_pin text, p_story text, p_emoji text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare who text; sid uuid; first boolean;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_story is null or p_story !~ '^[cs][0-9a-f-]{36}$' then raise exception 'Esa story ya no existe'; end if;
  if p_emoji is null or p_emoji not in ('💪', '🔥', '😂', '😮', '👏', '🥦') then raise exception 'Reacción no válida'; end if;
  sid := substr(p_story, 2)::uuid;
  if left(p_story, 1) = 'c' then
    select player into who from brocoli.checkins where id = sid and created_at > now() - interval '24 hours';
  else
    select player into who from brocoli.stories where id = sid and created_at > now() - interval '24 hours';
  end if;
  if who is null then raise exception 'Esa story ya ha caducado'; end if;
  if who = p_name then raise exception 'No vale reaccionar a tu propia story'; end if;
  first := not exists (select 1 from brocoli.story_reactions where story = p_story and player = p_name);
  insert into brocoli.story_reactions (story, owner, player, emoji) values (p_story, who, p_name, p_emoji) on conflict do nothing;
  if not found then return; end if;
  -- El 💪 en un fichaje es el ánimo de siempre
  if p_emoji = '💪' and left(p_story, 1) = 'c' then
    insert into brocoli.kudos (checkin_id, player) values (sid, p_name) on conflict do nothing;
  end if;
  -- Un aviso por persona y story, aunque mande varios emojis
  if first then
    perform brocoli._push('nudge', array[who], p_emoji || ' ' || p_name || ' ha reaccionado a tu story', 'Entra a ver quién más la ha visto.', './?go=home');
  end if;
end;
$$;
grant execute on function brocoli.react_story(text, text, text, text) to anon, authenticated;

-- Un ánimo dado es para siempre: p_on = false ya no hace nada
create or replace function brocoli.give_kudos(p_name text, p_pin text, p_checkin uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if exists (select 1 from brocoli.checkins where id = p_checkin and player = p_name) then
    raise exception 'No vale darte ánimos a ti mismo';
  end if;
  if p_on then
    insert into brocoli.kudos (checkin_id, player) values (p_checkin, p_name) on conflict do nothing;
  end if;
end;
$$;

-- La limpieza de cada 15 minutos se lleva también las reacciones viejas
create or replace function brocoli._expire_photos()
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  delete from brocoli.stories where created_at < now() - interval '24 hours';
  update brocoli.checkins set photo_path = null
   where photo_path is not null and created_at < now() - interval '24 hours' and not brocoli._photo_hold(id);
  delete from brocoli.story_reactions where created_at < now() - interval '3 days';
end;
$$;
revoke all on function brocoli._expire_photos() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename = 'story_reactions') then
    alter publication supabase_realtime add table brocoli.story_reactions;
  end if;
end $$;

notify pgrst, 'reload schema';



-- =================================================================
--  TEAM BRÓCOLI · migración v13: cambiar de nombre ✏️
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v12
--  (se puede repetir). El nombre cambia en todo a la vez: fichajes,
--  votos, chat, apuestas y sesiones. No se pierde nada.
-- =================================================================

-- Todo lo que apunta a un jugador sigue al nombre nuevo
do $$
declare c record;
begin
  for c in select conname, conrelid::regclass as tbl, pg_get_constraintdef(oid) as def from pg_constraint
            where contype = 'f' and confrelid = 'brocoli.players'::regclass and confupdtype <> 'c' loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
    execute format('alter table %s add constraint %I %s on update cascade', c.tbl, c.conname, c.def);
  end loop;
end $$;

-- Orden fijo: si dependiera del nombre, al cambiarlo se moverían los avatares por defecto
alter table brocoli.players add column if not exists pos int;
update brocoli.players p set pos = s.n
  from (select name, row_number() over (order by pos nulls last, created_at, name) as n from brocoli.players) s
 where s.name = p.name and p.pos is null;
create or replace function brocoli.player_status()
returns table (name text, has_pin boolean, avatar_path text, avatar_emoji text, avatar_color text)
language sql security definer set search_path = brocoli
as $$
  select p.name, p.pin_hash is not null, p.avatar_path, p.avatar_emoji, p.avatar_color
    from brocoli.players p order by p.pos nulls last, p.created_at, p.name;
$$;

-- ¿De quién es esta sesión? Para los otros móviles de quien se ha cambiado el nombre
create or replace function brocoli.session_player(p_token text)
returns text
language sql stable security definer set search_path = brocoli, extensions
as $$
  select player from brocoli.sessions
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and last_used > now() - interval '180 days';
$$;

create or replace function brocoli.rename_player(p_name text, p_pin text, p_new text)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare nw text := trim(regexp_replace(coalesce(p_new, ''), '\s+', ' ', 'g'));
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if nw !~ '^[A-Za-z0-9ÁÉÍÓÚÜÑÇÀÈÒáéíóúüñçàèò ._-]{2,14}$' or nw !~ '[A-Za-z0-9]' then
    raise exception 'El nombre tiene que tener entre 2 y 14 letras o números';
  end if;
  if nw = p_name then return nw; end if;
  if exists (select 1 from brocoli.players where lower(name) = lower(nw) and name <> p_name) then raise exception 'Ya hay alguien que se llama así'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-bets'));   -- que no se abra ni se pague una semana a la vez

  update brocoli.players set name = nw where name = p_name;
  -- Sitios donde el nombre va dentro del contenido
  update brocoli.login_attempts   set player    = nw where player    = p_name;
  update brocoli.weekly_summaries set posted_by = nw where posted_by = p_name;
  update brocoli.messages         set pinned_by = nw where pinned_by = p_name;
  update brocoli.bet_weeks set counts = counts - p_name || jsonb_build_object(nw, counts->p_name) where counts ? p_name;
  update brocoli.bet_porra set guess  = guess  - p_name || jsonb_build_object(nw, guess->p_name)  where guess ? p_name;
  update brocoli.bet_weeks w set titles = (
      select jsonb_agg(jsonb_set(t, '{names}', (select jsonb_agg(case when x = p_name then nw else x end) from jsonb_array_elements_text(t->'names') x)))
        from jsonb_array_elements(w.titles) t)
   where jsonb_array_length(coalesce(titles, '[]')) > 0;
  update brocoli.bet_markets set
      label = case when kind = 'duelo' then case when a = p_name then nw else a end || ' va más días que ' || case when b = p_name then nw else b end
                   else nw || substr(label, length(p_name) + 1) end,
      key   = kind || ':' || case when a = p_name then nw else a end || case when b is null then '' else ':' || case when b = p_name then nw else b end end,
      a = case when a = p_name then nw else a end,
      b = case when b = p_name then nw else b end
   where p_name in (a, b);
  update brocoli.bets set legs = array(
      select (select string_agg(case when o > 1 and x = p_name then nw else x end, ':' order by o) from unnest(string_to_array(l, ':')) with ordinality u(x, o))
        from unnest(legs) l)
   where exists (select 1 from unnest(legs) l where p_name = any((string_to_array(l, ':'))[2:]));

  insert into brocoli.messages (player, body) values (nw, '✏️ ' || p_name || ' ahora se llama ' || nw);
  return nw;
end;
$$;
grant execute on function brocoli.session_player(text)              to anon, authenticated;
grant execute on function brocoli.rename_player(text, text, text)   to anon, authenticated;

notify pgrst, 'reload schema';



-- =================================================================
--  TEAM BRÓCOLI · migración v15: invitar a brócolis nuevos
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v14
--  (se puede repetir). Solo el administrador (Alex) puede añadir gente.
--  Quien entra con la temporada empezada no arrastra faltas de antes.
-- =================================================================

alter table brocoli.players add column if not exists is_admin boolean not null default false;
-- Alex es el primero de la lista (aunque se haya cambiado el nombre)
update brocoli.players set is_admin = true
 where pos = 1 and not exists (select 1 from brocoli.players where is_admin);

drop function if exists brocoli.player_status();
create function brocoli.player_status()
returns table (name text, has_pin boolean, avatar_path text, avatar_emoji text, avatar_color text, is_admin boolean, joined date)
language sql security definer set search_path = brocoli
as $$
  select p.name, p.pin_hash is not null, p.avatar_path, p.avatar_emoji, p.avatar_color, p.is_admin, (p.created_at at time zone 'Europe/Madrid')::date
    from brocoli.players p order by p.pos nulls last, p.created_at, p.name;
$$;
grant execute on function brocoli.player_status() to anon, authenticated;

create or replace function brocoli.add_player(p_name text, p_pin text, p_new text)
returns text
language plpgsql security definer set search_path = brocoli
as $$
declare nw text := trim(regexp_replace(coalesce(p_new, ''), '\s+', ' ', 'g'));
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede añadir gente'; end if;
  if nw !~ '^[A-Za-z0-9ÁÉÍÓÚÜÑÇÀÈÒáéíóúüñçàèò ._-]{2,14}$' or nw !~ '[A-Za-z0-9]' then
    raise exception 'El nombre tiene que tener entre 2 y 14 letras o números';
  end if;
  if exists (select 1 from brocoli.players where lower(name) = lower(nw)) then raise exception 'Ya hay alguien que se llama así'; end if;
  if (select count(*) from brocoli.players) >= 15 then raise exception 'Ya sois 15: no cabe nadie más'; end if;
  insert into brocoli.players (name, pos) values (nw, (select coalesce(max(pos), 0) + 1 from brocoli.players));
  -- Sus 1.000 puntos para apostar ya esta semana, si sigue abierta
  insert into brocoli.bet_grants (player, week, amount)
  select nw, week, 1000 from brocoli.bet_weeks where closes_at > now() order by week desc limit 1;
  insert into brocoli.messages (player, body) values (p_name, '🥦 ' || nw || ' se une al Team Brócoli');
  return nw;
end;
$$;

-- Quitar a alguien añadido por error: solo si todavía no ha entrado nunca
create or replace function brocoli.remove_player(p_name text, p_pin text, p_who text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede quitar gente'; end if;
  delete from brocoli.players p where p.name = p_who and p.pin_hash is null and not p.is_admin
     and not exists (select 1 from brocoli.checkins where player = p_who);
  if not found then raise exception 'Ya ha entrado en la app: no se puede quitar desde aquí'; end if;
end;
$$;
grant execute on function brocoli.add_player(text, text, text)    to anon, authenticated;
grant execute on function brocoli.remove_player(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';



-- =================================================================
--  TEAM BRÓCOLI · migración v16: nadie apuesta sobre sí mismo
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v15
--  (se puede repetir). Se bloquea cualquier apuesta en la que salga
--  quien apuesta y se añaden duelos entre todos, para que cada uno
--  tenga los de los demás. Las apuestas ya hechas no cambian.
-- =================================================================

-- Duelos de una semana: todos contra todos (si hay más de 6, solo entre los de nivel parecido)
create or replace function brocoli._bets_duels(p_week date)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  since date; span int; pl text[]; pr float8[]; np int;
  i int; j int; k int; t int; win float8; lose float8; q float8;
begin
  select greatest(p_week - 56, min(day)) into since from brocoli.valid_checkins where day < p_week;
  span := coalesce(p_week - since, 0);
  select array_agg(name order by p desc, name), array_agg(p order by p desc, name) into pl, pr from (
    select p.name, ((select count(distinct c.day) from brocoli.valid_checkins c where c.player = p.name and c.day >= since and c.day < p_week) + 6.0)
                   / (span + 14) as p
      from brocoli.players p) s;
  np := cardinality(pl);
  for i in 1..np - 1 loop for j in i + 1..np loop
    continue when np > 6 and j - i > 2;
    win := 0; lose := 0;
    for k in 0..7 loop for t in 0..7 loop
      q := brocoli._bet_binom(k, pr[i]) * brocoli._bet_binom(t, pr[j]);
      if k > t then win := win + q; elsif t > k then lose := lose + q; end if;
    end loop; end loop;
    insert into brocoli.bet_markets (week, key, kind, a, b, label, odds, pos) values
      (p_week, 'duelo:' || pl[i] || ':' || pl[j], 'duelo', pl[i], pl[j], pl[i] || ' va más días que ' || pl[j], brocoli._bet_odds(win / (win + lose)), 2100 + i * 40 + j * 2),
      (p_week, 'duelo:' || pl[j] || ':' || pl[i], 'duelo', pl[j], pl[i], pl[j] || ' va más días que ' || pl[i], brocoli._bet_odds(lose / (win + lose)), 2101 + i * 40 + j * 2)
    on conflict do nothing;
  end loop; end loop;
end;
$$;
revoke all on function brocoli._bets_duels(date) from public, anon, authenticated;

do $$
declare f text;
begin
  -- Al abrir cada semana
  f := pg_get_functiondef('brocoli._bets_open()'::regprocedure);
  if f not like '%_bets_duels%' then
    if f not like '%  -- Total del grupo%' then raise exception 'No encuentro dónde añadir los duelos en _bets_open'; end if;
    execute replace(f, '  -- Total del grupo', E'  perform brocoli._bets_duels(mon);\n\n  -- Total del grupo');
  end if;
  -- Nada en lo que salga quien apuesta
  f := pg_get_functiondef('brocoli.place_bet(text,text,text[],integer)'::regprocedure);
  if f like '%No puedes apostar contra ti%' then
    f := replace(f, '((kind in (''falla'', ''cero'') and a = p_name) or (kind = ''duelo'' and b = p_name))', 'p_name in (a, b)');
    f := replace(f, 'No puedes apostar contra ti', 'No puedes apostar sobre ti');
    if f not like '%p_name in (a, b)%' then raise exception 'No encuentro la regla de place_bet'; end if;
    execute f;
  end if;
end $$;

-- Los duelos nuevos, también en la semana que está abierta
do $$
declare w date;
begin
  select week into w from brocoli.bet_weeks where closes_at > now() order by week desc limit 1;
  if w is not null then perform brocoli._bets_duels(w); end if;
end $$;

notify pgrst, 'reload schema';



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

-- =================================================================
--  TEAM BRÓCOLI · migración v19: avisos de la app de Android 📱
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v18 y de
--  actualizar la Edge Function brocoli-push (se puede repetir).
--   · La app de Android guarda su identificador como "fcm:…" en la misma
--     tabla que los avisos web: se borra igual al cerrar sesión.
--   · Se apunta el tipo de aparato, para no avisar dos veces a quien
--     tenga la app y además la web en un Android.
--   · Los fallos reportados tienen su propio tipo de aviso.
-- =================================================================
create or replace function brocoli.save_push(p_name text, p_pin text, p_endpoint text, p_p256dh text, p_auth text, p_prefs jsonb)
returns void
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare h text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~ '^(https://|fcm:[A-Za-z0-9_:-]{20,}$)' then raise exception 'Suscripción no válida'; end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then raise exception 'Suscripción no válida'; end if;
  h := encode(extensions.digest(p_pin, 'sha256'), 'hex');
  p_prefs := jsonb_build_object(
    'plan',     coalesce((p_prefs->>'plan')::boolean, true),
    'juicio',   coalesce((p_prefs->>'juicio')::boolean, true),
    'reminder', coalesce((p_prefs->>'reminder')::boolean, true),
    'nudge',    coalesce((p_prefs->>'nudge')::boolean, true),
    'chat',     coalesce((p_prefs->>'chat')::boolean, true),
    'bug',      coalesce((p_prefs->>'bug')::boolean, true),
    'device',   case when p_endpoint like 'fcm:%' then 'app'
                     when p_prefs->>'device' in ('android', 'ios', 'pc') then p_prefs->>'device' else '' end);
  insert into brocoli.push_subscriptions (endpoint, player, token_hash, p256dh, auth, prefs)
  values (p_endpoint, p_name, h, p_p256dh, p_auth, p_prefs)
  on conflict (endpoint) do update
    set player = excluded.player, token_hash = excluded.token_hash, p256dh = excluded.p256dh,
        auth = excluded.auth, prefs = excluded.prefs, updated_at = now();
end;
$$;
grant execute on function brocoli.save_push(text, text, text, text, text, jsonb) to anon, authenticated;

-- Igual que en la v18, pero el aviso va con su propio tipo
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
  perform brocoli._push('bug', array(select name from brocoli.players where is_admin and name <> p_name),
    '🐞 ' || p_name || ' ha encontrado un fallo', left(txt, 140), './?go=settings');
end;
$$;
grant execute on function brocoli.report_bug(text, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select pg_get_functiondef('brocoli.save_push(text,text,text,text,text,jsonb)'::regprocedure) like '%fcm:%' as avisos_android;

-- =================================================================
--  TEAM BRÓCOLI · migración v20: texto del aviso del chat 💬
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v19
--  (se puede repetir). Solo cambia el título del aviso:
--  «Pelo Brócoli de Fran:» y debajo el mensaje.
-- =================================================================
create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  if txt like '📋 Resumen%' or txt like '🎰 Apuestas%' then
    perform brocoli._push('chat',
      array(select name from brocoli.players),
      case when txt like '📋%' then '📋 Resumen de la semana' else '🎰 Apuestas pagadas' end,
      coalesce(nullif(split_part(txt, E'\n', 2), ''), 'Ya está el resumen en el chat'),
      case when txt like '📋%' then './?go=chat' else './?go=bets' end);
    return new;
  end if;
  perform brocoli._push('chat',
    array(select name from brocoli.players where name <> new.player),
    'Pelo Brócoli de ' || new.player || ':',
    case when txt = '' then '📷 Foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    './?go=chat');
  return new;
end;
$$;

-- Comprobación: tiene que salir "true"
select prosrc like '%''Pelo Brócoli de %' as aviso_chat from pg_proc where oid = 'brocoli._push_on_message()'::regprocedure;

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

-- =================================================================
--  TEAM BRÓCOLI · migración v22: copia de seguridad
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v21
--  (se puede repetir). No cambia ni borra ningún dato.
--   · Solo el administrador puede descargarla, desde Configuración.
--   · No lleva PIN, sesiones ni móviles, y las apuestas de la semana
--     abierta no salen: se quedan en secreto hasta que se cierra.
-- =================================================================
create or replace function brocoli.admin_backup(p_name text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare t text; rows jsonb; tablas jsonb := '{}'; cond text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede hacer esto'; end if;
  -- Recorre todas las tablas, también las que se creen más adelante
  for t in select tablename from pg_tables where schemaname = 'brocoli'
              and tablename not in ('sessions', 'login_attempts', 'push_subscriptions', 'push_config') order by tablename loop
    cond := case when t in ('bets', 'bet_porra') then ' where x.week in (select week from brocoli.bet_weeks where closes_at <= now())' else '' end;
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - ''pin_hash''), ''[]'') from brocoli.%I x%s', t, cond) into rows;
    tablas := tablas || jsonb_build_object(t, rows);
  end loop;
  return jsonb_build_object('app', 'Team Brócoli', 'fecha', now(), 'version', 22, 'tablas', tablas);
end;
$$;
revoke all on function brocoli.admin_backup(text, text) from public;
grant execute on function brocoli.admin_backup(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regprocedure('brocoli.admin_backup(text,text)') is not null as copia;

-- =================================================================
--  TEAM BRÓCOLI · migración v23: entrenar juntos
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v22
--  (se puede repetir).
--   · Al subir un entreno se marca con quién has ido.
--   · Al etiquetado le llega un aviso y puede quitarse.
--   · Etiquetar no cuenta como entreno: cada uno sube el suyo.
-- =================================================================
create table if not exists brocoli.checkin_mates (
  checkin_id uuid not null references brocoli.checkins(id) on delete cascade,
  player     text not null references brocoli.players(name) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  primary key (checkin_id, player)
);
create index if not exists checkin_mates_player on brocoli.checkin_mates (player);
alter table brocoli.checkin_mates enable row level security;
revoke all on brocoli.checkin_mates from public, anon, authenticated;
grant select on brocoli.checkin_mates to anon, authenticated;
drop policy if exists "todos ven etiquetas" on brocoli.checkin_mates;
create policy "todos ven etiquetas" on brocoli.checkin_mates for select to anon, authenticated using (true);

drop function if exists brocoli.add_checkin(text, text, date, text, date);
create or replace function brocoli.add_checkin(p_name text, p_pin text, p_day date, p_photo_path text, p_photo_day date default null, p_mates text[] default null)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  today  date := (now() at time zone 'Europe/Madrid')::date;
  new_id uuid;
  con    text[];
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
  -- Con quién ha ido: solo gente del grupo, y nunca uno mismo
  with nuevos as (
    insert into brocoli.checkin_mates (checkin_id, player)
    select new_id, p.name from brocoli.players p where p.name = any(p_mates) and p.name <> p_name
    returning player)
  select array_agg(player) into con from nuevos;
  if con is not null then
    perform brocoli._push('plan', con, '🤝 ' || p_name || ' dice que fuisteis juntos',
      'Sube tu foto para que te cuente. Si no es verdad, quítate desde Inicio.', './?go=home');
  end if;
  return new_id;
exception when unique_violation then
  raise exception 'Ya has subido el entreno de ese día';
end;
$$;
grant execute on function brocoli.add_checkin(text, text, date, text, date, text[]) to anon, authenticated;

-- Quitarse de un entreno en el que te han etiquetado
create or replace function brocoli.untag_me(p_name text, p_pin text, p_checkin uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.checkin_mates where checkin_id = p_checkin and player = p_name;
end;
$$;
revoke all on function brocoli.untag_me(text, text, uuid) from public;
grant execute on function brocoli.untag_me(text, text, uuid) to anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename = 'checkin_mates') then
    alter publication supabase_realtime add table brocoli.checkin_mates;
  end if;
end $$;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.checkin_mates') is not null as juntos;

-- =================================================================
--  TEAM BRÓCOLI · migración v24: apuestas a futuro
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v23
--  (se puede repetir). No toca las apuestas de cada semana.
--   · De la temporada (hasta el 30 de septiembre) y de cada mes
--     (la primera semana). Las cuotas se renuevan cada lunes y cada
--     uno conserva la que cogió.
--   · Se pueden cerrar antes de tiempo, ganando o perdiendo, hasta una
--     semana antes del final. El precio cambia cada lunes.
--   · Se pagan solas al terminar, cuando no quedan juicios.
--   · Los puntos de las apuestas pasan a llamarse brocoins.
--   · No cuentan para los títulos ni para el poder del mes.
-- =================================================================
create table if not exists brocoli.bet_periods (
  period     text primary key,            -- '2027' (temporada) o '2027-01' (mes)
  opens      date not null,
  ends       date not null,
  closes_at  timestamptz not null,
  odds_week  date,                        -- lunes de las últimas cuotas
  settled_at timestamptz
);
create table if not exists brocoli.bet_future_odds (
  period text not null references brocoli.bet_periods(period) on delete cascade,
  kind   text not null check (kind in ('rey', 'loser', 'racha', 'fantasma', 'total')),
  a      text references brocoli.players(name) on update cascade on delete cascade,
  line   int,
  odds   numeric(6,2) not null,
  prob   float8 not null,                 -- sin el tope de 15, para el precio del cierre
  offered boolean not null default true,  -- false: ya no se ofrece, pero alguien la tiene
  pos    int not null
);
create unique index if not exists bet_future_odds_uno on brocoli.bet_future_odds (period, kind, coalesce(a, ''), coalesce(line, 0));
create table if not exists brocoli.bet_futures (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on update cascade on delete cascade,
  period     text not null references brocoli.bet_periods(period) on delete cascade,
  kind       text not null,
  a          text references brocoli.players(name) on update cascade on delete cascade,
  line       int,
  stake      int not null check (stake between 10 and 500),
  odds       numeric(6,2) not null,
  status     text not null default 'open' check (status in ('open', 'won', 'lost', 'void', 'cash')),
  payout     int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists bet_futures_player on brocoli.bet_futures (player);
create index if not exists bet_futures_period on brocoli.bet_futures (period);
alter table brocoli.bet_periods     enable row level security;
alter table brocoli.bet_future_odds enable row level security;
alter table brocoli.bet_futures     enable row level security;
-- Nadie las lee directamente: solo a través de bets_state
revoke all on brocoli.bet_periods, brocoli.bet_future_odds, brocoli.bet_futures from public, anon, authenticated;

-- -----------------------------------------------------------------
-- CUENTAS: las mismas que hace la app (entrenos, faltas y racha)
-- -----------------------------------------------------------------
create or replace function brocoli._future_stats(p_from date, p_to date)
returns table (name text, n int, miss int, best int, run int, ghosts int)
language plpgsql stable security definer set search_path = brocoli
as $$
declare p record; w date; d1 date; d2 date; k int; j int; g int; since date;
begin
  for p in select pl.name as nm, (pl.created_at at time zone 'Europe/Madrid')::date as joined from brocoli.players pl loop
    name := p.nm; miss := 0; best := 0; run := 0;
    select count(distinct c.day) into n from brocoli.valid_checkins c where c.player = p.nm and c.day between greatest(p_from, brocoli._season_start()) and p_to;
    since := greatest(brocoli._season_start(), p.joined);
    w := date_trunc('week', since)::date;
    while w <= least(p_to, brocoli._season_end()) loop
      d1 := greatest(w, since); d2 := least(w + 6, brocoli._season_end());
      exit when d2 >= brocoli._first_open_day();
      select count(distinct c.day) into k from brocoli.valid_checkins c where c.player = p.nm and c.day between d1 and d2;
      select count(distinct e.day) into j from brocoli.excuse_days e
       where e.player = p.nm and e.day between d1 and d2 and brocoli._excuse_status(e.id) <> 'rejected'
         and not exists (select 1 from brocoli.valid_checkins c where c.player = p.nm and c.day = e.day);
      g := greatest(0, round(3 * (d2 - d1 + 1) / 7.0)::int - j);
      if d2 between p_from and p_to then
        miss := miss + greatest(0, g - k);
        if k < g then run := 0; elsif g > 0 or k > 0 then run := run + 1; end if;
        best := greatest(best, run);
      end if;
      w := w + 7;
    end loop;
    ghosts := (select count(*) from brocoli.plans x where x.player = p.nm and x.day <= p_to and x.cancelled_at is not null
                  and not exists (select 1 from brocoli.valid_checkins c where c.player = p.nm and c.day = x.day))
            + (select count(*) from brocoli.excuses e where e.player = p.nm and e.day <= p_to and brocoli._excuse_status(e.id) = 'rejected');
    return next;
  end loop;
end;
$$;

-- -----------------------------------------------------------------
-- CUOTAS: se juega el resto del periodo 1.000 veces y se cuenta quién gana
-- -----------------------------------------------------------------
create or replace function brocoli._futures_odds(p_period text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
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
  update brocoli.bet_periods set odds_week = mon where period = p_period;
end;
$$;

-- -----------------------------------------------------------------
-- PAGAR un mes o la temporada
-- -----------------------------------------------------------------
create or replace function brocoli._futures_settle(p_period text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  per brocoli.bet_periods; r record; v record; year boolean := length(p_period) = 4; msg text; t text;
  mes text[] := array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
begin
  select * into per from brocoli.bet_periods where period = p_period and settled_at is null for update;
  if not found then return; end if;
  -- Empate = ganan todos los empatados. Si nadie suma nada, se devuelve
  with s as (select * from brocoli._future_stats(per.opens, per.ends)),
  z as (select max(n) mn, max(miss) mm, max(best) mb, max(ghosts) mg, sum(n) tn from s)
  update brocoli.bet_futures f set status = o.st, payout = case o.st when 'won' then round(f.stake * f.odds) when 'void' then f.stake else 0 end
    from (select b.id, case
            when b.kind = 'total' then case when z.tn > b.line then 'won' else 'lost' end
            when (case b.kind when 'rey' then z.mn when 'loser' then z.mm when 'racha' then z.mb else z.mg end) = 0 then 'void'
            when (case b.kind when 'rey' then s.n = z.mn when 'loser' then s.miss = z.mm when 'racha' then s.best = z.mb else s.ghosts = z.mg end) then 'won'
            else 'lost' end as st
            from brocoli.bet_futures b cross join z left join s on s.name = b.a
           where b.period = p_period and b.status = 'open') o
   where f.id = o.id;
  update brocoli.bet_periods set settled_at = now() where period = p_period;
  delete from brocoli.bet_future_odds where period = p_period;

  if exists (select 1 from brocoli.bet_futures where period = p_period) then
    select string_agg(name, ', ') filter (where n = mn and mn > 0) as rey, string_agg(name, ', ') filter (where miss = mm and mm > 0) as los, max(mn) as mn, max(mm) as mm
      into r from (select s.*, max(n) over () mn, max(miss) over () mm from brocoli._future_stats(per.opens, per.ends) s) x;
    msg := '🎰 Apuestas ' || case when year then 'de la temporada' else 'de ' || mes[right(p_period, 2)::int] end;
    if r.rey is not null then msg := msg || E'\n👑 Más entrenos: ' || r.rey || ' (' || r.mn || ')'; end if;
    if r.los is not null then msg := msg || E'\n💀 Más faltas: ' || r.los || ' (' || r.mm || ')'; end if;
    select string_agg(player || ' ' || case when d > 0 then '+' else '' end || d, ', ' order by d desc) into t
      from (select player, sum(payout - stake) as d from brocoli.bet_futures where period = p_period group by player) y;
    msg := msg || E'\n💰 ' || t;
    insert into brocoli.messages (player, body) select name, left(msg, 500) from brocoli.players order by created_at, name limit 1;
  end if;
end;
$$;

-- Cada 15 minutos, junto a las de la semana: abre, renueva cuotas y paga
create or replace function brocoli._futures_tick()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  local timestamp := now() at time zone 'Europe/Madrid'; today date := local::date; mon date := date_trunc('week', local)::date;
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
    for r in select period from brocoli.bet_periods where ends >= today and settled_at is null and odds_week is distinct from mon loop
      perform brocoli._futures_odds(r.period);
    end loop;
  end if;
  if extract(hour from local) between 12 and 22 then
    for r in select period from brocoli.bet_periods x where settled_at is null and today >= x.ends + 2
                and not exists (select 1 from brocoli.excuse_days d where d.day <= x.ends and brocoli._excuse_status(d.id) = 'pending')
                and not exists (select 1 from brocoli.trials t where t.day <= x.ends and brocoli._trial_status(t.id) = 'pending') order by ends, period desc loop
      perform brocoli._futures_settle(r.period);
    end loop;
  end if;
end;
$$;

-- -----------------------------------------------------------------
-- LO QUE USA LA APP
-- -----------------------------------------------------------------
create or replace function brocoli.place_future(p_name text, p_pin text, p_period text, p_kind text, p_a text, p_line int, p_stake int, p_odds numeric)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare o numeric; new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- una apuesta cada vez: no gastar dos veces el saldo
  if not exists (select 1 from brocoli.bet_periods where period = p_period and closes_at > now() and settled_at is null) then
    raise exception 'El plazo de esa apuesta ya se ha cerrado';
  end if;
  if p_a = p_name then raise exception 'No puedes apostar sobre ti'; end if;
  if p_stake is null or p_stake < 10 then raise exception 'Lo mínimo son 10 brocoins'; end if;
  if p_stake > 500 then raise exception 'Como mucho, 500 brocoins en cada una'; end if;
  if p_stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;
  select odds into o from brocoli.bet_future_odds where period = p_period and kind = p_kind and a is not distinct from p_a and line is not distinct from p_line and offered;
  if o is null or o is distinct from round(p_odds, 2) then raise exception 'La cuota ha cambiado. Ciérralo y vuelve a mirarla'; end if;
  insert into brocoli.bet_futures (player, period, kind, a, line, stake, odds) values (p_name, p_period, p_kind, p_a, p_line, p_stake, o) returning id into new_id;
  return new_id;
end;
$$;

create or replace function brocoli.cancel_future(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.bet_futures where id = p_id and player = p_name and status = 'open' and created_at > now() - interval '10 minutes';
  if not found then raise exception 'Solo se puede retirar durante los 10 primeros minutos'; end if;
end;
$$;

-- Precio de cerrar ya: lo que cobraría por lo probable que es ahora, menos un 5 %. Null si no se puede
create or replace function brocoli._future_cash(p_id uuid)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select nullif(floor(f.stake * f.odds * o.prob * 0.95)::int, 0)
    from brocoli.bet_futures f
    join brocoli.bet_periods p using (period)
    join brocoli.bet_future_odds o on o.period = f.period and o.kind = f.kind and o.a is not distinct from f.a and o.line is not distinct from f.line
   where f.id = p_id and f.status = 'open' and p.settled_at is null
     and (now() at time zone 'Europe/Madrid')::date <= p.ends - 7;
$$;

create or replace function brocoli.cash_future(p_name text, p_pin text, p_id uuid, p_value int)
returns int
language plpgsql security definer set search_path = brocoli
as $$
declare v int;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.bet_futures where id = p_id and player = p_name and status = 'open' for update;
  if not found then raise exception 'Esa apuesta ya no está en juego'; end if;
  v := brocoli._future_cash(p_id);
  if v is null then raise exception 'Ya no se puede cerrar: toca esperar al final'; end if;
  if v is distinct from p_value then raise exception 'El precio ha cambiado. Vuelve a mirarlo'; end if;
  update brocoli.bet_futures set status = 'cash', payout = v where id = p_id;
  return v;
end;
$$;

create or replace function brocoli._futures_state()
returns jsonb
language sql stable security definer set search_path = brocoli
as $$
  with p as (select * from brocoli.bet_periods where settled_at is null or settled_at > now() - interval '40 days')
  select jsonb_build_object(
    'periods', (select coalesce(jsonb_agg(jsonb_build_object('period', period, 'ends', ends, 'closes_at', closes_at, 'settled_at', settled_at) order by period desc), '[]') from p),
    'odds', (select coalesce(jsonb_agg(jsonb_build_object('period', o.period, 'kind', o.kind, 'a', o.a, 'line', o.line, 'odds', o.odds) order by o.period, o.pos), '[]')
               from brocoli.bet_future_odds o join p using (period) where o.offered and p.closes_at > now()),
    'bets', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'player', f.player, 'period', f.period, 'kind', f.kind, 'a', f.a, 'line', f.line, 'stake', f.stake,
                'odds', f.odds, 'status', f.status, 'payout', f.payout, 'cash', brocoli._future_cash(f.id), 'created_at', f.created_at) order by f.created_at desc), '[]')
               from brocoli.bet_futures f join p using (period)));
$$;

create or replace function brocoli._bet_balance(p_player text)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bet_futures where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0)
        + coalesce((select sum(case when player = p_player then 100 else -100 end) from brocoli.trials
                     where p_player in (player, accuser) and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;

-- Enganchar las de futuro a lo que ya hay
do $$
declare f text; a text;
begin
  f := pg_get_functiondef('brocoli.bets_state(text,text)'::regprocedure);
  if f not like '%_futures_state%' then
    a := 'from brocoli.bet_powers x order by month desc limit 1));';
    if position(a in f) = 0 then raise exception 'No encuentro el final de bets_state'; end if;
    execute replace(f, a, 'from brocoli.bet_powers x order by month desc limit 1), ''futures'', brocoli._futures_state());');
  end if;
  f := pg_get_functiondef('brocoli._bets_tick()'::regprocedure);
  if f not like '%_futures_tick%' then
    a := '  perform brocoli._bets_open();';
    if position(a in f) = 0 then raise exception 'No encuentro el principio de _bets_tick'; end if;
    -- Si las de futuro fallan, las de la semana siguen
    execute replace(f, a, a || E'\n  begin perform brocoli._futures_tick(); exception when others then raise warning ''apuestas a futuro: %'', sqlerrm; end;');
  end if;
end $$;

-- «brocoins» en lugar de «puntos» en los avisos, los errores y los títulos
do $$
declare g text; f text;
begin
  foreach g in array array['_bets_settle(date)', '_bets_tick()', 'place_bet(text,text,text[],integer)', 'vote_trial(text,text,uuid,boolean)'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    if f ~ '\mpuntos\M' then execute regexp_replace(f, '\mpuntos\M', 'brocoins', 'g'); end if;
  end loop;
  update brocoli.bet_weeks set titles = replace(titles::text, ' puntos', ' brocoins')::jsonb where titles::text like '% puntos%';
end $$;

revoke all on function brocoli._future_stats(date, date), brocoli._futures_odds(text), brocoli._futures_settle(text), brocoli._futures_tick(),
  brocoli._futures_state(), brocoli._future_cash(uuid), brocoli._bet_balance(text), brocoli.place_future(text, text, text, text, text, int, int, numeric),
  brocoli.cancel_future(text, text, uuid), brocoli.cash_future(text, text, uuid, int) from public;
revoke all on function brocoli._future_stats(date, date), brocoli._futures_odds(text), brocoli._futures_settle(text), brocoli._futures_tick(),
  brocoli._futures_state(), brocoli._future_cash(uuid), brocoli._bet_balance(text) from anon, authenticated;
grant execute on function brocoli.place_future(text, text, text, text, text, int, int, numeric), brocoli.cancel_future(text, text, uuid), brocoli.cash_future(text, text, uuid, int) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tienen que salir dos "true"
select to_regclass('brocoli.bet_futures') is not null as futuro,
       pg_get_functiondef('brocoli.bets_state(text,text)'::regprocedure) like '%_futures_state%' as enganchado;


-- =================================================================
--  v25 · Copia de seguridad automática (repositorio team-brocoli-copias)
--  La clave se crea ejecutando migracion-v25-copia-automatica.sql
-- =================================================================
alter table brocoli.push_config add column if not exists backup_key_hash text;

-- Los datos de la copia (los usan la manual y la automática)
create or replace function brocoli._backup_data()
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare t text; rows jsonb; tablas jsonb := '{}'; cond text;
begin
  -- Recorre todas las tablas, también las que se creen más adelante
  for t in select tablename from pg_tables where schemaname = 'brocoli'
              and tablename not in ('sessions', 'login_attempts', 'push_subscriptions', 'push_config') order by tablename loop
    cond := case when t in ('bets', 'bet_porra') then ' where x.week in (select week from brocoli.bet_weeks where closes_at <= now())' else '' end;
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - ''pin_hash''), ''[]'') from brocoli.%I x%s', t, cond) into rows;
    tablas := tablas || jsonb_build_object(t, rows);
  end loop;
  return jsonb_build_object('app', 'Team Brócoli', 'fecha', now(), 'version', 25, 'tablas', tablas);
end;
$$;
revoke all on function brocoli._backup_data() from public, anon, authenticated;

create or replace function brocoli.admin_backup(p_name text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if not exists (select 1 from brocoli.players where name = p_name and is_admin) then raise exception 'Solo el administrador puede hacer esto'; end if;
  return brocoli._backup_data();
end;
$$;
revoke all on function brocoli.admin_backup(text, text) from public;
grant execute on function brocoli.admin_backup(text, text) to anon, authenticated;

create or replace function brocoli.auto_backup(p_key text)
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not exists (select 1 from brocoli.push_config where id = 1 and backup_key_hash is not null
                    and backup_key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'Clave de la copia incorrecta';
  end if;
  return brocoli._backup_data();
end;
$$;
revoke all on function brocoli.auto_backup(text) from public;
grant execute on function brocoli.auto_backup(text) to anon;

notify pgrst, 'reload schema';


-- =================================================================
--  v26 · Segunda revisión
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


-- =================================================================
--  v27 · Museo de las excusas
-- =================================================================
create table if not exists brocoli.excuse_laughs (
  excuse_id  uuid not null references brocoli.excuses(id) on delete cascade,
  player     text not null references brocoli.players(name) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  primary key (excuse_id, player)
);
create index if not exists excuse_laughs_player on brocoli.excuse_laughs (player);
alter table brocoli.excuse_laughs enable row level security;
revoke all on brocoli.excuse_laughs from public, anon, authenticated;
grant select on brocoli.excuse_laughs to anon, authenticated;
drop policy if exists "todos ven las risas" on brocoli.excuse_laughs;
create policy "todos ven las risas" on brocoli.excuse_laughs for select to anon, authenticated using (true);

create or replace function brocoli.laugh_excuse(p_name text, p_pin text, p_id uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare e brocoli.excuses;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into e from brocoli.excuses where id = p_id;
  if not found then raise exception 'Esa excusa ya no existe'; end if;
  if e.player = p_name then raise exception 'No puedes votar tu propia excusa'; end if;
  if e.kind = 'lesion' then raise exception 'Las lesiones no se exponen en el museo'; end if;
  if brocoli._excuse_status(p_id) = 'pending' then raise exception 'Primero tiene que acabar el juicio'; end if;
  if p_on then
    insert into brocoli.excuse_laughs (excuse_id, player) values (p_id, p_name) on conflict do nothing;
  else
    delete from brocoli.excuse_laughs where excuse_id = p_id and player = p_name;
  end if;
end;
$$;
revoke all on function brocoli.laugh_excuse(text, text, uuid, boolean) from public;
grant execute on function brocoli.laugh_excuse(text, text, uuid, boolean) to anon, authenticated;

notify pgrst, 'reload schema';


-- =================================================================
--  v28 · Un solo MVP de la semana en el resumen de los lunes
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

-- =================================================================
--  TEAM BRÓCOLI · migración v29: la tienda de brocoins
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v28 (se puede repetir).
--  Añade una tabla con las compras y una columna en los juicios. No cambia ni borra ningún dato.
--   · Maldades: avatar, mote, titular, cromo, reto, corona, mensaje
--     fijado, escudo y devolución. Una sola maldad a la vez por persona.
--   · Aspectos para el cromo de cada mes: solo cambian el dibujo.
--   · Abre con la temporada, el 4 de enero de 2027.
--   · Lo gastado se resta de los brocoins, pero no cuenta para los
--     títulos de la semana ni para el poder del mes.
--   · Nadie baja de cero: quien pierde una denuncia paga 100 brocoins
--     o los que tenga. En pretemporada, nada.
--   · Si se repite este archivo después de la v30, hay que repetir la v30.
-- =================================================================
create table if not exists brocoli.shop_orders (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on update cascade on delete cascade,  -- quien paga
  kind       text not null check (kind in ('avatar', 'mote', 'titular', 'cromo', 'reto', 'corona', 'fijar', 'escudo', 'aspecto')),
  target     text references brocoli.players(name) on update cascade on delete cascade,           -- quien la sufre
  body       text,                      -- emoji|color, mote, titular, mensaje, reto o aspecto
  price      int  not null check (price >= 0),
  week       date,                      -- titular: semana de la que habla el periódico (sale el lunes siguiente)
  worn       boolean not null default false,  -- aspecto: lo lleva puesto
  back_of    uuid references brocoli.shop_orders(id) on delete cascade,  -- devolución de esta otra
  created_at timestamptz not null default now(),
  ends_at    timestamptz,
  done_at    timestamptz                -- reto: cumplido (lo confirma quien lo mandó)
);
create index if not exists shop_orders_player on brocoli.shop_orders (player);
create index if not exists shop_orders_target on brocoli.shop_orders (target);
create unique index if not exists shop_orders_aspecto on brocoli.shop_orders (player, body) where kind = 'aspecto';
create unique index if not exists shop_orders_puesto  on brocoli.shop_orders (player) where kind = 'aspecto' and worn;
create unique index if not exists shop_orders_devuelta on brocoli.shop_orders (back_of);
alter table brocoli.shop_orders enable row level security;
-- Nadie la lee directamente: solo a través de shop_state (los titulares son secretos hasta el lunes)
revoke all on brocoli.shop_orders from public, anon, authenticated;

-- ---------- Catálogo de aspectos: precio y cuándo se venden ----------
create or replace function brocoli._shop_skins()
returns table (key text, name text, price int, on_sale boolean)
language sql stable security definer set search_path = brocoli
as $$
  with h as (select extract(month from brocoli._bet_today())::int as m, extract(day from brocoli._bet_today())::int as d)
  select v.key, v.name, v.price, case v.key when 'amor' then m = 2 when 'verano' then m between 6 and 8 when 'hallo' then m = 10 and d >= 25 when 'navi' then m = 12 else true end
    from h, (values
      ('hierro', 'Hierro', 150), ('obra', 'En obras', 150), ('ticket', 'Tique de la cena', 200), ('neon', 'Neón', 250), ('pixel', 'Recreativa', 250), ('holo', 'Holográfico', 800),
      ('acta', 'Acta', 400), ('gala', 'Gran gala', 400), ('lingote', 'Lingote', 400), ('noche', 'La noche del 30', 400), ('gema', 'Esmeralda', 500), ('vidriera', 'Vidriera', 500),
      ('amor', 'San Valentín', 300), ('verano', 'Operación bikini', 300), ('hallo', 'Halloween', 300), ('navi', 'Jersey feo', 300)) v(key, name, price);
$$;

-- ---------- El saldo: a lo de siempre se le resta lo gastado, y nunca baja de cero ----------
-- Lo que pagó de verdad quien perdió una denuncia: 100, o lo que tuviera si no llegaba
alter table brocoli.trials add column if not exists fee int check (fee between 0 and 100);

-- Todo lo apuntado hasta ahora, sin las denuncias perdidas que aún no se han cobrado
create or replace function brocoli._bet_raw(p_player text)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bet_futures where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0)
        - coalesce((select sum(price) from brocoli.shop_orders where player = p_player), 0)
        + coalesce((select 200 * count(*) from brocoli.shop_orders where target = p_player and kind = 'reto' and done_at is not null), 0)  -- retos cumplidos
        + coalesce((select sum(case when player = p_player then 100 else -coalesce(fee, 0) end) from brocoli.trials   -- en pretemporada no hay brocoins en juego
                     where p_player in (player, accuser) and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;
create or replace function brocoli._bet_balance(p_player text)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select greatest(0, brocoli._bet_raw(p_player) - 100 * (select count(*) from brocoli.trials
           where accuser = p_player and fee is null and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent'))::int;
$$;

-- Cobra las denuncias perdidas: 100 brocoins, o los que tenga. El acusado se lleva sus 100 igual
create or replace function brocoli._trial_fees()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare r record;
begin
  for r in select id, accuser from brocoli.trials where fee is null and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent' order by created_at loop
    perform 1 from brocoli.players where name = r.accuser for update;   -- que no lo gaste a la vez
    update brocoli.trials set fee = least(100, greatest(0, brocoli._bet_raw(r.accuser))) where id = r.id and fee is null;
  end loop;
end;
$$;
revoke all on function brocoli._bet_raw(text), brocoli._trial_fees() from public, anon, authenticated;

-- Cuatro retoques en lo que ya había. Se pueden repetir
do $$
declare f text; g text;
begin
  -- 1. Las denuncias se cobran solas, cada 15 minutos, junto a las apuestas. Si algo falla aquí, las apuestas siguen igual
  f := pg_get_functiondef('brocoli._bets_tick()'::regprocedure);
  if f not like '%_trial_fees%' then
    g := replace(f, 'begin perform brocoli._futures_tick();', E'begin perform brocoli._trial_fees(); exception when others then raise warning ''denuncias: %'', sqlerrm; end;\n  begin perform brocoli._futures_tick();');
    if g = f then raise exception 'No encuentro el principio de _bets_tick. ¿Está ejecutada la v26?'; end if;
    execute g;
  end if;
  -- 2. Con la temporada terminada no se abren más semanas de apuestas
  f := pg_get_functiondef('brocoli._bets_open()'::regprocedure);
  if f not like '%_season_end%' then
    g := replace(f, 'if mon < brocoli._season_start() then return; end if;', 'if mon < brocoli._season_start() or mon > brocoli._season_end() then return; end if;');
    if g = f then raise exception 'No encuentro el principio de _bets_open. ¿Está ejecutada la v26?'; end if;
    execute g;
  end if;
  -- 3. El aviso del juicio no promete 100 brocoins a quien no los va a pagar
  f := pg_get_functiondef('brocoli.vote_trial(text,text,uuid,boolean)'::regprocedure);
  if f not like '%_season_start%' then
    g := replace(f, 'then t.accuser || '' le paga 100 brocoins.''', 'then case when t.day < brocoli._season_start() then ''El entreno cuenta.'' else ''El entreno cuenta y el acusado se lleva 100 brocoins.'' end');
    if g = f then raise exception 'No encuentro el aviso en vote_trial. ¿Está ejecutada la v26?'; end if;
    execute g;
  end if;
  -- 4. Lo de antes de la temporada no cuenta para El Fantasma
  f := pg_get_functiondef('brocoli._future_stats(date,date)'::regprocedure);
  if f not like '%x.day >= brocoli._season_start()%' then
    g := replace(replace(f, 'x.player = p.nm and x.day <= p_to', 'x.player = p.nm and x.day >= brocoli._season_start() and x.day <= p_to'), 'e.player = p.nm and e.day <= p_to', 'e.player = p.nm and e.day >= brocoli._season_start() and e.day <= p_to');
    if g = f then raise exception 'No encuentro las rajadas en _future_stats. ¿Está ejecutada la v24?'; end if;
    execute g;
  end if;
end $$;

-- ---------- Lo que ve cada uno ----------
create or replace function brocoli.shop_state(p_name text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare d0 date := brocoli._first_open_day();
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  return jsonb_build_object(
    'open', brocoli._bet_today() >= brocoli._season_start(),
    'balance', brocoli._bet_balance(p_name),
    -- Maldades de los últimos 15 días, y los titulares ya publicados (o los míos)
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'player', o.player, 'kind', o.kind, 'target', o.target, 'body', o.body,
                 'week', o.week, 'back_of', o.back_of, 'created_at', o.created_at, 'ends_at', o.ends_at, 'done_at', o.done_at) order by o.created_at desc), '[]')
                 from brocoli.shop_orders o
                where (o.kind not in ('titular', 'aspecto') and o.created_at > now() - interval '15 days')
                   or (o.kind = 'titular' and (o.player = p_name or o.week + 7 <= d0))),
    -- Aspectos: los míos y el que lleva puesto cada uno
    'skins', (select coalesce(jsonb_agg(jsonb_build_object('player', o.player, 'skin', o.body, 'worn', o.worn) order by o.created_at), '[]')
                from brocoli.shop_orders o where o.kind = 'aspecto' and (o.worn or o.player = p_name)));
end;
$$;

-- ---------- Comprar ----------
create or replace function brocoli.shop_buy(p_name text, p_pin text, p_kind text, p_target text default null, p_body text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  txt   text := trim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  d0    date := brocoli._first_open_day();
  wk    date := date_trunc('week', d0)::date;
  cost  int; dur interval; k text := p_kind; back uuid; old brocoli.shop_orders; sk record; until timestamptz; who text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if brocoli._bet_today() < brocoli._season_start() then raise exception 'La tienda abre el 4 de enero'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-shop'));          -- una compra cada vez: que no caigan dos maldades a la vez
  perform 1 from brocoli.players where name = p_name for update;    -- ni se gaste dos veces el saldo (igual que al apostar)

  if p_kind = 'devolver' then
    -- La última que me han hecho, hasta 7 días después, y solo una vez
    select o.* into old from brocoli.shop_orders o
     where o.target = p_name and o.kind in ('avatar', 'mote', 'cromo', 'titular', 'reto')
       and (o.kind <> 'reto' or (o.done_at is null and o.ends_at + interval '3 days' > now()))
       and case when o.kind = 'titular' then o.week + 7 <= d0 and o.week + 14 > d0 else o.created_at > now() - interval '7 days' end
     order by case when o.kind = 'titular' then (o.week + 7)::timestamp at time zone 'Europe/Madrid' else o.created_at end desc limit 1;
    if not found then raise exception 'No tienes ninguna maldad que devolver'; end if;
    if old.back_of is not null then raise exception 'Esa ya era una devolución: aquí se acaba'; end if;
    if exists (select 1 from brocoli.shop_orders where back_of = old.id) then raise exception 'Esa ya la has devuelto'; end if;
    if old.kind = 'reto' and old.ends_at <= now() then raise exception 'Se te ha pasado el plazo: ya no puedes devolverlo'; end if;
    k := old.kind; p_target := old.player; txt := old.body; back := old.id;
  end if;

  cost := case when p_kind = 'devolver' then 350 else case k when 'avatar' then 300 when 'mote' then 250 when 'titular' then 200 when 'cromo' then 200 when 'reto' then 200
                 when 'corona' then 200 when 'fijar' then 150 when 'escudo' then 150 end end;
  dur  := case k when 'avatar' then interval '24 hours' when 'mote' then interval '3 days' when 'reto' then interval '3 days' when 'cromo' then interval '7 days'
                 when 'corona' then interval '24 hours' when 'fijar' then interval '24 hours' when 'escudo' then interval '7 days' end;

  if k = 'aspecto' then
    select * into sk from brocoli._shop_skins() s where s.key = txt;
    if not found then raise exception 'Ese aspecto no existe'; end if;
    if exists (select 1 from brocoli.shop_orders where player = p_name and kind = 'aspecto' and body = txt) then raise exception 'Ese aspecto ya es tuyo'; end if;
    if not sk.on_sale then raise exception 'Ahora no está a la venta'; end if;
    cost := sk.price; p_target := null;
  elsif cost is null then
    raise exception 'Eso no está en la tienda';
  elsif k in ('avatar', 'mote', 'titular', 'cromo', 'reto') then
    if p_target is null or not exists (select 1 from brocoli.players where name = p_target) then raise exception 'Elige a quién'; end if;
    if p_target = p_name then raise exception 'A ti mismo no'; end if;
    select max(ends_at) into until from brocoli.shop_orders where target = p_target and kind = 'escudo' and ends_at > now();
    if until is not null then raise exception '% tiene un escudo hasta el %', p_target, to_char(until at time zone 'Europe/Madrid', 'DD/MM a las HH24:MI'); end if;
    if k = 'titular' then
      if wk > brocoli._season_end() then raise exception 'La temporada se ha acabado: ya no hay más portadas'; end if;
      if exists (select 1 from brocoli.shop_orders where target = p_target and kind = 'titular' and week = wk) then raise exception 'Alguien se te ha adelantado: ya hay un titular sobre % para el lunes', p_target; end if;
      if char_length(txt) not between 5 and 70 then raise exception 'El titular tiene que tener entre 5 y 70 letras'; end if;
    else
      select max(ends_at) into until from brocoli.shop_orders where target = p_target and kind in ('avatar', 'mote', 'cromo') and ends_at > now();
      if until is not null then raise exception '% ya tiene una maldad encima hasta el %', p_target, to_char(until at time zone 'Europe/Madrid', 'DD/MM a las HH24:MI'); end if;
      if exists (select 1 from brocoli.shop_orders o where o.target = p_target and o.kind = 'reto' and o.done_at is null and o.ends_at + interval '3 days' > now()
                    and not exists (select 1 from brocoli.shop_orders d where d.back_of = o.id)) then
        raise exception '% ya tiene un reto encima', p_target;
      end if;
      if k = 'reto' and char_length(txt) not between 5 and 100 then raise exception 'El reto tiene que tener entre 5 y 100 letras'; end if;
    end if;
    if k = 'avatar' and (txt !~ '^[^|]{1,12}\|#[0-9a-fA-F]{6}$' or split_part(txt, '|', 1) ~ '[[:alnum:][:space:]<>"''&]') then raise exception 'Elige un emoji y un color'; end if;
    if k = 'mote' then
      if char_length(txt) not between 2 and 20 then raise exception 'El mote tiene que tener entre 2 y 20 letras'; end if;
      if exists (select 1 from brocoli.bet_powers where kind = 'mote' and loser = p_target and used_at > now() - interval '7 days') then
        raise exception '% ya lleva el mote del poder del mes', p_target;
      end if;
    end if;
    if k = 'cromo' and txt <> 'tara' and not exists (select 1 from brocoli._shop_skins() s where s.key = txt) then raise exception 'Elige un cromo'; end if;
  else
    p_target := p_name;
    if k = 'fijar' then
      if char_length(txt) not between 2 and 140 then raise exception 'El mensaje tiene que tener entre 2 y 140 letras'; end if;
      if txt ~ '^(📋 Resumen|🎰 Apuestas|🛋️ Toque para|👑 Poder del mes|👑 Sentencia para|😈 Maldad|😈 Reto)' then raise exception 'Ese encabezado es solo para los mensajes automáticos'; end if;
      select player, ends_at into who, until from brocoli.shop_orders where kind = 'fijar' and ends_at > now() order by ends_at desc limit 1;
      if until is not null then raise exception 'El hueco es de % hasta el %', who, to_char(until at time zone 'Europe/Madrid', 'DD/MM a las HH24:MI'); end if;
    else
      txt := null;
      if exists (select 1 from brocoli.shop_orders where player = p_name and kind = k and ends_at > now()) then raise exception 'Ya tienes uno en marcha'; end if;
    end if;
  end if;

  if cost > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;

  if k = 'aspecto' then update brocoli.shop_orders set worn = false where player = p_name and kind = 'aspecto' and worn; end if;  -- lo nuevo se estrena puesto
  if back is not null then update brocoli.shop_orders set ends_at = least(ends_at, now()) where id = back and ends_at is not null; end if;  -- la mía se acaba
  insert into brocoli.shop_orders (player, kind, target, body, price, week, worn, back_of, ends_at)
  values (p_name, k, p_target, txt, cost, case when k = 'titular' then wk end, k = 'aspecto', back, now() + dur);

  -- Se cuenta en el chat, menos los titulares (sorpresa hasta el lunes) y lo que es para uno mismo
  if k = 'fijar' then
    insert into brocoli.messages (player, body) values (p_name, txt);
  elsif k = 'reto' then
    insert into brocoli.messages (player, body) values (p_name, case when back is null then '😈 Reto para ' else '😈 Reto devuelto a ' end || p_target || ': «' || txt
      || '». Tiene 3 días. Si lo cumple, se lleva 200 brocoins. Si no, será un Gallina');
  elsif k in ('avatar', 'mote', 'cromo') then
    insert into brocoli.messages (player, body) values (p_name, case when back is null then '😈 Maldad: ' else '😈 Maldad devuelta: ' end ||
      case k when 'avatar' then p_target || ' lleva este avatar durante 24 horas: ' || split_part(txt, '|', 1)
             when 'mote' then 'durante 3 días, ' || p_target || ' se llama «' || txt || '»'
             else 'durante una semana, el cromo de ' || p_target || ' es «' || case when txt = 'tara' then 'Defectuoso' else (select s.name from brocoli._shop_skins() s where s.key = txt) end || '»' end);
  end if;
end;
$$;

-- ---------- Reto cumplido: lo confirma quien lo mandó y el otro cobra ----------
-- Vale hasta 3 días después del plazo, por si lo hizo a tiempo y se tarda en confirmar
create or replace function brocoli.shop_done(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare o brocoli.shop_orders;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-shop'));
  select * into o from brocoli.shop_orders where id = p_id and kind = 'reto' and player = p_name;
  if not found then raise exception 'Solo lo confirma quien mandó el reto'; end if;
  if o.done_at is not null then raise exception 'Ese reto ya está cumplido'; end if;
  if o.ends_at + interval '3 days' <= now() or exists (select 1 from brocoli.shop_orders where back_of = o.id) then raise exception 'Ese reto ya se ha acabado'; end if;
  update brocoli.shop_orders set done_at = now() where id = o.id;
  insert into brocoli.messages (player, body) values (p_name, '😈 Reto cumplido: ' || o.target || ' se lleva 200 brocoins por «' || o.body || '»');
end;
$$;

-- ---------- Ponerse o quitarse un aspecto (null = el de siempre) ----------
create or replace function brocoli.shop_wear(p_name text, p_pin text, p_skin text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.players where name = p_name for update;
  if p_skin is not null and not exists (select 1 from brocoli.shop_orders where player = p_name and kind = 'aspecto' and body = p_skin) then raise exception 'Ese aspecto no es tuyo'; end if;
  update brocoli.shop_orders set worn = false where player = p_name and kind = 'aspecto' and worn;
  update brocoli.shop_orders set worn = true  where player = p_name and kind = 'aspecto' and body = p_skin;
end;
$$;

revoke all on function brocoli._shop_skins(), brocoli._bet_balance(text), brocoli.shop_state(text, text), brocoli.shop_buy(text, text, text, text, text), brocoli.shop_wear(text, text, text), brocoli.shop_done(text, text, uuid) from public, anon, authenticated;
grant execute on function brocoli.shop_state(text, text), brocoli.shop_buy(text, text, text, text, text), brocoli.shop_wear(text, text, text), brocoli.shop_done(text, text, uuid) to anon, authenticated;

-- ---------- Nadie puede escribir un mensaje que parezca una maldad ----------
create or replace function brocoli.send_message(p_name text, p_pin text, p_body text, p_photo_path text default null, p_reply_to bigint default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and p_photo_path is null then raise exception 'Mensaje vacío'; end if;
  if btrim(coalesce(p_body, '')) ~ '^(📋 Resumen|🎰 Apuestas|🛋️ Toque para|👑 Poder del mes|👑 Sentencia para|😈 Maldad|😈 Reto)' then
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

-- ---------- La copia de seguridad no destapa los titulares pendientes ----------
create or replace function brocoli._backup_data()
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare t text; rows jsonb; tablas jsonb := '{}'; cond text;
begin
  -- Recorre todas las tablas, también las que se creen más adelante
  for t in select tablename from pg_tables where schemaname = 'brocoli'
              and tablename not in ('sessions', 'login_attempts', 'push_subscriptions', 'push_config') order by tablename loop
    cond := case when t in ('bets', 'bet_porra') then ' where x.week in (select week from brocoli.bet_weeks where closes_at <= now())'
                 when t = 'shop_orders' then ' where x.week is null or x.week + 7 <= brocoli._first_open_day()' else '' end;
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - ''pin_hash''), ''[]'') from brocoli.%I x%s', t, cond) into rows;
    tablas := tablas || jsonb_build_object(t, rows);
  end loop;
  return jsonb_build_object('app', 'Team Brócoli', 'fecha', now(), 'version', 29, 'tablas', tablas);
end;
$$;
revoke all on function brocoli._backup_data() from public, anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.shop_orders') is not null and to_regprocedure('brocoli.shop_buy(text,text,text,text,text)') is not null
   and (select count(*) from brocoli._shop_skins()) = 16 as tienda;


-- =================================================================
--  TEAM BRÓCOLI · migración v30: duelos y semana loca
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v29 (se puede repetir).
--  Añade tres tablas. No cambia ni borra ningún dato.
--   · Duelos: uno reta a otro y gana quien entrene más días esa semana.
--     Se juegan brocoins (se apartan al retar y al aceptar) o lo que escriban.
--   · Semana loca: cada 2, 3 o 4 semanas, por sorteo. Secreta hasta ese lunes a las 9:00.
--   · Se pagan solas el martes siguiente desde las 12:00, sin juicios ni
--     recursos pendientes de esa semana, igual que las apuestas.
--   · Abren con la temporada, el 4 de enero de 2027. No cuentan para los
--     títulos ni para el poder del mes.
-- =================================================================
create table if not exists brocoli.duels (
  id          uuid primary key default gen_random_uuid(),
  player      text not null references brocoli.players(name) on update cascade on delete cascade,  -- quien reta
  rival       text not null references brocoli.players(name) on update cascade on delete cascade,
  week        date not null,                       -- lunes de la semana que se juega
  stake       int  check (stake between 10 and 500),
  prize       text,                                -- lo que se juegan si no son brocoins
  status      text not null default 'sent' check (status in ('sent', 'on', 'no', 'out', 'won', 'tie', 'void')),
  winner      text references brocoli.players(name) on update cascade on delete cascade,
  n1          int,                                 -- días de quien reta
  n2          int,                                 -- días del rival
  created_at  timestamptz not null default now(),
  answered_at timestamptz,
  settled_at  timestamptz,
  paid_at     timestamptz,                         -- solo si no eran brocoins: lo marca quien ganó
  check (player <> rival),
  check ((stake is null) <> (prize is null))
);
-- Un duelo por pareja y semana (los rechazados y los que nadie contestó no cuentan)
create unique index if not exists duels_pareja on brocoli.duels (week, least(player, rival), greatest(player, rival)) where status not in ('no', 'out');
create index if not exists duels_player on brocoli.duels (player);
create index if not exists duels_rival  on brocoli.duels (rival);

create table if not exists brocoli.crazy_weeks (
  week         date primary key,                   -- lunes
  rule         text not null,
  announced_at timestamptz,                        -- vacío: todavía es secreta
  settled_at   timestamptz
);
create table if not exists brocoli.crazy_pays (
  week   date not null references brocoli.crazy_weeks(week) on delete cascade,
  player text not null references brocoli.players(name) on update cascade on delete cascade,
  amount int  not null check (amount > 0),
  primary key (week, player)
);
create index if not exists crazy_pays_player on brocoli.crazy_pays (player);
alter table brocoli.duels       enable row level security;
alter table brocoli.crazy_weeks enable row level security;
alter table brocoli.crazy_pays  enable row level security;
-- Nadie las lee directamente: solo a través de shop_state
revoke all on brocoli.duels, brocoli.crazy_weeks, brocoli.crazy_pays from public, anon, authenticated;

-- ---------- Las reglas de la semana loca (también están en js/crazy.js: cambiar en los dos sitios) ----------
create or replace function brocoli._crazy_rules()
returns table (key text, name text, txt text, pay int)
language sql immutable set search_path = brocoli
as $$
  values ('madrugon', 'El madrugón',             'Cada entreno subido antes de las 9:00 de la mañana da 75 brocoins', 75),
         ('finde',    'Finde de penitencia',     'Cada entreno del sábado o del domingo da 75 brocoins', 75),
         ('pareja',   'Mejor acompañado',        'Cada día que entrenes con otro del grupo te da 75 brocoins. Hay que etiquetarse y subirlo los dos', 75),
         ('todos',    'Todos o ninguno',         'Si cumplís todos la semana, 200 brocoins para cada uno. Si falla uno, nada', 200),
         ('extra',    'Horas extra',             'A partir del cuarto entreno, cada uno da 100 brocoins', 100),
         ('seguidos', 'Tres del tirón',          'Entrenar tres días seguidos da 200 brocoins. Solo se cobra una vez', 200);
$$;

-- Lo que se lleva cada uno con una regla en una semana
create or replace function brocoli._crazy_calc(p_rule text, p_week date)
returns table (name text, amount int)
language sql stable security definer set search_path = brocoli
as $$
  with v as (select distinct c.player, c.day, (c.created_at at time zone 'Europe/Madrid') as at from brocoli.valid_checkins c where c.day between p_week and p_week + 6),
  j as (  -- días juntos: uno etiqueta al otro y los dos lo han subido
    select a.player as x, m.player as y, a.day from brocoli.valid_checkins a join brocoli.checkin_mates m on m.checkin_id = a.id
      join brocoli.valid_checkins b on b.player = m.player and b.day = a.day where a.day between p_week and p_week + 6 and a.player <> m.player)
  select p.name, (r.pay * case p_rule
      when 'madrugon' then (select count(*) from v where v.player = p.name and v.at::date = v.day and extract(hour from v.at) < 9)
      when 'finde'    then (select count(*) from v where v.player = p.name and v.day >= p_week + 5)
      when 'pareja'   then (select count(distinct j.day) from j where p.name in (j.x, j.y))
      when 'todos'    then case when exists (select 1 from v) and not exists (select 1 from brocoli._future_stats(p_week, p_week + 6) f where f.miss > 0) then 1 else 0 end
      when 'extra'    then greatest(0, (select count(*) from v where v.player = p.name) - 3)
      when 'seguidos' then case when exists (select 1 from v a join v b on b.player = a.player and b.day = a.day + 1 join v c on c.player = a.player and c.day = a.day + 2 where a.player = p.name) then 1 else 0 end
    end)::int
    from brocoli.players p join brocoli._crazy_rules() r on r.key = p_rule;
$$;

-- ---------- El saldo: con lo que hay en duelos y lo ganado en la semana loca ----------
create or replace function brocoli._bet_raw(p_player text)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bet_futures where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0)
        - coalesce((select sum(price) from brocoli.shop_orders where player = p_player), 0)
        + coalesce((select 200 * count(*) from brocoli.shop_orders where target = p_player and kind = 'reto' and done_at is not null), 0)  -- retos cumplidos
        + coalesce((select sum(case when d.status = 'on' or (d.status = 'sent' and d.player = p_player) then -d.stake      -- apartados
                                    when d.status = 'won' then case when d.winner = p_player then d.stake else -d.stake end else 0 end)
                      from brocoli.duels d where p_player in (d.player, d.rival) and d.stake is not null), 0)
        + coalesce((select sum(amount) from brocoli.crazy_pays where player = p_player), 0)
        + coalesce((select sum(case when player = p_player then 100 else -coalesce(fee, 0) end) from brocoli.trials
                     where p_player in (player, accuser) and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;

-- ---------- Retar ----------
-- De lunes a martes, para esta semana; de miércoles a domingo, para la que viene
create or replace function brocoli.duel_new(p_name text, p_pin text, p_rival text, p_stake int default null, p_prize text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := brocoli._bet_today();
  mon   date := date_trunc('week', today)::date;
  wk    date := case when extract(isodow from today) <= 2 then mon else mon + 7 end;
  txt   text := nullif(trim(regexp_replace(coalesce(p_prize, ''), '\s+', ' ', 'g')), '');
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if today < brocoli._season_start() then raise exception 'Los duelos abren el 4 de enero'; end if;
  if wk > brocoli._season_end() then raise exception 'La temporada se acaba: ya no hay más duelos'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  perform 1 from brocoli.players where name = p_name for update;   -- no gastar dos veces el saldo (igual que al apostar)
  if p_rival is null or not exists (select 1 from brocoli.players where name = p_rival) then raise exception 'Elige a quién'; end if;
  if p_rival = p_name then raise exception 'No puedes retarte a ti mismo'; end if;
  if (p_stake is null) = (txt is null) then raise exception 'Elige qué os jugáis: brocoins u otra cosa'; end if;
  if p_stake is not null then
    if p_stake < 10 or p_stake > 500 then raise exception 'De 10 a 500 brocoins'; end if;
    if p_stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;
  elsif char_length(txt) not between 3 and 80 then raise exception 'Lo que os jugáis tiene que tener entre 3 y 80 letras'; end if;
  if exists (select 1 from brocoli.duels where week = wk and status not in ('no', 'out') and least(player, rival) = least(p_name, p_rival) and greatest(player, rival) = greatest(p_name, p_rival)) then
    raise exception 'Ya tenéis un duelo para esa semana';
  end if;
  insert into brocoli.duels (player, rival, week, stake, prize) values (p_name, p_rival, wk, p_stake, txt);
  insert into brocoli.messages (player, body) values (p_name, '⚔️ Duelo para ' || p_rival || ': a ver quién entrena más días ' || case when wk = mon then 'esta semana' else 'la semana que viene' end
    || '. Nos jugamos ' || coalesce(p_stake || ' brocoins', '«' || txt || '»'));
end;
$$;

-- ---------- Aceptar o rechazar: hasta el martes a las 23:59 de esa semana ----------
create or replace function brocoli.duel_answer(p_name text, p_pin text, p_id uuid, p_ok boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare d brocoli.duels;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  perform 1 from brocoli.players where name = p_name for update;
  select * into d from brocoli.duels where id = p_id and rival = p_name;
  if not found then raise exception 'Ese duelo ya no existe'; end if;
  if d.status <> 'sent' then raise exception 'Ese duelo ya está contestado'; end if;
  if brocoli._bet_today() > d.week + 1 then raise exception 'Se ha pasado el plazo: era hasta el martes'; end if;
  if p_ok and d.stake is not null and d.stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;
  update brocoli.duels set status = case when p_ok then 'on' else 'no' end, answered_at = now() where id = d.id;
  insert into brocoli.messages (player, body) values (p_name, case when p_ok then '⚔️ Duelo aceptado: ' || d.player || ', prepárate. Nos jugamos ' || coalesce(d.stake || ' brocoins', '«' || d.prize || '»')
    else '⚔️ Duelo rechazado: hoy no, ' || d.player end);
end;
$$;

-- ---------- Retirarlo, mientras no contesten ----------
create or replace function brocoli.duel_cancel(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare r text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  delete from brocoli.duels where id = p_id and player = p_name and status = 'sent' returning rival into r;
  if r is null then raise exception 'Ya no se puede retirar'; end if;
  insert into brocoli.messages (player, body) values (p_name, '⚔️ Duelo retirado: ' || r || ', me lo he pensado mejor');
end;
$$;

-- ---------- Pagado (si no eran brocoins): lo marca quien ganó ----------
create or replace function brocoli.duel_paid(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  update brocoli.duels set paid_at = now() where id = p_id and winner = p_name and status = 'won' and prize is not null and paid_at is null;
  if not found then raise exception 'Solo lo marca quien ganó, y una vez'; end if;
end;
$$;

-- ---------- ¿Está cerrada del todo una semana? Sin juicios ni recursos posibles, igual que en las apuestas ----------
create or replace function brocoli._week_ready(p_week date)
returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select not exists (select 1 from brocoli.excuse_days e where e.day between p_week and p_week + 6 and brocoli._excuse_status(e.id) = 'pending')
     and not exists (select 1 from brocoli.trials t where t.day between p_week and p_week + 6 and brocoli._trial_status(t.id) = 'pending')
     and not exists (select 1 from brocoli.excuses x where x.day <= p_week + 6 and coalesce(x.day_end, x.day) >= p_week and x.appeal_at is null
                        and x.created_at > now() - interval '96 hours' and brocoli._excuse_status(x.id) = 'rejected')
     and not exists (select 1 from brocoli.trials t where t.day between p_week and p_week + 6 and t.appeal_at is null
                        and t.created_at > now() - interval '96 hours' and brocoli._trial_status(t.id) = 'guilty');
$$;
create or replace function brocoli._week_label(p_week date)
returns text
language sql immutable set search_path = brocoli
as $$ select to_char(p_week, case when extract(month from p_week) <> extract(month from p_week + 6) then 'FMDD/MM' else 'FMDD' end) || '–' || to_char(p_week + 6, 'FMDD/MM') $$;

-- ---------- Pagar los duelos de una semana ----------
create or replace function brocoli._duels_settle(p_week date)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare msg text;
begin
  update brocoli.duels d set n1 = (select count(distinct c.day) from brocoli.valid_checkins c where c.player = d.player and c.day between p_week and p_week + 6),
                             n2 = (select count(distinct c.day) from brocoli.valid_checkins c where c.player = d.rival  and c.day between p_week and p_week + 6)
   where d.week = p_week and d.status = 'on';
  -- De vacaciones o lesionado 3 días o más: no hay duelo, igual que en las apuestas
  update brocoli.duels d set settled_at = now(),
         status = case when a.away then 'void' when d.n1 = d.n2 then 'tie' else 'won' end,
         winner = case when a.away or d.n1 = d.n2 then null when d.n1 > d.n2 then d.player else d.rival end
    from (select y.id, exists (select 1 from brocoli.excuses x where x.player in (y.player, y.rival) and x.day_end is not null and brocoli._excuse_status(x.id) <> 'rejected'
                                  and least(x.day_end, p_week + 6) - greatest(x.day, p_week) >= 2) as away
            from brocoli.duels y where y.week = p_week and y.status = 'on') a
   where d.id = a.id;
  select string_agg(E'\n' || d.player || ' ' || d.n1 || ' – ' || d.n2 || ' ' || d.rival || ': ' ||
           case d.status when 'void' then 'anulado, había alguien de baja' when 'tie' then 'empate, no paga nadie'
                else d.winner || ' gana ' || coalesce(d.stake || ' brocoins', '«' || d.prize || '»') end, '' order by d.created_at)
    into msg from brocoli.duels d where d.week = p_week and d.settled_at = now();
  if msg is not null then
    insert into brocoli.messages (player, body) select name, left('⚔️ Duelos ' || brocoli._week_label(p_week) || msg, 500) from brocoli.players order by pos nulls last, created_at, name limit 1;
  end if;
end;
$$;

-- ---------- Cada 15 minutos, junto a las apuestas ----------
create or replace function brocoli._duels_tick()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  local timestamp := now() at time zone 'Europe/Madrid'; today date := local::date; h int := extract(hour from local); s0 date := brocoli._season_start(); base date;
  r record; msg text;
begin
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  -- Los que nadie contestó: se devuelve lo apartado
  update brocoli.duels set status = 'out' where status = 'sent' and week + 1 < today;
  if h between 12 and 22 then
    for r in select distinct week from brocoli.duels where status = 'on' and week + 8 <= today order by week loop
      if brocoli._week_ready(r.week) then perform brocoli._duels_settle(r.week); end if;
    end loop;
  end if;

  -- Semana loca: la siguiente cae 2, 3 o 4 semanas después de la última, por sorteo (la primera de la temporada, no).
  -- La regla, entre las que menos han salido: las nuevas van antes, y nunca una de las dos últimas
  if today between s0 and brocoli._season_end() then
    delete from brocoli.crazy_weeks where announced_at is null and week + 2 < today;    -- no se pudo anunciar a tiempo: se sortea otra
    if not exists (select 1 from brocoli.crazy_weeks where announced_at is null) then
      select greatest(coalesce(max(week), s0 - 7), date_trunc('week', today)::date - 14) into base from brocoli.crazy_weeks;
      insert into brocoli.crazy_weeks (week, rule)
      select w.d, k.key
        from (select base + 7 * g as d from generate_series(2, 4) g where base + 7 * g >= today and base + 7 * g + 6 <= brocoli._season_end() order by random() limit 1) w,
             (select c.key from brocoli._crazy_rules() c where c.key not in (select rule from brocoli.crazy_weeks order by week desc limit 2)
               order by (select count(*) from brocoli.crazy_weeks x where x.rule = c.key), random() limit 1) k;
    end if;
  end if;
  if h between 9 and 21 then
    for r in select c.week, u.name, u.txt from brocoli.crazy_weeks c join brocoli._crazy_rules() u on u.key = c.rule where c.announced_at is null and today between c.week and c.week + 2 loop
      update brocoli.crazy_weeks set announced_at = now() where week = r.week;
      insert into brocoli.messages (player, body) select name, '🎲 Semana loca: ' || r.name || E'\n' || r.txt || '. Vale hasta el domingo.' from brocoli.players order by pos nulls last, created_at, name limit 1;
    end loop;
  end if;
  if h between 12 and 22 then
    for r in select c.week, c.rule, u.name from brocoli.crazy_weeks c join brocoli._crazy_rules() u on u.key = c.rule where c.announced_at is not null and c.settled_at is null and c.week + 8 <= today order by c.week loop
      if brocoli._week_ready(r.week) then
        insert into brocoli.crazy_pays (week, player, amount) select r.week, c.name, c.amount from brocoli._crazy_calc(r.rule, r.week) c where c.amount > 0 on conflict do nothing;
        update brocoli.crazy_weeks set settled_at = now() where week = r.week;
        select string_agg(player || ' ' || amount, ', ' order by amount desc, player) into msg from brocoli.crazy_pays where week = r.week;
        insert into brocoli.messages (player, body)
        select name, left('🎲 Semana loca pagada: ' || r.name || E'\n' || coalesce('Se llevan brocoins: ' || msg, 'No ha cobrado nadie. Ni un brocoin'), 500) from brocoli.players order by pos nulls last, created_at, name limit 1;
      end if;
    end loop;
  end if;
end;
$$;

-- Se engancha a la tarea de las apuestas. Si algo falla aquí, las apuestas siguen igual
do $$
declare f text := pg_get_functiondef('brocoli._bets_tick()'::regprocedure); a text := 'begin perform brocoli._futures_tick();';
begin
  if f not like '%_duels_tick%' then
    if position(a in f) = 0 then raise exception 'No encuentro el principio de _bets_tick. ¿Está ejecutada la v26?'; end if;
    execute replace(f, a, E'begin perform brocoli._duels_tick(); exception when others then raise warning ''duelos: %'', sqlerrm; end;\n  ' || a);
  end if;
end $$;

-- ---------- Lo que ve cada uno: lo de la tienda, más los duelos y la semana loca ----------
create or replace function brocoli._duels_state()
returns jsonb
language sql stable security definer set search_path = brocoli
as $$
  select jsonb_build_object(
    'duels', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'player', player, 'rival', rival, 'week', week, 'stake', stake, 'prize', prize, 'status', status, 'winner', winner,
                'n1', n1, 'n2', n2, 'created_at', created_at, 'paid_at', paid_at) order by created_at desc), '[]')
                from brocoli.duels where week > brocoli._bet_today() - 35 or (status = 'won' and prize is not null and paid_at is null)),
    'crazy', (select coalesce(jsonb_agg(jsonb_build_object('week', c.week, 'rule', c.rule, 'settled_at', c.settled_at,
                'pays', (select coalesce(jsonb_object_agg(p.player, p.amount), '{}') from brocoli.crazy_pays p where p.week = c.week)) order by c.week desc), '[]')
                from brocoli.crazy_weeks c where c.announced_at is not null));
$$;
do $$
declare f text := pg_get_functiondef('brocoli.shop_state(text,text)'::regprocedure); g text;
begin
  if f not like '%_duels_state%' then
    g := replace(f, 'return jsonb_build_object(', 'return brocoli._duels_state() || jsonb_build_object(');
    if g = f then raise exception 'No encuentro shop_state. ¿Está ejecutada la v29?'; end if;
    execute g;
  end if;
  -- Nadie puede escribir un mensaje que parezca de un duelo o de la semana loca
  foreach g in array array['shop_buy(text,text,text,text,text)', 'send_message(text,text,text,text,bigint)'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    if f like '%⚔️ Duelo%' then continue; end if;
    if position('|😈 Reto)' in f) = 0 then raise exception 'No encuentro los encabezados en %', g; end if;
    execute replace(f, '|😈 Reto)', '|😈 Reto|⚔️ Duelo|🎲 Semana loca)');
  end loop;
  -- La copia de seguridad no destapa la semana loca que aún es secreta
  f := pg_get_functiondef('brocoli._backup_data()'::regprocedure);
  if f not like '%crazy_weeks%' then
    g := replace(replace(f, 'when t = ''shop_orders''', 'when t = ''crazy_weeks'' then '' where x.announced_at is not null'' when t = ''shop_orders'''), '''version'', 29', '''version'', 30');
    if g = f then raise exception 'No encuentro _backup_data. ¿Está ejecutada la v29?'; end if;
    execute g;
  end if;
end $$;

-- ---------- Avisos y recuento de mensajes: los automáticos no son de nadie ----------
create or replace view brocoli.message_counts with (security_invoker = true) as
  select player, count(*)::int as n from brocoli.messages
   where body is null or (body not like '📋 Resumen%' and body not like '🎰 Apuestas%' and body not like '⚔️ Duelos%' and body not like '🎲 Semana loca%')
   group by player;
grant select on brocoli.message_counts to anon, authenticated;

create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  if txt ~ '^(📋 Resumen|🎰 Apuestas|⚔️ Duelos|🎲 Semana loca)' then
    perform brocoli._push('chat',
      array(select name from brocoli.players),
      case when txt like '📋%' then '📋 Resumen de la semana' when txt like '🎰%' then '🎰 Apuestas pagadas' when txt like '🎲%' then split_part(txt, E'\n', 1) else '⚔️ Duelos terminados' end,
      coalesce(nullif(split_part(txt, E'\n', 2), ''), 'Ya está el resumen en el chat'),
      case when txt like '📋%' then './?go=chat' when txt like '🎰%' then './?go=bets' when txt like '🎲%' then './?go=crazy' else './?go=duels' end);
    return new;
  end if;
  perform brocoli._push('chat',
    array(select name from brocoli.players where name <> new.player),
    'Pelo Brócoli de ' || new.player || ':',
    case when txt = '' then '📷 Foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    case when txt like '⚔️ Duelo%' then './?go=duels' else './?go=chat' end);
  return new;
end;
$$;

revoke all on function brocoli._crazy_rules(), brocoli._crazy_calc(text, date), brocoli._bet_raw(text), brocoli._week_ready(date), brocoli._week_label(date), brocoli._duels_settle(date), brocoli._duels_tick(),
  brocoli._duels_state(), brocoli._push_on_message(), brocoli.duel_new(text, text, text, int, text), brocoli.duel_answer(text, text, uuid, boolean), brocoli.duel_cancel(text, text, uuid), brocoli.duel_paid(text, text, uuid) from public, anon, authenticated;
grant execute on function brocoli.duel_new(text, text, text, int, text), brocoli.duel_answer(text, text, uuid, boolean), brocoli.duel_cancel(text, text, uuid), brocoli.duel_paid(text, text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.duels') is not null and to_regclass('brocoli.crazy_weeks') is not null
   and pg_get_functiondef('brocoli._bets_tick()'::regprocedure) like '%_duels_tick%'
   and pg_get_functiondef('brocoli.shop_state(text,text)'::regprocedure) like '%_duels_state%'
   and pg_get_functiondef('brocoli.send_message(text,text,text,text,bigint)'::regprocedure) like '%⚔️ Duelo%' as duelos;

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
