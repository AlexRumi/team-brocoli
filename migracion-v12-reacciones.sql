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

-- Comprobación: debe salir una fila (story_reactions)
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename = 'story_reactions';
