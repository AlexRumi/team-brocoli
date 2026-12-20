-- =================================================================
--  TEAM BRÓCOLI · migración v5: notificaciones push 🔔
--  Antes de ejecutar:
--    1. Database > Extensions: activa pg_net y pg_cron.
--    2. Crea la Edge Function "brocoli-push" con sus secretos.
--    3. Después de ejecutarla, guarda el secreto con UNA línea aparte
--       (no lo pegues en este archivo, que va a GitHub):
--       update brocoli.push_config set hook_secret = 'tu PUSH_HOOK_SECRET';
--  Se puede ejecutar más de una vez sin romper nada.
-- =================================================================

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- -----------------------------------------------------------------
-- 0. CONFIGURACIÓN (solo la lee la base de datos, nunca la app)
-- -----------------------------------------------------------------
create table if not exists brocoli.push_config (
  id           int primary key default 1 check (id = 1),
  function_url text not null,
  hook_secret  text not null
);
alter table brocoli.push_config enable row level security;
revoke all on brocoli.push_config from anon, authenticated;

insert into brocoli.push_config (id, function_url, hook_secret) values (
  1,
  'https://ebnujfvqrthlugcmjacj.supabase.co/functions/v1/brocoli-push',
  'PEGA_AQUI_TU_PUSH_HOOK_SECRET'
)
on conflict (id) do nothing;   -- volver a ejecutar no borra el secreto ya guardado

