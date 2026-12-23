-- =================================================================
--  TEAM BRÓCOLI · migración v20: texto del aviso del chat 💬
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v19
--  (se puede repetir). Solo cambia el título del aviso:
--  «Pelo Brócoli de Fran:» y debajo el mensaje.
-- =================================================================
create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  if txt like '📋 Resumen%' or txt like '🎰 Apuestas%' then
    perform brocoli._push('chat',
      array(select name from brocoli.players),
      case when txt like '📋%' then '📋 Resumen de la semana' else '🎰 Apuestas pagadas' end,
      coalesce(nullif(split_part(txt, E'\n', 2), ''), 'Ya está el resumen en el chat'),
      case when txt like '📋%' then './?go=chat' else './?go=bets' end);
    return new;
  end if;
  perform brocoli._push('chat',
    array(select name from brocoli.players where name <> new.player),
    'Pelo Brócoli de ' || new.player || ':',
    case when txt = '' then '📷 Foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    './?go=chat');
  return new;
end;
$$;

-- Comprobación: tiene que salir "true"
select prosrc like '%''Pelo Brócoli de %' as aviso_chat from pg_proc where oid = 'brocoli._push_on_message()'::regprocedure;
