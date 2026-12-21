-- =================================================================
--  TEAM BRÓCOLI · migración v10: apuestas con puntos ficticios 🎰
--  Ejecutar UNA vez en Supabase > SQL Editor (se puede repetir).
--  Cuotas, cierre y pagos los calcula la base de datos: la app solo
--  manda la selección. No toca faltas, ranking ni la cena.
--   · Se apuesta de lunes a martes 23:59 (hora de Madrid).
--   · Se paga desde el martes siguiente a las 9:00, cuando ya no se
--     puede fichar el domingo y no quedan juicios de esa semana.
-- =================================================================

create table if not exists brocoli.bet_weeks (
  week       date primary key,             -- lunes
  closes_at  timestamptz not null,
  reminded   boolean not null default false,
  counts     jsonb,                        -- {jugador: entrenos} al pagar
  titles     jsonb,                        -- [{key, names, text}]
  settled_at timestamptz
);
create table if not exists brocoli.bet_markets (
  week   date not null references brocoli.bet_weeks(week) on delete cascade,
  key    text not null,                    -- falla:Alex, duelo:John:Greg…
  kind   text not null check (kind in ('falla','cumple','mas','cero','mvp','duelo','total')),
  a      text, b text, line int,
  label  text not null,
  odds   numeric(6,2) not null,
  result text check (result in ('won','lost','void')),
  pos    int not null,
  primary key (week, key)
);
create table if not exists brocoli.bets (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on delete cascade,
  week       date not null references brocoli.bet_weeks(week) on delete cascade,
  stake      int not null check (stake >= 10),
  odds       numeric(8,2) not null,
  legs       text[] not null,
  status     text not null default 'open' check (status in ('open','won','lost','void')),
  payout     int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists bets_week on brocoli.bets(week);
create table if not exists brocoli.bet_porra (
  week   date not null references brocoli.bet_weeks(week) on delete cascade,
  player text not null references brocoli.players(name) on delete cascade,
  guess  jsonb not null,                   -- {jugador: entrenos}
  hits   int, prize int not null default 0,
  primary key (week, player)
);
-- Puntos que se reparten sin apostar: los 1.000 del principio y los 100 de cada lunes
create table if not exists brocoli.bet_grants (
  player text not null references brocoli.players(name) on delete cascade,
  week   date not null references brocoli.bet_weeks(week) on delete cascade,
  amount int not null,
  primary key (player, week)
);
create table if not exists brocoli.bet_powers (
  month   text primary key,                -- AAAA-MM
  winner  text not null references brocoli.players(name) on delete cascade,
  loser   text not null references brocoli.players(name) on delete cascade,
  net     int not null,
  kind    text check (kind in ('mote','reto','sentencia')),
  body    text,
  used_at timestamptz, done_at timestamptz
);
-- Nadie lee estas tablas directamente: las apuestas ajenas son secretas hasta el cierre
do $$
declare t text;
begin
  foreach t in array array['bet_weeks','bet_markets','bets','bet_porra','bet_grants','bet_powers'] loop
    execute format('alter table brocoli.%I enable row level security', t);
    execute format('revoke all on brocoli.%I from anon, authenticated', t);
  end loop;
end $$;

-- -----------------------------------------------------------------
-- CUENTAS
-- -----------------------------------------------------------------
create or replace function brocoli._bet_today() returns date
language sql stable as $$ select (now() at time zone 'Europe/Madrid')::date $$;

create or replace function brocoli._bet_balance(p_player text) returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0))::int;
$$;

-- Lo ganado o perdido en semanas ya pagadas (sin los puntos regalados)
create or replace function brocoli._bet_net(p_player text, p_from date, p_to date) returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(b.payout - b.stake) from brocoli.bets b join brocoli.bet_weeks w using (week)
                     where b.player = p_player and w.settled_at is not null and b.week between p_from and p_to), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player and week between p_from and p_to), 0))::int;
$$;

-- Mismo resultado que verdict() en la app: pending | accepted | rejected
create or replace function brocoli._excuse_status(p_id uuid) returns text
language plpgsql stable security definer set search_path = brocoli
as $$
declare e brocoli.excuses; r int; y int; n int; need int;
begin
  select * into e from brocoli.excuses where id = p_id;
  r := case when e.appeal_at is null then 1 else 2 end;
  select count(*) filter (where accept), count(*) filter (where not accept) into y, n
    from brocoli.excuse_votes where excuse_id = p_id and round = r;
  select (count(*) - 1) / 2 + 1 into need from brocoli.players;
  if n >= need then return 'rejected'; end if;
  if y >= need then return 'accepted'; end if;
  if now() <= coalesce(e.appeal_at, e.created_at) + interval '48 hours' then return 'pending'; end if;
  return case when n > y then 'rejected' else 'accepted' end;
