-- =================================================================
--  TEAM BRÓCOLI · migración v27: museo de las excusas
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v26 (se puede repetir).
--  No cambia ni borra ningún dato: añade una tabla para guardar quién
--  ha votado cada excusa como ridícula.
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

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.excuse_laughs') is not null and to_regprocedure('brocoli.laugh_excuse(text,text,uuid,boolean)') is not null as museo;
