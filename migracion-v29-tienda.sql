-- =================================================================
--  TEAM BRÓCOLI · migración v29: la tienda de brocoins
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v28 (se puede repetir).
--  Añade una tabla con las compras y una columna en los juicios. No cambia ni borra ningún dato.
--   · Maldades: avatar, mote, titular, cromo, reto, corona, mensaje
--     fijado, escudo y devolución. Una sola maldad a la vez por persona.
--   · Aspectos para el cromo de cada mes: solo cambian el dibujo.
--   · Abre con la temporada, el 4 de enero de 2027.
--   · Lo gastado se resta de los brocoins, pero no cuenta para los
--     títulos de la semana ni para el poder del mes.
--   · Nadie baja de cero: quien pierde una denuncia paga 100 brocoins
--     o los que tenga. En pretemporada, nada.
--   · Si se repite este archivo después de la v30, hay que repetir la v30.
-- =================================================================
create table if not exists brocoli.shop_orders (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on update cascade on delete cascade,  -- quien paga
  kind       text not null check (kind in ('avatar', 'mote', 'titular', 'cromo', 'reto', 'corona', 'fijar', 'escudo', 'aspecto')),
  target     text references brocoli.players(name) on update cascade on delete cascade,           -- quien la sufre
  body       text,                      -- emoji|color, mote, titular, mensaje, reto o aspecto
  price      int  not null check (price >= 0),
  week       date,                      -- titular: semana de la que habla el periódico (sale el lunes siguiente)
  worn       boolean not null default false,  -- aspecto: lo lleva puesto
  back_of    uuid references brocoli.shop_orders(id) on delete cascade,  -- devolución de esta otra
  created_at timestamptz not null default now(),
  ends_at    timestamptz,
  done_at    timestamptz                -- reto: cumplido (lo confirma quien lo mandó)
);
create index if not exists shop_orders_player on brocoli.shop_orders (player);
create index if not exists shop_orders_target on brocoli.shop_orders (target);
create unique index if not exists shop_orders_aspecto on brocoli.shop_orders (player, body) where kind = 'aspecto';
create unique index if not exists shop_orders_puesto  on brocoli.shop_orders (player) where kind = 'aspecto' and worn;
create unique index if not exists shop_orders_devuelta on brocoli.shop_orders (back_of);
alter table brocoli.shop_orders enable row level security;
-- Nadie la lee directamente: solo a través de shop_state (los titulares son secretos hasta el lunes)
revoke all on brocoli.shop_orders from public, anon, authenticated;

-- ---------- Catálogo de aspectos: precio y cuándo se venden ----------
create or replace function brocoli._shop_skins()
returns table (key text, name text, price int, on_sale boolean)
language sql stable security definer set search_path = brocoli
as $$
  with h as (select extract(month from brocoli._bet_today())::int as m, extract(day from brocoli._bet_today())::int as d)
  select v.key, v.name, v.price, case v.key when 'amor' then m = 2 when 'verano' then m between 6 and 8 when 'hallo' then m = 10 and d >= 25 when 'navi' then m = 12 else true end
    from h, (values
      ('hierro', 'Hierro', 150), ('obra', 'En obras', 150), ('ticket', 'Tique de la cena', 200), ('neon', 'Neón', 250), ('pixel', 'Recreativa', 250), ('holo', 'Holográfico', 800),
      ('acta', 'Acta', 400), ('gala', 'Gran gala', 400), ('lingote', 'Lingote', 400), ('noche', 'La noche del 30', 400), ('gema', 'Esmeralda', 500), ('vidriera', 'Vidriera', 500),
      ('amor', 'San Valentín', 300), ('verano', 'Operación bikini', 300), ('hallo', 'Halloween', 300), ('navi', 'Jersey feo', 300)) v(key, name, price);
$$;

-- ---------- El saldo: a lo de siempre se le resta lo gastado, y nunca baja de cero ----------
-- Lo que pagó de verdad quien perdió una denuncia: 100, o lo que tuviera si no llegaba
alter table brocoli.trials add column if not exists fee int check (fee between 0 and 100);