end;
$$;

-- Probabilidad de entrenar k días de 7 con probabilidad diaria p
create or replace function brocoli._bet_binom(k int, p float8) returns float8
language sql immutable as $$ select (array[1,7,21,35,35,21,7,1])[k + 1] * power(p, k) * power(1 - p, 7 - k) $$;

create or replace function brocoli._bet_odds(p float8) returns numeric
language sql immutable as $$ select round(least(15, greatest(1.05, 0.95 / greatest(p, 0.0001)))::numeric, 2) $$;

-- -----------------------------------------------------------------
-- ABRIR LA SEMANA: mercados con cuota según las últimas 8 semanas
-- -----------------------------------------------------------------
create or replace function brocoli._bets_open()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := brocoli._bet_today();
  mon   date := today - (extract(isodow from today)::int - 1);
  ends  timestamptz := (mon + 2)::timestamp at time zone 'Europe/Madrid';
  prev  date;
  since date;
  span  int;
  pl    text[];          -- jugadores, de más a menos constantes
  pr    float8[];
  np    int; i int; j int; k int; t int; x int := 0; line int;
  acc   float8; win float8; lose float8; q float8;
  dist  float8[]; nxt float8[];
begin
  if now() >= ends or exists (select 1 from brocoli.bet_weeks where week = mon) then return; end if;
  perform pg_advisory_xact_lock(hashtext('brocoli-bets'));
  if exists (select 1 from brocoli.bet_weeks where week = mon) then return; end if;
  select max(week) into prev from brocoli.bet_weeks where week < mon;
  insert into brocoli.bet_weeks (week, closes_at) values (mon, ends);

  -- 1.000 para empezar; después 100 cada lunes, salvo a quien no jugó la semana anterior
  insert into brocoli.bet_grants (player, week, amount)
  select p.name, mon, case when not exists (select 1 from brocoli.bet_grants g where g.player = p.name) then 1000 else 100 end
    from brocoli.players p
   where not exists (select 1 from brocoli.bet_grants g where g.player = p.name)
      or prev is null
      or exists (select 1 from brocoli.bets b where b.player = p.name and b.week = prev)
      or exists (select 1 from brocoli.bet_porra o where o.player = p.name and o.week = prev);

  -- Probabilidad diaria: su historial mezclado con una media (pesa como 2 semanas)
  select greatest(mon - 56, min(day)) into since from brocoli.checkins where day < mon;
  span := coalesce(mon - since, 0);
  select array_agg(name order by p desc, name), array_agg(p order by p desc, name) into pl, pr from (
    select p.name, ((select count(distinct c.day) from brocoli.checkins c where c.player = p.name and c.day >= since and c.day < mon) + 6.0)
                   / (span + 14) as p
      from brocoli.players p) s;
  np := cardinality(pl);

  for i in 1..np loop
    q := 0; for k in 0..2 loop q := q + brocoli._bet_binom(k, pr[i]); end loop;
    acc := q + brocoli._bet_binom(3, pr[i]);
    insert into brocoli.bet_markets (week, key, kind, a, line, label, odds, pos) values
      (mon, 'falla:'  || pl[i], 'falla',  pl[i], null, pl[i] || ' falla la semana',     brocoli._bet_odds(q),       i * 10),
      (mon, 'cumple:' || pl[i], 'cumple', pl[i], null, pl[i] || ' cumple la semana',    brocoli._bet_odds(1 - q),   i * 10 + 1),
      (mon, 'mas:'    || pl[i], 'mas',    pl[i], 3,    pl[i] || ' hace más de 3 entrenos', brocoli._bet_odds(1 - acc), i * 10 + 2),
      (mon, 'cero:'   || pl[i], 'cero',   pl[i], null, pl[i] || ' no pisa el gym',      brocoli._bet_odds(brocoli._bet_binom(0, pr[i])), i * 10 + 3);
    -- MVP: el que más días va (si empatan, ganan todos los empatados)
    win := 0;
    for k in 1..7 loop
      q := brocoli._bet_binom(k, pr[i]);
      for j in 1..np loop
        if j <> i then
          acc := 0; for t in 0..k loop acc := acc + brocoli._bet_binom(t, pr[j]); end loop;
          q := q * acc;
        end if;
      end loop;
      win := win + q;
    end loop;
    insert into brocoli.bet_markets (week, key, kind, a, label, odds, pos)
    values (mon, 'mvp:' || pl[i], 'mvp', pl[i], pl[i] || ' es quien más va', brocoli._bet_odds(win), 1000 + i);
  end loop;

  -- Duelos entre los de nivel parecido (si empatan, se devuelve)
  i := 1;
  while np >= 2 and i <= np loop
    if i = np then i := np - 1; end if;
    win := 0; lose := 0;
    for k in 0..7 loop for t in 0..7 loop
      q := brocoli._bet_binom(k, pr[i]) * brocoli._bet_binom(t, pr[i + 1]);
      if k > t then win := win + q; elsif t > k then lose := lose + q; end if;
    end loop; end loop;
    insert into brocoli.bet_markets (week, key, kind, a, b, label, odds, pos) values
      (mon, 'duelo:' || pl[i] || ':' || pl[i + 1], 'duelo', pl[i], pl[i + 1], pl[i] || ' va más días que ' || pl[i + 1], brocoli._bet_odds(win / (win + lose)), 2000 + i * 2),
      (mon, 'duelo:' || pl[i + 1] || ':' || pl[i], 'duelo', pl[i + 1], pl[i], pl[i + 1] || ' va más días que ' || pl[i], brocoli._bet_odds(lose / (win + lose)), 2001 + i * 2);
    i := i + 2;
  end loop;

  -- Total del grupo
  dist := array[1.0::float8]; acc := 0;
  for i in 1..np loop
    acc := acc + 7 * pr[i];
    nxt := array_fill(0::float8, array[cardinality(dist) + 7]);
    for j in 1..cardinality(dist) loop for k in 0..7 loop
      nxt[j + k] := nxt[j + k] + dist[j] * brocoli._bet_binom(k, pr[i]);
    end loop; end loop;
    dist := nxt;
  end loop;
  line := floor(acc + 0.5)::int; win := 0;
  for j in line + 2..cardinality(dist) loop win := win + dist[j]; end loop; -- dist[1] = 0 entrenos
  insert into brocoli.bet_markets (week, key, kind, line, label, odds, pos)
  values (mon, 'total', 'total', line, 'El grupo suma más de ' || line || ' entrenos', brocoli._bet_odds(win), 3000);