-- -----------------------------------------------------------------
-- 1. SUSCRIPCIONES: una por móvil. Va ligada a la sesión, así que al
--    cerrar sesión (o "en todos los móviles") se borra sola.
-- -----------------------------------------------------------------
create table if not exists brocoli.push_subscriptions (
  endpoint   text primary key,
  player     text not null references brocoli.players(name) on delete cascade,
  token_hash text not null references brocoli.sessions(token_hash) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  prefs      jsonb not null default '{"plan": true, "juicio": true, "reminder": true, "nudge": true, "chat": true}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_player on brocoli.push_subscriptions(player);
alter table brocoli.push_subscriptions enable row level security;
revoke all on brocoli.push_subscriptions from anon, authenticated;
grant select, delete on brocoli.push_subscriptions to service_role;
grant usage on schema brocoli to service_role;

create or replace function brocoli.save_push(p_name text, p_pin text, p_endpoint text, p_p256dh text, p_auth text, p_prefs jsonb)
returns void
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare h text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception 'Suscripción no válida'; end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then raise exception 'Suscripción no válida'; end if;
  h := encode(extensions.digest(p_pin, 'sha256'), 'hex');
  p_prefs := jsonb_build_object(
    'plan',     coalesce((p_prefs->>'plan')::boolean, true),
    'juicio',   coalesce((p_prefs->>'juicio')::boolean, true),
    'reminder', coalesce((p_prefs->>'reminder')::boolean, true),
    'nudge',    coalesce((p_prefs->>'nudge')::boolean, true),
    'chat',     coalesce((p_prefs->>'chat')::boolean, true));
  insert into brocoli.push_subscriptions (endpoint, player, token_hash, p256dh, auth, prefs)
  values (p_endpoint, p_name, h, p_p256dh, p_auth, p_prefs)
  on conflict (endpoint) do update
    set player = excluded.player, token_hash = excluded.token_hash, p256dh = excluded.p256dh,
        auth = excluded.auth, prefs = excluded.prefs, updated_at = now();
end;
$$;

create or replace function brocoli.delete_push(p_name text, p_pin text, p_endpoint text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.push_subscriptions where endpoint = p_endpoint and player = p_name;
end;
$$;
grant execute on function brocoli.save_push(text, text, text, text, text, jsonb) to anon, authenticated;
grant execute on function brocoli.delete_push(text, text, text) to anon, authenticated;

-- -----------------------------------------------------------------
-- 2. ENVÍO: pide a la Edge Function que mande el aviso. Nunca hace
--    fallar la acción que lo provoca (fichar, votar, apuntarse…).
-- -----------------------------------------------------------------
create or replace function brocoli._push(p_kind text, p_to text[], p_title text, p_body text, p_url text default './')
returns void
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare cfg brocoli.push_config;
begin
  if p_to is null or cardinality(p_to) = 0 then return; end if;
  select * into cfg from brocoli.push_config where id = 1;
  if not found or cfg.hook_secret like 'PEGA_AQUI%' then return; end if;
  perform net.http_post(
    url     := cfg.function_url,
    body    := jsonb_build_object('kind', p_kind, 'to', to_jsonb(p_to), 'title', p_title, 'body', p_body, 'url', p_url),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-secret', cfg.hook_secret),
    timeout_milliseconds := 5000);
exception when others then
  raise warning 'push no enviado: %', sqlerrm;
end;
$$;
revoke all on function brocoli._push(text, text[], text, text, text) from public, anon, authenticated;

-- Alguien se apunta HOY → al resto
create or replace function brocoli._push_on_plan()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare today date := (now() at time zone 'Europe/Madrid')::date;
begin
  if new.day <> today or new.cancelled_at is not null then return new; end if;
  if tg_op = 'UPDATE' and old.cancelled_at is null then return new; end if; -- solo cambió la hora
  perform brocoli._push('plan',
    array(select name from brocoli.players where name <> new.player),
    '🥦 ' || new.player || ' va hoy al gym',
    case when new.at_time is not null then 'A las ' || new.at_time || '. ¿Te apuntas?' else '¿Te apuntas?' end,
    './?go=home');
  return new;
end;
$$;
drop trigger if exists push_on_plan on brocoli.plans;
create trigger push_on_plan after insert or update on brocoli.plans
  for each row execute function brocoli._push_on_plan();

-- Juicio nuevo o recurso → a todos menos al acusado (aún no han votado)
create or replace function brocoli._push_on_excuse()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
begin
  if tg_op = 'INSERT' then
    perform brocoli._push('juicio',
      array(select name from brocoli.players where name <> new.player),
      '⚖️ Juicio pendiente: ' || new.player,
      'Justifica el ' || to_char(new.day, 'DD/MM') || ': "' || left(new.reason, 80) || '". Te toca votar.',
      './?go=chat&juicio=' || new.id);
  elsif new.appeal_at is not null and old.appeal_at is null then
    perform brocoli._push('juicio',
      array(select name from brocoli.players where name <> new.player),
      '⚖️ ' || new.player || ' recurre',
      'Ha presentado su alegato. Vuelve a votar.',
      './?go=chat&juicio=' || new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists push_on_excuse on brocoli.excuses;
create trigger push_on_excuse after insert or update on brocoli.excuses
  for each row execute function brocoli._push_on_excuse();

-- Toque recibido → solo al que lo recibe
create or replace function brocoli._push_on_nudge()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
begin
  perform brocoli._push('nudge', array[new.to_player],
    '🛋️ ' || new.from_player || ' te ha dado un toque',
    'Llevas días sin pisar el gym. ¡Arriba!',
    './?go=chat');
  return new;
end;
$$;
drop trigger if exists push_on_nudge on brocoli.nudges;
create trigger push_on_nudge after insert on brocoli.nudges
  for each row execute function brocoli._push_on_nudge();

-- Mensaje en el chat → a todos menos a quien escribe. El aviso del
-- toque ya llega aparte, así que su mensaje automático no se repite.
create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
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
drop trigger if exists push_on_message on brocoli.messages;
create trigger push_on_message after insert on brocoli.messages
  for each row execute function brocoli._push_on_message();

-- -----------------------------------------------------------------
-- 3. RECORDATORIO DE LAS 21:00 (hora de Madrid)
--    pg_cron va en UTC: se lanza a las 19:00 y 20:00 UTC y solo actúa
--    cuando en Madrid son las 21, así funciona en invierno y verano.
-- -----------------------------------------------------------------
create or replace function brocoli._push_reminder()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  goal  int := 3;   -- igual que WEEKLY_GOAL en config.js
  local timestamp := now() at time zone 'Europe/Madrid';
  today date := local::date;
  mon   date := date_trunc('week', local)::date;
  days_left int := (mon + 6) - today + 1;   -- hoy incluido, hasta el domingo
  going text[];
  risk  text[];
begin
  if extract(hour from local) <> 21 then return; end if;
  -- 1. Dijeron "hoy voy" y no han fichado
  select coalesce(array_agg(p.player), '{}') into going
    from brocoli.plans p
   where p.day = today and p.cancelled_at is null
     and not exists (select 1 from brocoli.checkins c where c.player = p.player and c.day = today);
  -- 2. En riesgo: si hoy no cuenta, ya no llegan al mínimo de la semana
  --    (cada día justificado baja el mínimo en 1)
  select coalesce(array_agg(pl.name), '{}') into risk
    from brocoli.players pl
   where pl.name <> all(going)
     and not exists (select 1 from brocoli.checkins c where c.player = pl.name and c.day = today)
     and not exists (select 1 from brocoli.excuses e where e.player = pl.name and e.day = today)
     and goal
         - (select count(*) from brocoli.checkins c where c.player = pl.name and c.day between mon and mon + 6)
         - (select count(*) from brocoli.excuses e where e.player = pl.name and e.day between mon and mon + 6)
         >= days_left;
  perform brocoli._push('reminder', going, '📸 ¿Fuiste al final?', 'Dijiste que ibas hoy y aún no has fichado.', './?go=home');
  perform brocoli._push('reminder', risk, '⚠️ Hoy te juegas una falta', 'Si no fichas hoy, ya no llegas al mínimo de la semana.', './?go=home');
end;
$$;
revoke all on function brocoli._push_reminder() from public, anon, authenticated;

select cron.unschedule('brocoli-reminder') where exists (select 1 from cron.job where jobname = 'brocoli-reminder');
select cron.schedule('brocoli-reminder', '0 19,20 * * *', 'select brocoli._push_reminder()');

-- Para que la API vea los cambios al momento
notify pgrst, 'reload schema';
