-- =================================================================
--  TEAM BRÓCOLI · migración v30: duelos y semana loca
--  Ejecutar en Supabase > SQL Editor, DESPUÉS de la v29 (se puede repetir).
--  Añade tres tablas. No cambia ni borra ningún dato.
--   · Duelos: uno reta a otro y gana quien entrene más días esa semana.
--     Se juegan brocoins (se apartan al retar y al aceptar) o lo que escriban.
--   · Semana loca: cada 2, 3 o 4 semanas, por sorteo. Secreta hasta ese lunes a las 9:00.
--   · Se pagan solas el martes siguiente desde las 12:00, sin juicios ni
--     recursos pendientes de esa semana, igual que las apuestas.
--   · Abren con la temporada, el 4 de enero de 2027. No cuentan para los
--     títulos ni para el poder del mes.
-- =================================================================
create table if not exists brocoli.duels (
  id          uuid primary key default gen_random_uuid(),
  player      text not null references brocoli.players(name) on update cascade on delete cascade,  -- quien reta
  rival       text not null references brocoli.players(name) on update cascade on delete cascade,
  week        date not null,                       -- lunes de la semana que se juega
  stake       int  check (stake between 10 and 500),
  prize       text,                                -- lo que se juegan si no son brocoins
  status      text not null default 'sent' check (status in ('sent', 'on', 'no', 'out', 'won', 'tie', 'void')),
  winner      text references brocoli.players(name) on update cascade on delete cascade,
  n1          int,                                 -- días de quien reta
  n2          int,                                 -- días del rival
  created_at  timestamptz not null default now(),
  answered_at timestamptz,
  settled_at  timestamptz,
  paid_at     timestamptz,                         -- solo si no eran brocoins: lo marca quien ganó
  check (player <> rival),
  check ((stake is null) <> (prize is null))
);
-- Un duelo por pareja y semana (los rechazados y los que nadie contestó no cuentan)
create unique index if not exists duels_pareja on brocoli.duels (week, least(player, rival), greatest(player, rival)) where status not in ('no', 'out');
create index if not exists duels_player on brocoli.duels (player);
create index if not exists duels_rival  on brocoli.duels (rival);

create table if not exists brocoli.crazy_weeks (
  week         date primary key,                   -- lunes
  rule         text not null,
  announced_at timestamptz,                        -- vacío: todavía es secreta
  settled_at   timestamptz
);
create table if not exists brocoli.crazy_pays (
  week   date not null references brocoli.crazy_weeks(week) on delete cascade,
  player text not null references brocoli.players(name) on update cascade on delete cascade,
  amount int  not null check (amount > 0),
  primary key (week, player)
);
create index if not exists crazy_pays_player on brocoli.crazy_pays (player);
alter table brocoli.duels       enable row level security;
alter table brocoli.crazy_weeks enable row level security;
alter table brocoli.crazy_pays  enable row level security;
-- Nadie las lee directamente: solo a través de shop_state
revoke all on brocoli.duels, brocoli.crazy_weeks, brocoli.crazy_pays from public, anon, authenticated;

-- ---------- Las reglas de la semana loca (también están en js/crazy.js: cambiar en los dos sitios) ----------
create or replace function brocoli._crazy_rules()
returns table (key text, name text, txt text, pay int)
language sql immutable set search_path = brocoli
as $$
  values ('madrugon', 'El madrugón',             'Cada entreno subido antes de las 9:00 de la mañana da 75 brocoins', 75),
         ('finde',    'Finde de penitencia',     'Cada entreno del sábado o del domingo da 75 brocoins', 75),
         ('pareja',   'Mejor acompañado',        'Cada día que entrenes con otro del grupo te da 75 brocoins. Hay que etiquetarse y subirlo los dos', 75),
         ('todos',    'Todos o ninguno',         'Si cumplís todos la semana, 200 brocoins para cada uno. Si falla uno, nada', 200),
         ('extra',    'Horas extra',             'A partir del cuarto entreno, cada uno da 100 brocoins', 100),
         ('seguidos', 'Tres del tirón',          'Entrenar tres días seguidos da 200 brocoins. Solo se cobra una vez', 200);