end;
$$;

-- -----------------------------------------------------------------
-- PAGAR LA SEMANA, repartir títulos y dar el poder del mes
-- -----------------------------------------------------------------
create or replace function brocoli._bets_settle(p_week date)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  cnt    jsonb; miss jsonb; best int; total int;
  tit    jsonb := '[]'; ym text := to_char(p_week, 'YYYY-MM');
  names  text[]; v numeric; msg text; w text; l text; n int;
begin
  perform 1 from brocoli.bet_weeks where week = p_week and settled_at is null for update;
  if not found then return; end if;

  with d as (
    select p.name,
      (select count(distinct c.day) from brocoli.checkins c where c.player = p.name and c.day between p_week and p_week + 6)::int as n,
      (select count(*) from brocoli.excuses e where e.player = p.name and e.day between p_week and p_week + 6
          and brocoli._excuse_status(e.id) <> 'rejected'
          and not exists (select 1 from brocoli.checkins c where c.player = p.name and c.day = e.day))::int as j
      from brocoli.players p)
  select jsonb_object_agg(name, d.n), jsonb_object_agg(name, greatest(0, 3 - d.j - d.n)), max(d.n), sum(d.n)
    into cnt, miss, best, total from d;

  update brocoli.bet_markets m set result = case m.kind
      when 'falla'  then case when (miss->>m.a)::int > 0 then 'won' else 'lost' end
      when 'cumple' then case when (miss->>m.a)::int = 0 then 'won' else 'lost' end
      when 'mas'    then case when (cnt->>m.a)::int > m.line then 'won' else 'lost' end
      when 'cero'   then case when (cnt->>m.a)::int = 0 then 'won' else 'lost' end
      when 'mvp'    then case when best > 0 and (cnt->>m.a)::int = best then 'won' else 'lost' end
      when 'duelo'  then case when (cnt->>m.a)::int = (cnt->>m.b)::int then 'void' when (cnt->>m.a)::int > (cnt->>m.b)::int then 'won' else 'lost' end
      when 'total'  then case when total > m.line then 'won' else 'lost' end end
   where m.week = p_week;

  -- Un empate en un duelo cuenta como cuota 1
  update brocoli.bets b set status = r.st, odds = case when r.st = 'won' then r.o else b.odds end,
         payout = case r.st when 'won' then round(b.stake * r.o) when 'void' then b.stake else 0 end
    from (select x.id,
            case when bool_or(m.result = 'lost') then 'lost' when bool_and(m.result = 'void') then 'void' else 'won' end as st,
            least(100, round(exp(sum(case when m.result = 'won' then ln(m.odds) else 0 end)), 2)) as o
            from brocoli.bets x join brocoli.bet_markets m on m.week = x.week and m.key = any(x.legs)
           where x.week = p_week group by x.id) r
   where b.id = r.id;

  -- Porra: más aciertos exactos y, si empatan, menos error. Bote de 500 si juegan al menos dos
  update brocoli.bet_porra o set hits = (select count(*) from jsonb_each_text(o.guess) g where g.value::int = (cnt->>g.key)::int) where week = p_week;
  if (select count(*) from brocoli.bet_porra where week = p_week) >= 2 then
    with s as (select player, rank() over (order by hits desc,
                 (select sum(abs(g.value::int - coalesce((cnt->>g.key)::int, 0))) from jsonb_each_text(guess) g)) as r
                 from brocoli.bet_porra where week = p_week)
    update brocoli.bet_porra o set prize = 500 / (select count(*) from s where r = 1)
     where o.week = p_week and o.player in (select player from s where r = 1);
  end if;
  update brocoli.bet_weeks set settled_at = now(), counts = cnt where week = p_week;

  -- Títulos de la semana
  select max(brocoli._bet_net(name, p_week, p_week)) into v from brocoli.players;
  if v > 0 then
    select array_agg(name) into names from brocoli.players where brocoli._bet_net(name, p_week, p_week) = v;
    tit := tit || jsonb_build_object('key', 'tahur', 'names', names, 'text', '+' || v || ' puntos');
  end if;
  select max(c) into v from (select count(*) c from brocoli.bets where week = p_week group by player) s;
  if v >= 2 then
    select array_agg(player) into names from (select player from brocoli.bets where week = p_week group by player having count(*) = v) s;
    tit := tit || jsonb_build_object('key', 'freno', 'names', names, 'text', v || ' apuestas');
  end if;
  select min(brocoli._bet_net(name, p_week, p_week)) into v from brocoli.players;
  if v < 0 then
    select array_agg(name) into names from brocoli.players where brocoli._bet_net(name, p_week, p_week) = v;
    tit := tit || jsonb_build_object('key', 'arruinado', 'names', names, 'text', v || ' puntos');
  end if;
  select max(odds) into v from brocoli.bets where week = p_week and status = 'won';
  if v is not null then
    select array_agg(distinct player) into names from brocoli.bets where week = p_week and status = 'won' and odds = v;
    tit := tit || jsonb_build_object('key', 'vidente', 'names', names, 'text', 'cuota ' || v);
  end if;
  select array_agg(name) into names from brocoli.players p
   where not exists (select 1 from brocoli.bets where week = p_week and player = p.name)
     and not exists (select 1 from brocoli.bet_porra where week = p_week and player = p.name);
  if names is not null then
    tit := tit || jsonb_build_object('key', 'gallina', 'names', names, 'text', 'no jugó: sin los 100 puntos');
  end if;
  update brocoli.bet_weeks set titles = tit where week = p_week;

  -- Resultado en el chat, solo si alguien jugó
  if exists (select 1 from brocoli.bets where week = p_week) or exists (select 1 from brocoli.bet_porra where week = p_week) then
    msg := '🎰 Apuestas ' || extract(day from p_week) || '–' || to_char(p_week + 6, 'FMDD/MM');
    select msg || coalesce(string_agg(E'\n' || case t->>'key' when 'tahur' then '🎰 El Tahúr' when 'freno' then '🎲 El Sin Freno'
             when 'arruinado' then '💸 El Arruinado' when 'vidente' then '🔮 El Vidente' else '🐔 El Gallina' end
             || ': ' || (select string_agg(x, ', ') from jsonb_array_elements_text(t->'names') x) || ' (' || (t->>'text') || ')', ''), '')
      into msg from jsonb_array_elements(tit) t;
    select string_agg(player, ', ') into w from brocoli.bet_porra where week = p_week and prize > 0;
    if w is not null then msg := msg || E'\n🎯 Porra: ' || w; end if;
    insert into brocoli.messages (player, body)
    select name, left(msg, 500) from brocoli.players order by created_at, name limit 1;
  end if;

  -- Poder del mes: al pagar la última semana del mes
  if to_char(p_week + 7, 'YYYY-MM') <> ym and not exists (
       select 1 from brocoli.bet_weeks where to_char(week, 'YYYY-MM') = ym and settled_at is null) then
    select name, brocoli._bet_net(name, (ym || '-01')::date, p_week) into w, n from brocoli.players
     order by 2 desc, brocoli._bet_balance(name) desc, name limit 1;
    select name into l from brocoli.players where name <> w
     order by brocoli._bet_net(name, (ym || '-01')::date, p_week), brocoli._bet_balance(name), name limit 1;
    if n > 0 and l is not null then
      insert into brocoli.bet_powers (month, winner, loser, net) values (ym, w, l, n) on conflict do nothing;
      if found then
        perform brocoli._push('chat', array[w], '👑 Tienes el poder del mes', 'Has ganado las apuestas del mes. Entra y elige qué le toca a ' || l || '.', './?go=bets');
      end if;
    end if;
  end if;
