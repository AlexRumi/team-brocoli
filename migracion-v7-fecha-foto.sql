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