$$;

-- Lo que se lleva cada uno con una regla en una semana
create or replace function brocoli._crazy_calc(p_rule text, p_week date)
returns table (name text, amount int)
language sql stable security definer set search_path = brocoli
as $$
  with v as (select distinct c.player, c.day, (c.created_at at time zone 'Europe/Madrid') as at from brocoli.valid_checkins c where c.day between p_week and p_week + 6),
  j as (  -- días juntos: uno etiqueta al otro y los dos lo han subido
    select a.player as x, m.player as y, a.day from brocoli.valid_checkins a join brocoli.checkin_mates m on m.checkin_id = a.id
      join brocoli.valid_checkins b on b.player = m.player and b.day = a.day where a.day between p_week and p_week + 6 and a.player <> m.player)
  select p.name, (r.pay * case p_rule
      when 'madrugon' then (select count(*) from v where v.player = p.name and v.at::date = v.day and extract(hour from v.at) < 9)
      when 'finde'    then (select count(*) from v where v.player = p.name and v.day >= p_week + 5)
      when 'pareja'   then (select count(distinct j.day) from j where p.name in (j.x, j.y))
      when 'todos'    then case when exists (select 1 from v) and not exists (select 1 from brocoli._future_stats(p_week, p_week + 6) f where f.miss > 0) then 1 else 0 end
      when 'extra'    then greatest(0, (select count(*) from v where v.player = p.name) - 3)
      when 'seguidos' then case when exists (select 1 from v a join v b on b.player = a.player and b.day = a.day + 1 join v c on c.player = a.player and c.day = a.day + 2 where a.player = p.name) then 1 else 0 end
    end)::int
    from brocoli.players p join brocoli._crazy_rules() r on r.key = p_rule;
$$;