end;
$$;

-- Cada 15 minutos: abre, recuerda y paga lo que toque
create or replace function brocoli._bets_tick()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare local timestamp := now() at time zone 'Europe/Madrid'; r record;
begin
  perform brocoli._bets_open();
  -- Martes a las 20:00, a quien no haya jugado
  if extract(isodow from local) = 2 and extract(hour from local) >= 20 then
    for r in update brocoli.bet_weeks set reminded = true where not reminded and closes_at > now() returning week loop
      perform brocoli._push('reminder',
        array(select name from brocoli.players p
               where not exists (select 1 from brocoli.bets where week = r.week and player = p.name)
                 and not exists (select 1 from brocoli.bet_porra where week = r.week and player = p.name)),
        '🐔 ¿No apuestas?', 'Se cierra hoy a las 23:59. Si no juegas, te quedas sin los 100 puntos del lunes.', './?go=bets');
    end loop;
  end if;
  if extract(hour from local) between 9 and 22 then
    for r in select week from brocoli.bet_weeks w
              where settled_at is null and local::date >= week + 8
                and not exists (select 1 from brocoli.excuses e
                                 where e.day between w.week and w.week + 6 and brocoli._excuse_status(e.id) = 'pending')
              order by week loop
      perform brocoli._bets_settle(r.week);
    end loop;
  end if;
  -- El registro de tareas de pg_cron no se borra solo: se guardan 3 días de las nuestras
  if extract(hour from local) = 4 then
    begin
      delete from cron.job_run_details d using cron.job j
       where j.jobid = d.jobid and j.jobname like 'brocoli-%' and d.end_time < now() - interval '3 days';
    exception when others then raise warning 'limpieza de cron: %', sqlerrm;
    end;
  end if;
