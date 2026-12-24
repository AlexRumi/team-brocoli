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