-- ---------- El saldo: con lo que hay en duelos y lo ganado en la semana loca ----------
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
        + coalesce((select sum(case when d.status = 'on' or (d.status = 'sent' and d.player = p_player) then -d.stake      -- apartados
                                    when d.status = 'won' then case when d.winner = p_player then d.stake else -d.stake end else 0 end)
                      from brocoli.duels d where p_player in (d.player, d.rival) and d.stake is not null), 0)
        + coalesce((select sum(amount) from brocoli.crazy_pays where player = p_player), 0)
        + coalesce((select sum(case when player = p_player then 100 else -coalesce(fee, 0) end) from brocoli.trials
                     where p_player in (player, accuser) and day >= brocoli._season_start() and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;

-- ---------- Retar ----------
-- De lunes a martes, para esta semana; de miércoles a domingo, para la que viene
create or replace function brocoli.duel_new(p_name text, p_pin text, p_rival text, p_stake int default null, p_prize text default null)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := brocoli._bet_today();
  mon   date := date_trunc('week', today)::date;
  wk    date := case when extract(isodow from today) <= 2 then mon else mon + 7 end;
  txt   text := nullif(trim(regexp_replace(coalesce(p_prize, ''), '\s+', ' ', 'g')), '');
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  if today < brocoli._season_start() then raise exception 'Los duelos abren el 4 de enero'; end if;
  if wk > brocoli._season_end() then raise exception 'La temporada se acaba: ya no hay más duelos'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  perform 1 from brocoli.players where name = p_name for update;   -- no gastar dos veces el saldo (igual que al apostar)
  if p_rival is null or not exists (select 1 from brocoli.players where name = p_rival) then raise exception 'Elige a quién'; end if;
  if p_rival = p_name then raise exception 'No puedes retarte a ti mismo'; end if;
  if (p_stake is null) = (txt is null) then raise exception 'Elige qué os jugáis: brocoins u otra cosa'; end if;
  if p_stake is not null then
    if p_stake < 10 or p_stake > 500 then raise exception 'De 10 a 500 brocoins'; end if;
    if p_stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;
  elsif char_length(txt) not between 3 and 80 then raise exception 'Lo que os jugáis tiene que tener entre 3 y 80 letras'; end if;
  if exists (select 1 from brocoli.duels where week = wk and status not in ('no', 'out') and least(player, rival) = least(p_name, p_rival) and greatest(player, rival) = greatest(p_name, p_rival)) then
    raise exception 'Ya tenéis un duelo para esa semana';
  end if;
  insert into brocoli.duels (player, rival, week, stake, prize) values (p_name, p_rival, wk, p_stake, txt);
  insert into brocoli.messages (player, body) values (p_name, '⚔️ Duelo para ' || p_rival || ': a ver quién entrena más días ' || case when wk = mon then 'esta semana' else 'la semana que viene' end
    || '. Nos jugamos ' || coalesce(p_stake || ' brocoins', '«' || txt || '»'));
end;
$$;

-- ---------- Aceptar o rechazar: hasta el martes a las 23:59 de esa semana ----------
create or replace function brocoli.duel_answer(p_name text, p_pin text, p_id uuid, p_ok boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare d brocoli.duels;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  perform 1 from brocoli.players where name = p_name for update;
  select * into d from brocoli.duels where id = p_id and rival = p_name;
  if not found then raise exception 'Ese duelo ya no existe'; end if;
  if d.status <> 'sent' then raise exception 'Ese duelo ya está contestado'; end if;
  if brocoli._bet_today() > d.week + 1 then raise exception 'Se ha pasado el plazo: era hasta el martes'; end if;
  if p_ok and d.stake is not null and d.stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;
  update brocoli.duels set status = case when p_ok then 'on' else 'no' end, answered_at = now() where id = d.id;
  insert into brocoli.messages (player, body) values (p_name, case when p_ok then '⚔️ Duelo aceptado: ' || d.player || ', prepárate. Nos jugamos ' || coalesce(d.stake || ' brocoins', '«' || d.prize || '»')
    else '⚔️ Duelo rechazado: hoy no, ' || d.player end);
end;
$$;

-- ---------- Retirarlo, mientras no contesten ----------
create or replace function brocoli.duel_cancel(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare r text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  delete from brocoli.duels where id = p_id and player = p_name and status = 'sent' returning rival into r;
  if r is null then raise exception 'Ya no se puede retirar'; end if;
  insert into brocoli.messages (player, body) values (p_name, '⚔️ Duelo retirado: ' || r || ', me lo he pensado mejor');
end;
$$;

-- ---------- Pagado (si no eran brocoins): lo marca quien ganó ----------
create or replace function brocoli.duel_paid(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  update brocoli.duels set paid_at = now() where id = p_id and winner = p_name and status = 'won' and prize is not null and paid_at is null;
  if not found then raise exception 'Solo lo marca quien ganó, y una vez'; end if;
end;
$$;

-- ---------- ¿Está cerrada del todo una semana? Sin juicios ni recursos posibles, igual que en las apuestas ----------
create or replace function brocoli._week_ready(p_week date)
returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select not exists (select 1 from brocoli.excuse_days e where e.day between p_week and p_week + 6 and brocoli._excuse_status(e.id) = 'pending')
     and not exists (select 1 from brocoli.trials t where t.day between p_week and p_week + 6 and brocoli._trial_status(t.id) = 'pending')
     and not exists (select 1 from brocoli.excuses x where x.day <= p_week + 6 and coalesce(x.day_end, x.day) >= p_week and x.appeal_at is null
                        and x.created_at > now() - interval '96 hours' and brocoli._excuse_status(x.id) = 'rejected')
     and not exists (select 1 from brocoli.trials t where t.day between p_week and p_week + 6 and t.appeal_at is null
                        and t.created_at > now() - interval '96 hours' and brocoli._trial_status(t.id) = 'guilty');
$$;
create or replace function brocoli._week_label(p_week date)
returns text
language sql immutable set search_path = brocoli
as $$ select to_char(p_week, case when extract(month from p_week) <> extract(month from p_week + 6) then 'FMDD/MM' else 'FMDD' end) || '–' || to_char(p_week + 6, 'FMDD/MM') $$;

-- ---------- Pagar los duelos de una semana ----------
create or replace function brocoli._duels_settle(p_week date)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare msg text;
begin
  update brocoli.duels d set n1 = (select count(distinct c.day) from brocoli.valid_checkins c where c.player = d.player and c.day between p_week and p_week + 6),
                             n2 = (select count(distinct c.day) from brocoli.valid_checkins c where c.player = d.rival  and c.day between p_week and p_week + 6)
   where d.week = p_week and d.status = 'on';
  -- De vacaciones o lesionado 3 días o más: no hay duelo, igual que en las apuestas
  update brocoli.duels d set settled_at = now(),
         status = case when a.away then 'void' when d.n1 = d.n2 then 'tie' else 'won' end,
         winner = case when a.away or d.n1 = d.n2 then null when d.n1 > d.n2 then d.player else d.rival end
    from (select y.id, exists (select 1 from brocoli.excuses x where x.player in (y.player, y.rival) and x.day_end is not null and brocoli._excuse_status(x.id) <> 'rejected'
                                  and least(x.day_end, p_week + 6) - greatest(x.day, p_week) >= 2) as away
            from brocoli.duels y where y.week = p_week and y.status = 'on') a
   where d.id = a.id;
  select string_agg(E'\n' || d.player || ' ' || d.n1 || ' – ' || d.n2 || ' ' || d.rival || ': ' ||
           case d.status when 'void' then 'anulado, había alguien de baja' when 'tie' then 'empate, no paga nadie'
                else d.winner || ' gana ' || coalesce(d.stake || ' brocoins', '«' || d.prize || '»') end, '' order by d.created_at)
    into msg from brocoli.duels d where d.week = p_week and d.settled_at = now();
  if msg is not null then
    insert into brocoli.messages (player, body) select name, left('⚔️ Duelos ' || brocoli._week_label(p_week) || msg, 500) from brocoli.players order by pos nulls last, created_at, name limit 1;
  end if;
end;
$$;

-- ---------- Cada 15 minutos, junto a las apuestas ----------
create or replace function brocoli._duels_tick()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  local timestamp := now() at time zone 'Europe/Madrid'; today date := local::date; h int := extract(hour from local); s0 date := brocoli._season_start(); base date;
  r record; msg text;
begin
  perform pg_advisory_xact_lock(hashtext('brocoli-duels'));
  -- Los que nadie contestó: se devuelve lo apartado
  update brocoli.duels set status = 'out' where status = 'sent' and week + 1 < today;
  if h between 12 and 22 then
    for r in select distinct week from brocoli.duels where status = 'on' and week + 8 <= today order by week loop
      if brocoli._week_ready(r.week) then perform brocoli._duels_settle(r.week); end if;
    end loop;
  end if;

  -- Semana loca: la siguiente cae 2, 3 o 4 semanas después de la última, por sorteo (la primera de la temporada, no).
  -- La regla, entre las que menos han salido: las nuevas van antes, y nunca una de las dos últimas
  if today between s0 and brocoli._season_end() then
    delete from brocoli.crazy_weeks where announced_at is null and week + 2 < today;    -- no se pudo anunciar a tiempo: se sortea otra
    if not exists (select 1 from brocoli.crazy_weeks where announced_at is null) then
      select greatest(coalesce(max(week), s0 - 7), date_trunc('week', today)::date - 14) into base from brocoli.crazy_weeks;
      insert into brocoli.crazy_weeks (week, rule)
      select w.d, k.key
        from (select base + 7 * g as d from generate_series(2, 4) g where base + 7 * g >= today and base + 7 * g + 6 <= brocoli._season_end() order by random() limit 1) w,
             (select c.key from brocoli._crazy_rules() c where c.key not in (select rule from brocoli.crazy_weeks order by week desc limit 2)
               order by (select count(*) from brocoli.crazy_weeks x where x.rule = c.key), random() limit 1) k;
    end if;
  end if;
  if h between 9 and 21 then
    for r in select c.week, u.name, u.txt from brocoli.crazy_weeks c join brocoli._crazy_rules() u on u.key = c.rule where c.announced_at is null and today between c.week and c.week + 2 loop
      update brocoli.crazy_weeks set announced_at = now() where week = r.week;
      insert into brocoli.messages (player, body) select name, '🎲 Semana loca: ' || r.name || E'\n' || r.txt || '. Vale hasta el domingo.' from brocoli.players order by pos nulls last, created_at, name limit 1;
    end loop;
  end if;
  if h between 12 and 22 then
    for r in select c.week, c.rule, u.name from brocoli.crazy_weeks c join brocoli._crazy_rules() u on u.key = c.rule where c.announced_at is not null and c.settled_at is null and c.week + 8 <= today order by c.week loop
      if brocoli._week_ready(r.week) then
        insert into brocoli.crazy_pays (week, player, amount) select r.week, c.name, c.amount from brocoli._crazy_calc(r.rule, r.week) c where c.amount > 0 on conflict do nothing;
        update brocoli.crazy_weeks set settled_at = now() where week = r.week;
        select string_agg(player || ' ' || amount, ', ' order by amount desc, player) into msg from brocoli.crazy_pays where week = r.week;
        insert into brocoli.messages (player, body)
        select name, left('🎲 Semana loca pagada: ' || r.name || E'\n' || coalesce('Se llevan brocoins: ' || msg, 'No ha cobrado nadie. Ni un brocoin'), 500) from brocoli.players order by pos nulls last, created_at, name limit 1;
      end if;
    end loop;
  end if;
end;
$$;

-- Se engancha a la tarea de las apuestas. Si algo falla aquí, las apuestas siguen igual
do $$
declare f text := pg_get_functiondef('brocoli._bets_tick()'::regprocedure); a text := 'begin perform brocoli._futures_tick();';
begin
  if f not like '%_duels_tick%' then
    if position(a in f) = 0 then raise exception 'No encuentro el principio de _bets_tick. ¿Está ejecutada la v26?'; end if;
    execute replace(f, a, E'begin perform brocoli._duels_tick(); exception when others then raise warning ''duelos: %'', sqlerrm; end;\n  ' || a);
  end if;
end $$;

-- ---------- Lo que ve cada uno: lo de la tienda, más los duelos y la semana loca ----------
create or replace function brocoli._duels_state()
returns jsonb
language sql stable security definer set search_path = brocoli
as $$
  select jsonb_build_object(
    'duels', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'player', player, 'rival', rival, 'week', week, 'stake', stake, 'prize', prize, 'status', status, 'winner', winner,
                'n1', n1, 'n2', n2, 'created_at', created_at, 'paid_at', paid_at) order by created_at desc), '[]')
                from brocoli.duels where week > brocoli._bet_today() - 35 or (status = 'won' and prize is not null and paid_at is null)),
    'crazy', (select coalesce(jsonb_agg(jsonb_build_object('week', c.week, 'rule', c.rule, 'settled_at', c.settled_at,
                'pays', (select coalesce(jsonb_object_agg(p.player, p.amount), '{}') from brocoli.crazy_pays p where p.week = c.week)) order by c.week desc), '[]')
                from brocoli.crazy_weeks c where c.announced_at is not null));
$$;
do $$
declare f text := pg_get_functiondef('brocoli.shop_state(text,text)'::regprocedure); g text;
begin
  if f not like '%_duels_state%' then
    g := replace(f, 'return jsonb_build_object(', 'return brocoli._duels_state() || jsonb_build_object(');
    if g = f then raise exception 'No encuentro shop_state. ¿Está ejecutada la v29?'; end if;
    execute g;
  end if;
  -- Nadie puede escribir un mensaje que parezca de un duelo o de la semana loca
  foreach g in array array['shop_buy(text,text,text,text,text)', 'send_message(text,text,text,text,bigint)'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    if f like '%⚔️ Duelo%' then continue; end if;
    if position('|😈 Reto)' in f) = 0 then raise exception 'No encuentro los encabezados en %', g; end if;
    execute replace(f, '|😈 Reto)', '|😈 Reto|⚔️ Duelo|🎲 Semana loca)');
  end loop;
  -- La copia de seguridad no destapa la semana loca que aún es secreta
  f := pg_get_functiondef('brocoli._backup_data()'::regprocedure);
  if f not like '%crazy_weeks%' then
    g := replace(replace(f, 'when t = ''shop_orders''', 'when t = ''crazy_weeks'' then '' where x.announced_at is not null'' when t = ''shop_orders'''), '''version'', 29', '''version'', 30');
    if g = f then raise exception 'No encuentro _backup_data. ¿Está ejecutada la v29?'; end if;
    execute g;
  end if;
end $$;

-- ---------- Avisos y recuento de mensajes: los automáticos no son de nadie ----------
create or replace view brocoli.message_counts with (security_invoker = true) as
  select player, count(*)::int as n from brocoli.messages
   where body is null or (body not like '📋 Resumen%' and body not like '🎰 Apuestas%' and body not like '⚔️ Duelos%' and body not like '🎲 Semana loca%')
   group by player;
grant select on brocoli.message_counts to anon, authenticated;

create or replace function brocoli._push_on_message()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare txt text := btrim(coalesce(new.body, ''));
begin
  if txt like '🛋️ Toque para %' then return new; end if;
  if txt ~ '^(📋 Resumen|🎰 Apuestas|⚔️ Duelos|🎲 Semana loca)' then
    perform brocoli._push('chat',
      array(select name from brocoli.players),
      case when txt like '📋%' then '📋 Resumen de la semana' when txt like '🎰%' then '🎰 Apuestas pagadas' when txt like '🎲%' then split_part(txt, E'\n', 1) else '⚔️ Duelos terminados' end,
      coalesce(nullif(split_part(txt, E'\n', 2), ''), 'Ya está el resumen en el chat'),
      case when txt like '📋%' then './?go=chat' when txt like '🎰%' then './?go=bets' when txt like '🎲%' then './?go=crazy' else './?go=duels' end);
    return new;
  end if;
  perform brocoli._push('chat',
    array(select name from brocoli.players where name <> new.player),
    'Pelo Brócoli de ' || new.player || ':',
    case when txt = '' then '📷 Foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    case when txt like '⚔️ Duelo%' then './?go=duels' else './?go=chat' end);
  return new;
end;
$$;

revoke all on function brocoli._crazy_rules(), brocoli._crazy_calc(text, date), brocoli._bet_raw(text), brocoli._week_ready(date), brocoli._week_label(date), brocoli._duels_settle(date), brocoli._duels_tick(),
  brocoli._duels_state(), brocoli._push_on_message(), brocoli.duel_new(text, text, text, int, text), brocoli.duel_answer(text, text, uuid, boolean), brocoli.duel_cancel(text, text, uuid), brocoli.duel_paid(text, text, uuid) from public, anon, authenticated;
grant execute on function brocoli.duel_new(text, text, text, int, text), brocoli.duel_answer(text, text, uuid, boolean), brocoli.duel_cancel(text, text, uuid), brocoli.duel_paid(text, text, uuid) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true"
select to_regclass('brocoli.duels') is not null and to_regclass('brocoli.crazy_weeks') is not null
   and pg_get_functiondef('brocoli._bets_tick()'::regprocedure) like '%_duels_tick%'
   and pg_get_functiondef('brocoli.shop_state(text,text)'::regprocedure) like '%_duels_state%'
   and pg_get_functiondef('brocoli.send_message(text,text,text,text,bigint)'::regprocedure) like '%⚔️ Duelo%' as duelos;