end;
$$;

-- -----------------------------------------------------------------
-- LO QUE USA LA APP
-- -----------------------------------------------------------------
create or replace function brocoli.bets_state(p_name text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = brocoli
as $$
declare
  today date := brocoli._bet_today();
  mon   date := today - (extract(isodow from today)::int - 1);
  since date := mon - 14;   -- solo lo reciente, para gastar poca transferencia
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform brocoli._bets_open();
  return jsonb_build_object(
    'week', mon,
    'weeks', (select coalesce(jsonb_agg(jsonb_build_object('week', week, 'closes_at', closes_at, 'settled_at', settled_at,
                'counts', counts, 'titles', titles) order by week desc), '[]') from brocoli.bet_weeks where week >= since),
    'markets', (select coalesce(jsonb_agg(jsonb_build_object('week', week, 'key', key, 'kind', kind, 'a', a, 'b', b, 'line', line,
                'label', label, 'odds', odds, 'result', result) order by week desc, pos), '[]') from brocoli.bet_markets where week >= since),
    'bets', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'player', b.player, 'week', b.week, 'stake', b.stake, 'odds', b.odds,
                'legs', b.legs, 'status', b.status, 'payout', b.payout) order by b.created_at desc), '[]')
               from brocoli.bets b join brocoli.bet_weeks w using (week)
              where b.week >= since and (b.player = p_name or w.closes_at <= now())),
    'porra', (select coalesce(jsonb_agg(jsonb_build_object('player', o.player, 'week', o.week, 'guess', o.guess, 'hits', o.hits, 'prize', o.prize)
                order by o.hits desc nulls last, o.player), '[]')
               from brocoli.bet_porra o join brocoli.bet_weeks w using (week)
              where o.week >= since and (o.player = p_name or w.closes_at <= now())),
    -- Saldo de los demás sin contar lo que tienen apostado antes del cierre (daría pistas)
    'table', (select jsonb_agg(jsonb_build_object('player', p.name,
                'balance', brocoli._bet_balance(p.name) + case when p.name = p_name then 0 else
                   coalesce((select sum(b.stake) from brocoli.bets b join brocoli.bet_weeks w using (week)
                              where b.player = p.name and w.closes_at > now()), 0) end,
                'month', brocoli._bet_net(p.name, date_trunc('month', mon)::date, mon),
                'played', exists (select 1 from brocoli.bets b where b.player = p.name and b.week = mon)
                       or exists (select 1 from brocoli.bet_porra o where o.player = p.name and o.week = mon)))
               from brocoli.players p),
    'power', (select to_jsonb(x) from brocoli.bet_powers x order by month desc limit 1));
