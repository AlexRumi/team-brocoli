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
