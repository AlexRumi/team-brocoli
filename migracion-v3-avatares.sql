-- =================================================================
--  TEAM BRÓCOLI · migración v3: avatares con emoji
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir sin
--  problema). No borra ni cambia fichajes, faltas ni votaciones.
-- =================================================================

-- 1. Dos columnas nuevas en los jugadores: emoji y color de fondo.
--    Vacías = la app usa el emoji de serie de cada uno.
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
