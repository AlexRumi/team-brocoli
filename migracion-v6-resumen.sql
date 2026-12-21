-- =================================================================
--  TEAM BRÓCOLI · migración v6: resumen de los lunes 📋
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  El resumen lo calcula la app con las mismas cuentas que el ranking;
--  la base de datos solo se asegura de que salga UNA vez por semana.
-- =================================================================

create table if not exists brocoli.weekly_summaries (
  week       date primary key,              -- lunes de la semana resumida
  message_id bigint references brocoli.messages(id) on delete set null,
  posted_by  text,
  created_at timestamptz not null default now()
);
alter table brocoli.weekly_summaries enable row level security;
revoke all on brocoli.weekly_summaries from anon, authenticated;

-- Devuelve true si lo ha publicado, false si ya estaba
create or replace function brocoli.post_weekly_summary(p_name text, p_pin text, p_week date, p_body text)
returns boolean
language plpgsql security definer set search_path = brocoli
as $$
declare
  last_mon date := date_trunc('week', (now() at time zone 'Europe/Madrid'))::date - 7;
  mid bigint;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_week is distinct from last_mon then raise exception 'Solo se puede publicar el resumen de la semana pasada'; end if;
  if p_body is null or p_body not like '📋 Resumen%' or length(p_body) > 1000 then raise exception 'Resumen no válido'; end if;
  insert into brocoli.weekly_summaries (week, posted_by) values (p_week, p_name)
  on conflict (week) do nothing;
  if not found then return false; end if;
  insert into brocoli.messages (player, body) values (p_name, p_body) returning id into mid;
  update brocoli.weekly_summaries set message_id = mid where week = p_week;
  return true;
end;
$$;
grant execute on function brocoli.post_weekly_summary(text, text, date, text) to anon, authenticated;

-- El resumen no cuenta como mensaje de quien lo publica (premio El Motivador)
create or replace view brocoli.message_counts with (security_invoker = true) as
  select player, count(*)::int as n from brocoli.messages
   where body is null or body not like '📋 Resumen%'
   group by player;
grant select on brocoli.message_counts to anon, authenticated;

-- Aviso push del resumen: con su propio título y a todos
create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  if txt like '📋 Resumen%' then
    perform brocoli._push('chat',
      array(select name from brocoli.players),
      '📋 Resumen de la semana',
      coalesce(nullif(split_part(txt, E'\n', 2), ''), 'Ya está el resumen en el chat'),
      './?go=chat');
    return new;
  end if;
  perform brocoli._push('chat',
    array(select name from brocoli.players where name <> new.player),
    '💬 ' || new.player,
    case when txt = '' then '📷 Ha mandado una foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    './?go=chat');
  return new;
end;
$$;

notify pgrst, 'reload schema';
