-- =================================================================
--  TEAM BRÓCOLI · migración v25: copia de seguridad automática
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v24.
--  No cambia ni borra ningún dato.
--   · Cada lunes, el repositorio privado "team-brocoli-copias" pide la
--     copia con una clave propia, que solo sirve para eso.
--   · Lleva lo mismo que la copia manual: sin PIN, sesiones ni móviles,
--     y sin las apuestas de la semana abierta.
--   · Al acabar enseña la CLAVE. Solo se ve esta vez: aquí se guarda
--     su huella, no la clave. Si se vuelve a ejecutar este archivo sale
--     una clave nueva y la anterior deja de valer.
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

-- Crea la clave y la enseña: cópiala entera en GitHub
with k as materialized (select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as clave),
     g as (update brocoli.push_config c set backup_key_hash = encode(sha256(convert_to(k.clave, 'UTF8')), 'hex') from k where c.id = 1 returning 1)
select case when exists (select 1 from g) then k.clave else 'ERROR: no se ha guardado. Avisa a Claude' end as clave_para_github from k;