-- Todo lo apuntado hasta ahora, sin las denuncias perdidas que aún no se han cobrado
create or replace function brocoli._bet_raw(p_player text)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bet_futures where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0)
        - coalesce((select sum(price) from brocoli.shop_orders where player = p_player), 0)
        + coalesce((select 200 * count(*) from brocoli.shop_orders where target = p_player and kind = 'reto' and done_at is not null), 0)  -- retos cumplidos
        + coalesce((select sum(case when player = p_player then 100 else -coalesce(fee, 0) end) from brocoli.trials   -- en pretemporada no hay brocoins en juego
                     where p_player in (player, accuser) and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;
create or replace function brocoli._bet_balance(p_player text)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select greatest(0, brocoli._bet_raw(p_player) - 100 * (select count(*) from brocoli.trials
           where accuser = p_player and fee is null and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent'))::int;
$$;

-- Cobra las denuncias perdidas: 100 brocoins, o los que tenga. El acusado se lleva sus 100 igual
create or replace function brocoli._trial_fees()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare r record;
begin
  for r in select id, accuser from brocoli.trials where fee is null and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent' order by created_at loop
    perform 1 from brocoli.players where name = r.accuser for update;   -- que no lo gaste a la vez
    update brocoli.trials set fee = least(100, greatest(0, brocoli._bet_raw(r.accuser))) where id = r.id and fee is null;
  end loop;
end;
$$;
revoke all on function brocoli._bet_raw(text), brocoli._trial_fees() from public, anon, authenticated;

-- Cuatro retoques en lo que ya había. Se pueden repetir
do $$
declare f text; g text;
begin
  -- 1. Las denuncias se cobran solas, cada 15 minutos, junto a las apuestas. Si algo falla aquí, las apuestas siguen igual
  f := pg_get_functiondef('brocoli._bets_tick()'::regprocedure);
  if f not like '%_trial_fees%' then
    g := replace(f, 'begin perform brocoli._futures_tick();', E'begin perform brocoli._trial_fees(); exception when others then raise warning ''denuncias: %'', sqlerrm; end;\n  begin perform brocoli._futures_tick();');
    if g = f then raise exception 'No encuentro el principio de _bets_tick. ¿Está ejecutada la v26?'; end if;
    execute g;
  end if;
  -- 2. Con la temporada terminada no se abren más semanas de apuestas
  f := pg_get_functiondef('brocoli._bets_open()'::regprocedure);
  if f not like '%_season_end%' then
    g := replace(f, 'if mon < brocoli._season_start() then return; end if;', 'if mon < brocoli._season_start() or mon > brocoli._season_end() then return; end if;');
    if g = f then raise exception 'No encuentro el principio de _bets_open. ¿Está ejecutada la v26?'; end if;
    execute g;
  end if;
  -- 3. El aviso del juicio no promete 100 brocoins a quien no los va a pagar
  f := pg_get_functiondef('brocoli.vote_trial(text,text,uuid,boolean)'::regprocedure);
  if f not like '%_season_start%' then
    g := replace(f, 'then t.accuser || '' le paga 100 brocoins.''', 'then case when t.day < brocoli._season_start() then ''El entreno cuenta.'' else ''El entreno cuenta y el acusado se lleva 100 brocoins.'' end');
    if g = f then raise exception 'No encuentro el aviso en vote_trial. ¿Está ejecutada la v26?'; end if;
    execute g;
  end if;
  -- 4. Lo de antes de la temporada no cuenta para El Fantasma
  f := pg_get_functiondef('brocoli._future_stats(date,date)'::regprocedure);
  if f not like '%x.day >= brocoli._season_start()%' then
    g := replace(replace(f, 'x.player = p.nm and x.day <= p_to', 'x.player = p.nm and x.day >= brocoli._season_start() and x.day <= p_to'), 'e.player = p.nm and e.day <= p_to', 'e.player = p.nm and e.day >= brocoli._season_start() and e.day <= p_to');
    if g = f then raise exception 'No encuentro las rajadas en _future_stats. ¿Está ejecutada la v24?'; end if;
    execute g;
  end if;
end $$;

-- ---------- Lo que ve cada uno ----------
create or replace function brocoli.shop_state(p_name text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare d0 date := brocoli._first_open_day();
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  return jsonb_build_object(
    'open', brocoli._bet_today() >= brocoli._season_start(),
    'balance', brocoli._bet_balance(p_name),
    -- Maldades de los últimos 15 días, y los titulares ya publicados (o los míos)
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'player', o.player, 'kind', o.kind, 'target', o.target, 'body', o.body,
                 'week', o.week, 'back_of', o.back_of, 'created_at', o.created_at, 'ends_at', o.ends_at, 'done_at', o.done_at) order by o.created_at desc), '[]')
                 from brocoli.shop_orders o
                where (o.kind not in ('titular', 'aspecto') and o.created_at > now() - interval '15 days')
                   or (o.kind = 'titular' and (o.player = p_name or o.week + 7 <= d0))),
    -- Aspectos: los míos y el que lleva puesto cada uno
    'skins', (select coalesce(jsonb_agg(jsonb_build_object('player', o.player, 'skin', o.body, 'worn', o.worn) order by o.created_at), '[]')
                from brocoli.shop_orders o where o.kind = 'aspecto' and (o.worn or o.player = p_name)));
end;
$$;

-- ---------- Comprar ----------
create or replace function brocoli.shop_buy(p_name text, p_pin text, p_kind text, p_target text default null, p_body text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  txt   text := trim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  d0    date := brocoli._first_open_day();
  wk    date := date_trunc('week', d0)::date;
  cost  int; dur interval; k text := p_kind; back uuid; old brocoli.shop_orders; sk record; until timestamptz; who text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if brocoli._bet_today() < brocoli._season_start() then raise exception 'La tienda abre el 4 de enero'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-shop'));          -- una compra cada vez: que no caigan dos maldades a la vez
  perform 1 from brocoli.players where name = p_name for update;    -- ni se gaste dos veces el saldo (igual que al apostar)

  if p_kind = 'devolver' then
    -- La última que me han hecho, hasta 7 días después, y solo una vez
    select o.* into old from brocoli.shop_orders o
     where o.target = p_name and o.kind in ('avatar', 'mote', 'cromo', 'titular', 'reto')
       and (o.kind <> 'reto' or (o.done_at is null and o.ends_at + interval '3 days' > now()))
       and case when o.kind = 'titular' then o.week + 7 <= d0 and o.week + 14 > d0 else o.created_at > now() - interval '7 days' end
     order by case when o.kind = 'titular' then (o.week + 7)::timestamp at time zone 'Europe/Madrid' else o.created_at end desc limit 1;
    if not found then raise exception 'No tienes ninguna maldad que devolver'; end if;
    if old.back_of is not null then raise exception 'Esa ya era una devolución: aquí se acaba'; end if;
    if exists (select 1 from brocoli.shop_orders where back_of = old.id) then raise exception 'Esa ya la has devuelto'; end if;
    if old.kind = 'reto' and old.ends_at <= now() then raise exception 'Se te ha pasado el plazo: ya no puedes devolverlo'; end if;
    k := old.kind; p_target := old.player; txt := old.body; back := old.id;
  end if;

  cost := case when p_kind = 'devolver' then 350 else case k when 'avatar' then 300 when 'mote' then 250 when 'titular' then 200 when 'cromo' then 200 when 'reto' then 200
                 when 'corona' then 200 when 'fijar' then 150 when 'escudo' then 150 end end;
  dur  := case k when 'avatar' then interval '24 hours' when 'mote' then interval '3 days' when 'reto' then interval '3 days' when 'cromo' then interval '7 days'
                 when 'corona' then interval '24 hours' when 'fijar' then interval '24 hours' when 'escudo' then interval '7 days' end;

  if k = 'aspecto' then
    select * into sk from brocoli._shop_skins() s where s.key = txt;
    if not found then raise exception 'Ese aspecto no existe'; end if;
    if exists (select 1 from brocoli.shop_orders where player = p_name and kind = 'aspecto' and body = txt) then raise exception 'Ese aspecto ya es tuyo'; end if;
    if not sk.on_sale then raise exception 'Ahora no está a la venta'; end if;
    cost := sk.price; p_target := null;
  elsif cost is null then
    raise exception 'Eso no está en la tienda';
  elsif k in ('avatar', 'mote', 'titular', 'cromo', 'reto') then
    if p_target is null or not exists (select 1 from brocoli.players where name = p_target) then raise exception 'Elige a quién'; end if;
    if p_target = p_name then raise exception 'A ti mismo no'; end if;
    select max(ends_at) into until from brocoli.shop_orders where target = p_target and kind = 'escudo' and ends_at > now();
    if until is not null then raise exception '% tiene un escudo hasta el %', p_target, to_char(until at time zone 'Europe/Madrid', 'DD/MM a las HH24:MI'); end if;
    if k = 'titular' then
      if wk > brocoli._season_end() then raise exception 'La temporada se ha acabado: ya no hay más portadas'; end if;
      if exists (select 1 from brocoli.shop_orders where target = p_target and kind = 'titular' and week = wk) then raise exception 'Alguien se te ha adelantado: ya hay un titular sobre % para el lunes', p_target; end if;
      if char_length(txt) not between 5 and 70 then raise exception 'El titular tiene que tener entre 5 y 70 letras'; end if;
    else
      select max(ends_at) into until from brocoli.shop_orders where target = p_target and kind in ('avatar', 'mote', 'cromo') and ends_at > now();
      if until is not null then raise exception '% ya tiene una maldad encima hasta el %', p_target, to_char(until at time zone 'Europe/Madrid', 'DD/MM a las HH24:MI'); end if;
      if exists (select 1 from brocoli.shop_orders o where o.target = p_target and o.kind = 'reto' and o.done_at is null and o.ends_at + interval '3 days' > now()
                    and not exists (select 1 from brocoli.shop_orders d where d.back_of = o.id)) then
        raise exception '% ya tiene un reto encima', p_target;
      end if;
      if k = 'reto' and char_length(txt) not between 5 and 100 then raise exception 'El reto tiene que tener entre 5 y 100 letras'; end if;
    end if;
    if k = 'avatar' and (txt !~ '^[^|]{1,12}\|#[0-9a-fA-F]{6}$' or split_part(txt, '|', 1) ~ '[[:alnum:][:space:]<>"''&]') then raise exception 'Elige un emoji y un color'; end if;
    if k = 'mote' then
      if char_length(txt) not between 2 and 20 then raise exception 'El mote tiene que tener entre 2 y 20 letras'; end if;
      if exists (select 1 from brocoli.bet_powers where kind = 'mote' and loser = p_target and used_at > now() - interval '7 days') then
        raise exception '% ya lleva el mote del poder del mes', p_target;
      end if;
    end if;
    if k = 'cromo' and txt <> 'tara' and not exists (select 1 from brocoli._shop_skins() s where s.key = txt) then raise exception 'Elige un cromo'; end if;
  else
    p_target := p_name;
    if k = 'fijar' then
      if char_length(txt) not between 2 and 140 then raise exception 'El mensaje tiene que tener entre 2 y 140 letras'; end if;
      if txt ~ '^(📋 Resumen|🎰 Apuestas|🛋️ Toque para|👑 Poder del mes|👑 Sentencia para|😈 Maldad|😈 Reto)' then raise exception 'Ese encabezado es solo para los mensajes automáticos'; end if;
      select player, ends_at into who, until from brocoli.shop_orders where kind = 'fijar' and ends_at > now() order by ends_at desc limit 1;
      if until is not null then raise exception 'El hueco es de % hasta el %', who, to_char(until at time zone 'Europe/Madrid', 'DD/MM a las HH24:MI'); end if;
    else
      txt := null;
      if exists (select 1 from brocoli.shop_orders where player = p_name and kind = k and ends_at > now()) then raise exception 'Ya tienes uno en marcha'; end if;
    end if;
  end if;

  if cost > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;

  if k = 'aspecto' then update brocoli.shop_orders set worn = false where player = p_name and kind = 'aspecto' and worn; end if;  -- lo nuevo se estrena puesto
  if back is not null then update brocoli.shop_orders set ends_at = least(ends_at, now()) where id = back and ends_at is not null; end if;  -- la mía se acaba
  insert into brocoli.shop_orders (player, kind, target, body, price, week, worn, back_of, ends_at)
  values (p_name, k, p_target, txt, cost, case when k = 'titular' then wk end, k = 'aspecto', back, now() + dur);

  -- Se cuenta en el chat, menos los titulares (sorpresa hasta el lunes) y lo que es para uno mismo
  if k = 'fijar' then
    insert into brocoli.messages (player, body) values (p_name, txt);
  elsif k = 'reto' then
    insert into brocoli.messages (player, body) values (p_name, case when back is null then '😈 Reto para ' else '😈 Reto devuelto a ' end || p_target || ': «' || txt
      || '». Tiene 3 días. Si lo cumple, se lleva 200 brocoins. Si no, será un Gallina');
  elsif k in ('avatar', 'mote', 'cromo') then
    insert into brocoli.messages (player, body) values (p_name, case when back is null then '😈 Maldad: ' else '😈 Maldad devuelta: ' end ||
      case k when 'avatar' then p_target || ' lleva este avatar durante 24 horas: ' || split_part(txt, '|', 1)
             when 'mote' then 'durante 3 días, ' || p_target || ' se llama «' || txt || '»'
             else 'durante una semana, el cromo de ' || p_target || ' es «' || case when txt = 'tara' then 'Defectuoso' else (select s.name from brocoli._shop_skins() s where s.key = txt) end || '»' end);
  end if;
end;
$$;

-- ---------- Reto cumplido: lo confirma quien lo mandó y el otro cobra ----------
-- Vale hasta 3 días después del plazo, por si lo hizo a tiempo y se tarda en confirmar
create or replace function brocoli.shop_done(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare o brocoli.shop_orders;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-shop'));
  select * into o from brocoli.shop_orders where id = p_id and kind = 'reto' and player = p_name;
  if not found then raise exception 'Solo lo confirma quien mandó el reto'; end if;
  if o.done_at is not null then raise exception 'Ese reto ya está cumplido'; end if;
  if o.ends_at + interval '3 days' <= now() or exists (select 1 from brocoli.shop_orders where back_of = o.id) then raise exception 'Ese reto ya se ha acabado'; end if;
  update brocoli.shop_orders set done_at = now() where id = o.id;
  insert into brocoli.messages (player, body) values (p_name, '😈 Reto cumplido: ' || o.target || ' se lleva 200 brocoins por «' || o.body || '»');
end;
$$;

-- ---------- Ponerse o quitarse un aspecto (null = el de siempre) ----------
create or replace function brocoli.shop_wear(p_name text, p_pin text, p_skin text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.players where name = p_name for update;
  if p_skin is not null and not exists (select 1 from brocoli.shop_orders where player = p_name and kind = 'aspecto' and body = p_skin) then raise exception 'Ese aspecto no es tuyo'; end if;
  update brocoli.shop_orders set worn = false where player = p_name and kind = 'aspecto' and worn;
  update brocoli.shop_orders set worn = true  where player = p_name and kind = 'aspecto' and body = p_skin;
end;
$$;

revoke all on function brocoli._shop_skins(), brocoli._bet_balance(text), brocoli.shop_state(text, text), brocoli.shop_buy(text, text, text, text, text), brocoli.shop_wear(text, text, text), brocoli.shop_done(text, text, uuid) from public, anon, authenticated;
grant execute on function brocoli.shop_state(text, text), brocoli.shop_buy(text, text, text, text, text), brocoli.shop_wear(text, text, text), brocoli.shop_done(text, text, uuid) to anon, authenticated;

-- ---------- Nadie puede escribir un mensaje que parezca una maldad ----------
create or replace function brocoli.send_message(p_name text, p_pin text, p_body text, p_photo_path text default null, p_reply_to bigint default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 and p_photo_path is null then raise exception 'Mensaje vacío'; end if;
  if btrim(coalesce(p_body, '')) ~ '^(📋 Resumen|🎰 Apuestas|🛋️ Toque para|👑 Poder del mes|👑 Sentencia para|😈 Maldad|😈 Reto)' then
    raise exception 'Ese encabezado es solo para los mensajes automáticos';
  end if;
  if p_photo_path is not null and (p_photo_path !~ '^chat/' or not brocoli._photo_exists(p_photo_path)) then
    raise exception 'La foto no se ha subido bien. Prueba otra vez';
  end if;
  if p_reply_to is not null and not exists (select 1 from brocoli.messages where id = p_reply_to) then
    p_reply_to := null;
  end if;
  insert into brocoli.messages (player, body, photo_path, reply_to)
  values (p_name, left(trim(coalesce(p_body, '')), 500), p_photo_path, p_reply_to);
end;
$$;

-- ---------- La copia de seguridad no destapa los titulares pendientes ----------
create or replace function brocoli._backup_data()
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare t text; rows jsonb; tablas jsonb := '{}'; cond text;
begin
  -- Recorre todas las tablas, también las que se creen más adelante
  for t in select tablename from pg_tables where schemaname = 'brocoli'
              and tablename not in ('sessions', 'login_attempts', 'push_subscriptions', 'push_config') order by tablename loop
    cond := case when t in ('bets', 'bet_porra') then ' where x.week in (select week from brocoli.bet_weeks where closes_at <= now())'
                 when t = 'shop_orders' then ' where x.week is null or x.week + 7 <= brocoli._first_open_day()' else '' end;
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - ''pin_hash''), ''[]'') from brocoli.%I x%s', t, cond) into rows;
    tablas := tablas || jsonb_build_object(t, rows);
  end loop;
  return jsonb_build_object('app', 'Team Brócoli', 'fecha', now(), 'version', 29, 'tablas', tablas);
end;
$$;
revoke all on function brocoli._backup_data() from public, anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.shop_orders') is not null and to_regprocedure('brocoli.shop_buy(text,text,text,text,text)') is not null
   and (select count(*) from brocoli._shop_skins()) = 16 as tienda;