end;
$$;

create or replace function brocoli.place_bet(p_name text, p_pin text, p_legs text[], p_stake int)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare
  wk date; n int; o numeric; who text[]; new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- una apuesta cada vez: no gastar dos veces el saldo
  select week into wk from brocoli.bet_weeks where closes_at > now() order by week desc limit 1;
  if wk is null then raise exception 'Las apuestas están cerradas hasta el lunes'; end if;
  p_legs := array(select distinct unnest(p_legs));
  if cardinality(p_legs) not between 1 and 8 then raise exception 'Elige entre 1 y 8 selecciones'; end if;
  if p_stake is null or p_stake < 10 then raise exception 'Lo mínimo son 10 puntos'; end if;
  if p_stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos puntos'; end if;
  select count(*), least(100, round(exp(sum(ln(odds))), 2)) into n, o
    from brocoli.bet_markets where week = wk and key = any(p_legs);
  if n <> cardinality(p_legs) then raise exception 'Alguna apuesta ya no existe. Vuelve a entrar en Apuestas'; end if;
  if exists (select 1 from brocoli.bet_markets where week = wk and key = any(p_legs)
              and ((kind in ('falla', 'cero') and a = p_name) or (kind = 'duelo' and b = p_name))) then
    raise exception 'No puedes apostar contra ti';
  end if;
  select array_agg(x) into who from brocoli.bet_markets m, unnest(array[m.a, m.b]) x
   where m.week = wk and m.key = any(p_legs) and x is not null;
  if cardinality(who) <> (select count(distinct x) from unnest(who) x) then
    raise exception 'En una combinada cada jugador solo puede salir una vez';
  end if;
  if (select count(*) from brocoli.bet_markets where week = wk and key = any(p_legs) and kind = 'mvp') > 1 then
    raise exception 'En una combinada solo cabe un «quien más va»';
  end if;
  insert into brocoli.bets (player, week, stake, odds, legs) values (p_name, wk, p_stake, o, p_legs) returning id into new_id;
  return new_id;
end;
$$;

