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

-- Comprobación: tiene que salir 0
select count(*) as pendientes from pg_constraint
where contype = 'f' and confrelid = 'brocoli.players'::regclass and confupdtype <> 'c';
