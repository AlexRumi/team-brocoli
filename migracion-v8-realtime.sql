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

-- Comprobación: deben salir 5 filas
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'brocoli' order by 1;
