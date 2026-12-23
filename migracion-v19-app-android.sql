-- =================================================================
--  TEAM BRÓCOLI · migración v19: avisos de la app de Android 📱
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v18 y de
--  actualizar la Edge Function brocoli-push (se puede repetir).
--   · La app de Android guarda su identificador como "fcm:…" en la misma
--     tabla que los avisos web: se borra igual al cerrar sesión.
--   · Se apunta el tipo de aparato, para no avisar dos veces a quien
--     tenga la app y además la web en un Android.
--   · Los fallos reportados tienen su propio tipo de aviso.
-- =================================================================
create or replace function brocoli.save_push(p_name text, p_pin text, p_endpoint text, p_p256dh text, p_auth text, p_prefs jsonb)
returns void
language plpgsql security definer set search_path = brocoli, extensions
as $$
declare h text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~ '^(https://|fcm:[A-Za-z0-9_:-]{20,}$)' then raise exception 'Suscripción no válida'; end if;
  if coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then raise exception 'Suscripción no válida'; end if;
  h := encode(extensions.digest(p_pin, 'sha256'), 'hex');
  p_prefs := jsonb_build_object(
    'plan',     coalesce((p_prefs->>'plan')::boolean, true),
    'juicio',   coalesce((p_prefs->>'juicio')::boolean, true),
    'reminder', coalesce((p_prefs->>'reminder')::boolean, true),
    'nudge',    coalesce((p_prefs->>'nudge')::boolean, true),
    'chat',     coalesce((p_prefs->>'chat')::boolean, true),
    'bug',      coalesce((p_prefs->>'bug')::boolean, true),
    'device',   case when p_endpoint like 'fcm:%' then 'app'
                     when p_prefs->>'device' in ('android', 'ios', 'pc') then p_prefs->>'device' else '' end);
  insert into brocoli.push_subscriptions (endpoint, player, token_hash, p256dh, auth, prefs)
  values (p_endpoint, p_name, h, p_p256dh, p_auth, p_prefs)
  on conflict (endpoint) do update
    set player = excluded.player, token_hash = excluded.token_hash, p256dh = excluded.p256dh,
        auth = excluded.auth, prefs = excluded.prefs, updated_at = now();
end;
$$;
grant execute on function brocoli.save_push(text, text, text, text, text, jsonb) to anon, authenticated;

-- Igual que en la v18, pero el aviso va con su propio tipo
create or replace function brocoli.report_bug(p_name text, p_pin text, p_place text, p_body text, p_info text, p_photo_path text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := left(btrim(coalesce(p_body, '')), 1000);
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if length(txt) < 5 then raise exception 'Cuenta un poco más qué ha pasado'; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- dos envíos a la vez no se saltan el tope
  if (select count(*) from brocoli.bug_reports where player = p_name and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Ya has mandado 10 en un día. Dale un respiro al informático 😅';
  end if;
  if p_photo_path is not null then
    if p_photo_path !~ '^[a-z0-9-]+/bug-[a-z0-9-]+\.jpg$' or not brocoli._photo_exists(p_photo_path) then raise exception 'La captura no se ha subido bien. Prueba otra vez'; end if;
    if brocoli._photo_in_use(p_photo_path) then raise exception 'Esa foto ya está usada'; end if;
  end if;
  insert into brocoli.bug_reports (player, place, body, info, photo_path)
  values (p_name, left(btrim(coalesce(p_place, '')), 30), txt, left(coalesce(p_info, ''), 1500), p_photo_path);
  perform brocoli._push('bug', array(select name from brocoli.players where is_admin and name <> p_name),
    '🐞 ' || p_name || ' ha encontrado un fallo', left(txt, 140), './?go=settings');
end;
$$;
grant execute on function brocoli.report_bug(text, text, text, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select pg_get_functiondef('brocoli.save_push(text,text,text,text,text,jsonb)'::regprocedure) like '%fcm:%' as avisos_android;
