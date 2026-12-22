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

-- Comprobación: tiene que salir una fila con tu nombre
select name as administrador from brocoli.players where is_admin;