create or replace function brocoli.cancel_bet(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.bets b using brocoli.bet_weeks w
   where b.id = p_id and b.player = p_name and w.week = b.week and w.closes_at > now();
  if not found then raise exception 'Ya no se puede retirar'; end if;
end;
$$;

create or replace function brocoli.save_porra(p_name text, p_pin text, p_guess jsonb)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare wk date; g jsonb;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select week into wk from brocoli.bet_weeks where closes_at > now() order by week desc limit 1;
  if wk is null then raise exception 'La porra está cerrada hasta el lunes'; end if;
  if exists (select 1 from brocoli.players p where p.name <> p_name and coalesce(p_guess->>p.name, '') !~ '^[0-7]$') then
    raise exception 'Pon un número de 0 a 7 para cada compañero';
  end if;
  select jsonb_object_agg(p.name, (p_guess->>p.name)::int) into g from brocoli.players p where p.name <> p_name;
  insert into brocoli.bet_porra (week, player, guess) values (wk, p_name, g)
  on conflict (week, player) do update set guess = excluded.guess;
end;
$$;

create or replace function brocoli.use_power(p_name text, p_pin text, p_kind text, p_body text, p_target int default 3)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  pw  brocoli.bet_powers; txt text := trim(regexp_replace(coalesce(p_body, ''), '\s+', ' ', 'g'));
  today date := brocoli._bet_today(); mon date := today - (extract(isodow from today)::int - 1);
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into pw from brocoli.bet_powers order by month desc limit 1 for update;
  if not found or pw.winner <> p_name then raise exception 'El poder del mes no es tuyo'; end if;
  if pw.used_at is not null then raise exception 'Ya has usado el poder de este mes'; end if;
  if p_kind not in ('mote', 'reto', 'sentencia') then raise exception 'Elige un poder'; end if;
  if length(txt) < 2 or length(txt) > (case p_kind when 'mote' then 20 when 'reto' then 70 else 200 end) then
    raise exception 'El texto es demasiado corto o demasiado largo';
  end if;
  update brocoli.bet_powers set kind = p_kind, body = txt, used_at = now() where month = pw.month;
  if p_kind = 'reto' then
    insert into brocoli.challenges (title, kind, target, week_start, created_by)
    values ('👑 ' || txt, 'each', greatest(1, least(7, coalesce(p_target, 3))), mon + 7, p_name);
  end if;
  if p_kind = 'sentencia' then update brocoli.messages set pinned_at = null, pinned_by = null where pinned_at is not null; end if;
  insert into brocoli.messages (player, body, pinned_at, pinned_by) values (p_name,
    case p_kind when 'mote' then '👑 Poder del mes: durante una semana, ' || pw.loser || ' se llama «' || txt || '»'
                when 'reto' then '👑 Poder del mes: el reto de la semana que viene es «' || txt || '»'
                else '👑 Sentencia para ' || pw.loser || ': ' || txt end,
    case when p_kind = 'sentencia' then now() end, case when p_kind = 'sentencia' then p_name end);
end;
$$;

-- El ganador da por cumplida la sentencia
create or replace function brocoli.finish_power(p_name text, p_pin text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare pw brocoli.bet_powers;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into pw from brocoli.bet_powers order by month desc limit 1;
  if not found or pw.winner <> p_name or pw.kind is distinct from 'sentencia' or pw.done_at is not null then raise exception 'No hay ninguna sentencia tuya pendiente'; end if;
  update brocoli.bet_powers set done_at = now() where month = pw.month;
  update brocoli.messages set pinned_at = null, pinned_by = null where pinned_at is not null and body like '👑 Sentencia para %';
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['_bet_today()','_bet_balance(text)','_bet_net(text,date,date)','_excuse_status(uuid)','_bet_binom(int,float8)',
                           '_bet_odds(float8)','_bets_open()','_bets_settle(date)','_bets_tick()'] loop
    execute 'revoke all on function brocoli.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['bets_state(text,text)','place_bet(text,text,text[],int)','cancel_bet(text,text,uuid)',
                           'save_porra(text,text,jsonb)','use_power(text,text,text,text,int)','finish_power(text,text)'] loop
    execute 'grant execute on function brocoli.' || f || ' to anon, authenticated';
  end loop;
end $$;

-- El mensaje de resultados no cuenta como escrito por nadie (premio El Motivador)
create or replace view brocoli.message_counts with (security_invoker = true) as
  select player, count(*)::int as n from brocoli.messages
   where body is null or (body not like '📋 Resumen%' and body not like '🎰 Apuestas%')
   group by player;
grant select on brocoli.message_counts to anon, authenticated;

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
    '💬 ' || new.player,
    case when txt = '' then '📷 Ha mandado una foto'
         when new.photo_path is not null then '📷 ' || left(txt, 120)
         else left(txt, 140) end,
    './?go=chat');
  return new;
end;
$$;

select cron.unschedule('brocoli-apuestas') where exists (select 1 from cron.job where jobname = 'brocoli-apuestas');
select cron.schedule('brocoli-apuestas', '*/15 * * * *', 'select brocoli._bets_tick()');

notify pgrst, 'reload schema';

-- Comprobación: debe salir una fila con "brocoli-apuestas"
select jobname, schedule from cron.job where jobname = 'brocoli-apuestas';
