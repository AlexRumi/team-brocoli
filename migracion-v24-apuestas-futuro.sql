-- =================================================================
--  TEAM BRÓCOLI · migración v24: apuestas a futuro
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v23
--  (se puede repetir). No toca las apuestas de cada semana.
--   · De la temporada (hasta el 30 de septiembre) y de cada mes
--     (la primera semana). Las cuotas se renuevan cada lunes y cada
--     uno conserva la que cogió.
--   · Se pueden cerrar antes de tiempo, ganando o perdiendo, hasta una
--     semana antes del final. El precio cambia cada lunes.
--   · Se pagan solas al terminar, cuando no quedan juicios.
--   · Los puntos de las apuestas pasan a llamarse brocoins.
--   · No cuentan para los títulos ni para el poder del mes.
-- =================================================================
create table if not exists brocoli.bet_periods (
  period     text primary key,            -- '2027' (temporada) o '2027-01' (mes)
  opens      date not null,
  ends       date not null,
  closes_at  timestamptz not null,
  odds_week  date,                        -- lunes de las últimas cuotas
  settled_at timestamptz
);
create table if not exists brocoli.bet_future_odds (
  period text not null references brocoli.bet_periods(period) on delete cascade,
  kind   text not null check (kind in ('rey', 'loser', 'racha', 'fantasma', 'total')),
  a      text references brocoli.players(name) on update cascade on delete cascade,
  line   int,
  odds   numeric(6,2) not null,
  prob   float8 not null,                 -- sin el tope de 15, para el precio del cierre
  offered boolean not null default true,  -- false: ya no se ofrece, pero alguien la tiene
  pos    int not null
);
create unique index if not exists bet_future_odds_uno on brocoli.bet_future_odds (period, kind, coalesce(a, ''), coalesce(line, 0));
create table if not exists brocoli.bet_futures (
  id         uuid primary key default gen_random_uuid(),
  player     text not null references brocoli.players(name) on update cascade on delete cascade,
  period     text not null references brocoli.bet_periods(period) on delete cascade,
  kind       text not null,
  a          text references brocoli.players(name) on update cascade on delete cascade,
  line       int,
  stake      int not null check (stake between 10 and 500),
  odds       numeric(6,2) not null,
  status     text not null default 'open' check (status in ('open', 'won', 'lost', 'void', 'cash')),
  payout     int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists bet_futures_player on brocoli.bet_futures (player);
create index if not exists bet_futures_period on brocoli.bet_futures (period);
alter table brocoli.bet_periods     enable row level security;
alter table brocoli.bet_future_odds enable row level security;
alter table brocoli.bet_futures     enable row level security;
-- Nadie las lee directamente: solo a través de bets_state
revoke all on brocoli.bet_periods, brocoli.bet_future_odds, brocoli.bet_futures from public, anon, authenticated;

-- -----------------------------------------------------------------
-- CUENTAS: las mismas que hace la app (entrenos, faltas y racha)
-- -----------------------------------------------------------------
create or replace function brocoli._future_stats(p_from date, p_to date)
returns table (name text, n int, miss int, best int, run int, ghosts int)
language plpgsql stable security definer set search_path = brocoli
as $$
declare p record; w date; d1 date; d2 date; k int; j int; g int; since date;
begin
  for p in select pl.name as nm, (pl.created_at at time zone 'Europe/Madrid')::date as joined from brocoli.players pl loop
    name := p.nm; miss := 0; best := 0; run := 0;
    select count(distinct c.day) into n from brocoli.valid_checkins c where c.player = p.nm and c.day between greatest(p_from, brocoli._season_start()) and p_to;
    since := greatest(brocoli._season_start(), p.joined);
    w := date_trunc('week', since)::date;
    while w <= least(p_to, brocoli._season_end()) loop
      d1 := greatest(w, since); d2 := least(w + 6, brocoli._season_end());
      exit when d2 >= brocoli._first_open_day();
      select count(distinct c.day) into k from brocoli.valid_checkins c where c.player = p.nm and c.day between d1 and d2;
      select count(distinct e.day) into j from brocoli.excuse_days e
       where e.player = p.nm and e.day between d1 and d2 and brocoli._excuse_status(e.id) <> 'rejected'
         and not exists (select 1 from brocoli.valid_checkins c where c.player = p.nm and c.day = e.day);
      g := greatest(0, round(3 * (d2 - d1 + 1) / 7.0)::int - j);
      if d2 between p_from and p_to then
        miss := miss + greatest(0, g - k);
        if k < g then run := 0; elsif g > 0 or k > 0 then run := run + 1; end if;
        best := greatest(best, run);
      end if;
      w := w + 7;
    end loop;
    ghosts := (select count(*) from brocoli.plans x where x.player = p.nm and x.day <= p_to and x.cancelled_at is not null
                  and not exists (select 1 from brocoli.valid_checkins c where c.player = p.nm and c.day = x.day))
            + (select count(*) from brocoli.excuses e where e.player = p.nm and e.day <= p_to and brocoli._excuse_status(e.id) = 'rejected');
    return next;
  end loop;
end;
$$;

-- -----------------------------------------------------------------
-- CUOTAS: se juega el resto del periodo 1.000 veces y se cuenta quién gana
-- -----------------------------------------------------------------
create or replace function brocoli._futures_odds(p_period text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  sims constant int := 1000;
  per   brocoli.bet_periods;
  today date := (now() at time zone 'Europe/Madrid')::date;
  mon   date := date_trunc('week', today)::date;
  year  boolean := length(p_period) = 4;
  pl text[]; pr float8[]; n0 int[]; m0 int[]; b0 int[]; r0 int[]; g0 int[]; wk0 int[]; lam float8[];
  np int; nw int; off int[]; i int; w int; s int; t int; x int; y int; g int; av int; rem int; k int; ws date; we date;
  nn int[]; mm int[]; bb int[]; gg int[]; p float8; run int; tot int; mx int; q float8; l int; pos int := 0;
  wr int[]; wl int[]; wb int[]; wg int[]; tots int[] := '{}';
begin
  select * into per from brocoli.bet_periods where period = p_period for update;
  if not found or per.settled_at is not null then return; end if;   -- cerrado el plazo se siguen calculando, para poder cerrar apuestas
  select array_agg(f.name order by f.name), array_agg(brocoli._bet_rate(f.name, today) order by f.name), array_agg(f.n order by f.name), array_agg(f.miss order by f.name),
         array_agg(f.best order by f.name), array_agg(f.run order by f.name), array_agg(f.ghosts order by f.name),
         array_agg((select count(distinct c.day)::int from brocoli.valid_checkins c where c.player = f.name and c.day between mon and today) order by f.name)
    into pl, pr, n0, m0, b0, r0, g0, wk0 from brocoli._future_stats(per.opens, per.ends) f;
  np := cardinality(pl);
  if np is null then return; end if;
  nw := (per.ends - mon) / 7 + 1;
  -- Días ya justificados (vacaciones, lesiones) de cada uno en cada semana que queda
  select array_agg((select count(distinct e.day)::int from brocoli.excuse_days e where e.player = pl[a.i] and e.day between greatest(today, mon + 7 * (b.w - 1)) and mon + 7 * (b.w - 1) + 6
                      and brocoli._excuse_status(e.id) <> 'rejected') order by a.i, b.w)
    into off from generate_series(1, np) a(i), generate_series(1, nw) b(w);
  select array_agg((g0[i2] + 1.0) / ((today - per.opens) + 30) * (per.ends - today + 1) order by i2) into lam from generate_series(1, np) i2;
  wr := array_fill(0, array[np]); wl := wr; wb := wr; wg := wr;

  for s in 1..sims loop
    nn := n0; mm := m0; bb := b0; gg := g0; tot := 0;
    for i in 1..np loop
      -- Nadie es igual de constante todo el año: su ritmo varía en cada intento
      p := least(0.95, greatest(0.03, pr[i] + (case when year then 0.10 else 0.06 end) * sqrt(-2 * ln(1 - random())) * cos(2 * pi() * random())));
      run := r0[i];
      for w in 1..nw loop
        ws := mon + 7 * (w - 1); we := least(ws + 6, brocoli._season_end());
        av := off[(i - 1) * nw + w];
        rem := greatest(0, (we - greatest(ws, today) + 1) - av);
        x := 0; y := 0;
        k := least(rem, greatest(0, least(we, per.ends) - greatest(ws, today, per.opens) + 1));
        for t in 1..rem loop
          if random() < p then x := x + 1; if t <= k then y := y + 1; end if; end if;
        end loop;
        nn[i] := nn[i] + y;
        if w = 1 then x := x + wk0[i]; end if;
        if we <= per.ends then
          g := greatest(0, round(3 * (we - ws + 1) / 7.0)::int - av);
          if x < g then mm[i] := mm[i] + g - x; run := 0; elsif g > 0 or x > 0 then run := run + 1; if run > bb[i] then bb[i] := run; end if; end if;
        end if;
      end loop;
      tot := tot + nn[i];
      if year then q := exp(-lam[i]); p := random(); while p > q loop gg[i] := gg[i] + 1; p := p * random(); end loop; end if;
    end loop;
    select max(v) into mx from unnest(nn) v; for i in 1..np loop if nn[i] = mx then wr[i] := wr[i] + 1; end if; end loop;
    select max(v) into mx from unnest(mm) v; for i in 1..np loop if mm[i] = mx then wl[i] := wl[i] + 1; end if; end loop;
    if year then
      select max(v) into mx from unnest(bb) v; for i in 1..np loop if bb[i] = mx then wb[i] := wb[i] + 1; end if; end loop;
      select max(v) into mx from unnest(gg) v; for i in 1..np loop if gg[i] = mx then wg[i] := wg[i] + 1; end if; end loop;
      tots := tots || tot;
    end if;
  end loop;

  delete from brocoli.bet_future_odds where period = p_period;
  for i in 1..np loop
    insert into brocoli.bet_future_odds (period, kind, a, prob, odds, pos) values
      (p_period, 'rey',   pl[i], (wr[i] + 1.0) / (sims + np), 0, i),
      (p_period, 'loser', pl[i], (wl[i] + 1.0) / (sims + np), 0, 100 + i);
    if year then
      insert into brocoli.bet_future_odds (period, kind, a, prob, odds, pos) values
        (p_period, 'racha',    pl[i], (wb[i] + 1.0) / (sims + np), 0, 200 + i),
        (p_period, 'fantasma', pl[i], (wg[i] + 1.0) / (sims + np), 0, 300 + i);
    end if;
  end loop;
  if year then   -- más de X entrenos entre todos: una fácil, una normal y una difícil
    foreach q in array array[0.25, 0.5, 0.8] loop
      select 10 * round(percentile_cont(q) within group (order by v) / 10)::int into l from unnest(tots) v;
      select count(*) into k from unnest(tots) v where v > l;
      pos := pos + 1;
      insert into brocoli.bet_future_odds (period, kind, line, prob, odds, pos)
      values (p_period, 'total', l, (k + 1.0) / (sims + 2), 0, 400 + pos) on conflict do nothing;
    end loop;
    -- Las que alguien cogió otra semana y ya no se ofrecen
    insert into brocoli.bet_future_odds (period, kind, line, prob, odds, offered, pos)
    select p_period, 'total', f.line, ((select count(*) from unnest(tots) v where v > f.line) + 1.0) / (sims + 2), 0, false, 500
      from (select distinct line from brocoli.bet_futures where period = p_period and kind = 'total' and status = 'open') f on conflict do nothing;
  end if;
  update brocoli.bet_future_odds set odds = brocoli._bet_odds(prob) where period = p_period;
  update brocoli.bet_periods set odds_week = mon where period = p_period;
end;
$$;

-- -----------------------------------------------------------------
-- PAGAR un mes o la temporada
-- -----------------------------------------------------------------
create or replace function brocoli._futures_settle(p_period text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  per brocoli.bet_periods; r record; v record; year boolean := length(p_period) = 4; msg text; t text;
  mes text[] := array['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
begin
  select * into per from brocoli.bet_periods where period = p_period and settled_at is null for update;
  if not found then return; end if;
  -- Empate = ganan todos los empatados. Si nadie suma nada, se devuelve
  with s as (select * from brocoli._future_stats(per.opens, per.ends)),
  z as (select max(n) mn, max(miss) mm, max(best) mb, max(ghosts) mg, sum(n) tn from s)
  update brocoli.bet_futures f set status = o.st, payout = case o.st when 'won' then round(f.stake * f.odds) when 'void' then f.stake else 0 end
    from (select b.id, case
            when b.kind = 'total' then case when z.tn > b.line then 'won' else 'lost' end
            when (case b.kind when 'rey' then z.mn when 'loser' then z.mm when 'racha' then z.mb else z.mg end) = 0 then 'void'
            when (case b.kind when 'rey' then s.n = z.mn when 'loser' then s.miss = z.mm when 'racha' then s.best = z.mb else s.ghosts = z.mg end) then 'won'
            else 'lost' end as st
            from brocoli.bet_futures b cross join z left join s on s.name = b.a
           where b.period = p_period and b.status = 'open') o
   where f.id = o.id;
  update brocoli.bet_periods set settled_at = now() where period = p_period;
  delete from brocoli.bet_future_odds where period = p_period;

  if exists (select 1 from brocoli.bet_futures where period = p_period) then
    select string_agg(name, ', ') filter (where n = mn and mn > 0) as rey, string_agg(name, ', ') filter (where miss = mm and mm > 0) as los, max(mn) as mn, max(mm) as mm
      into r from (select s.*, max(n) over () mn, max(miss) over () mm from brocoli._future_stats(per.opens, per.ends) s) x;
    msg := '🎰 Apuestas ' || case when year then 'de la temporada' else 'de ' || mes[right(p_period, 2)::int] end;
    if r.rey is not null then msg := msg || E'\n👑 Más entrenos: ' || r.rey || ' (' || r.mn || ')'; end if;
    if r.los is not null then msg := msg || E'\n💀 Más faltas: ' || r.los || ' (' || r.mm || ')'; end if;
    select string_agg(player || ' ' || case when d > 0 then '+' else '' end || d, ', ' order by d desc) into t
      from (select player, sum(payout - stake) as d from brocoli.bet_futures where period = p_period group by player) y;
    msg := msg || E'\n💰 ' || t;
    insert into brocoli.messages (player, body) select name, left(msg, 500) from brocoli.players order by created_at, name limit 1;
  end if;
end;
$$;

-- Cada 15 minutos, junto a las de la semana: abre, renueva cuotas y paga
create or replace function brocoli._futures_tick()
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  local timestamp := now() at time zone 'Europe/Madrid'; today date := local::date; mon date := date_trunc('week', local)::date;
  s0 date := brocoli._season_start(); s1 date := brocoli._season_end(); o date; e date; r record;
begin
  if today between s0 and s1 then
    -- 270 días: del 4 de enero al 30 de septiembre
    insert into brocoli.bet_periods (period, opens, ends, closes_at)
    values (to_char(s0, 'YYYY'), s0, s1, (s0 + 270)::timestamp at time zone 'Europe/Madrid') on conflict do nothing;
    o := greatest(date_trunc('month', local)::date, s0); e := least((date_trunc('month', local) + interval '1 month - 1 day')::date, s1);
    if e - o >= 13 and today < o + 7 then
      insert into brocoli.bet_periods (period, opens, ends, closes_at)
      values (to_char(today, 'YYYY-MM'), o, e, (o + 7)::timestamp at time zone 'Europe/Madrid') on conflict do nothing;
    end if;
    for r in select period from brocoli.bet_periods where ends >= today and settled_at is null and odds_week is distinct from mon loop
      perform brocoli._futures_odds(r.period);
    end loop;
  end if;
  if extract(hour from local) between 12 and 22 then
    for r in select period from brocoli.bet_periods x where settled_at is null and today >= x.ends + 2
                and not exists (select 1 from brocoli.excuse_days d where d.day <= x.ends and brocoli._excuse_status(d.id) = 'pending')
                and not exists (select 1 from brocoli.trials t where t.day <= x.ends and brocoli._trial_status(t.id) = 'pending') order by ends, period desc loop
      perform brocoli._futures_settle(r.period);
    end loop;
  end if;
end;
$$;

-- -----------------------------------------------------------------
-- LO QUE USA LA APP
-- -----------------------------------------------------------------
create or replace function brocoli.place_future(p_name text, p_pin text, p_period text, p_kind text, p_a text, p_line int, p_stake int, p_odds numeric)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare o numeric; new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.players where name = p_name for update;   -- una apuesta cada vez: no gastar dos veces el saldo
  if not exists (select 1 from brocoli.bet_periods where period = p_period and closes_at > now() and settled_at is null) then
    raise exception 'El plazo de esa apuesta ya se ha cerrado';
  end if;
  if p_a = p_name then raise exception 'No puedes apostar sobre ti'; end if;
  if p_stake is null or p_stake < 10 then raise exception 'Lo mínimo son 10 brocoins'; end if;
  if p_stake > 500 then raise exception 'Como mucho, 500 brocoins en cada una'; end if;
  if p_stake > brocoli._bet_balance(p_name) then raise exception 'No tienes tantos brocoins'; end if;
  select odds into o from brocoli.bet_future_odds where period = p_period and kind = p_kind and a is not distinct from p_a and line is not distinct from p_line and offered;
  if o is null or o is distinct from round(p_odds, 2) then raise exception 'La cuota ha cambiado. Ciérralo y vuelve a mirarla'; end if;
  insert into brocoli.bet_futures (player, period, kind, a, line, stake, odds) values (p_name, p_period, p_kind, p_a, p_line, p_stake, o) returning id into new_id;
  return new_id;
end;
$$;

create or replace function brocoli.cancel_future(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.bet_futures where id = p_id and player = p_name and status = 'open' and created_at > now() - interval '10 minutes';
  if not found then raise exception 'Solo se puede retirar durante los 10 primeros minutos'; end if;
end;
$$;

-- Precio de cerrar ya: lo que cobraría por lo probable que es ahora, menos un 5 %. Null si no se puede
create or replace function brocoli._future_cash(p_id uuid)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select nullif(floor(f.stake * f.odds * o.prob * 0.95)::int, 0)
    from brocoli.bet_futures f
    join brocoli.bet_periods p using (period)
    join brocoli.bet_future_odds o on o.period = f.period and o.kind = f.kind and o.a is not distinct from f.a and o.line is not distinct from f.line
   where f.id = p_id and f.status = 'open' and p.settled_at is null
     and (now() at time zone 'Europe/Madrid')::date <= p.ends - 7;
$$;

create or replace function brocoli.cash_future(p_name text, p_pin text, p_id uuid, p_value int)
returns int
language plpgsql security definer set search_path = brocoli
as $$
declare v int;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  perform 1 from brocoli.bet_futures where id = p_id and player = p_name and status = 'open' for update;
  if not found then raise exception 'Esa apuesta ya no está en juego'; end if;
  v := brocoli._future_cash(p_id);
  if v is null then raise exception 'Ya no se puede cerrar: toca esperar al final'; end if;
  if v is distinct from p_value then raise exception 'El precio ha cambiado. Vuelve a mirarlo'; end if;
  update brocoli.bet_futures set status = 'cash', payout = v where id = p_id;
  return v;
end;
$$;

create or replace function brocoli._futures_state()
returns jsonb
language sql stable security definer set search_path = brocoli
as $$
  with p as (select * from brocoli.bet_periods where settled_at is null or settled_at > now() - interval '40 days')
  select jsonb_build_object(
    'periods', (select coalesce(jsonb_agg(jsonb_build_object('period', period, 'ends', ends, 'closes_at', closes_at, 'settled_at', settled_at) order by period desc), '[]') from p),
    'odds', (select coalesce(jsonb_agg(jsonb_build_object('period', o.period, 'kind', o.kind, 'a', o.a, 'line', o.line, 'odds', o.odds) order by o.period, o.pos), '[]')
               from brocoli.bet_future_odds o join p using (period) where o.offered and p.closes_at > now()),
    'bets', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'player', f.player, 'period', f.period, 'kind', f.kind, 'a', f.a, 'line', f.line, 'stake', f.stake,
                'odds', f.odds, 'status', f.status, 'payout', f.payout, 'cash', brocoli._future_cash(f.id), 'created_at', f.created_at) order by f.created_at desc), '[]')
               from brocoli.bet_futures f join p using (period)));
$$;

create or replace function brocoli._bet_balance(p_player text)
returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bet_futures where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0)
        + coalesce((select sum(case when player = p_player then 100 else -100 end) from brocoli.trials
                     where p_player in (player, accuser) and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;

-- Enganchar las de futuro a lo que ya hay
do $$
declare f text; a text;
begin
  f := pg_get_functiondef('brocoli.bets_state(text,text)'::regprocedure);
  if f not like '%_futures_state%' then
    a := 'from brocoli.bet_powers x order by month desc limit 1));';
    if position(a in f) = 0 then raise exception 'No encuentro el final de bets_state'; end if;
    execute replace(f, a, 'from brocoli.bet_powers x order by month desc limit 1), ''futures'', brocoli._futures_state());');
  end if;
  f := pg_get_functiondef('brocoli._bets_tick()'::regprocedure);
  if f not like '%_futures_tick%' then
    a := '  perform brocoli._bets_open();';
    if position(a in f) = 0 then raise exception 'No encuentro el principio de _bets_tick'; end if;
    -- Si las de futuro fallan, las de la semana siguen
    execute replace(f, a, a || E'\n  begin perform brocoli._futures_tick(); exception when others then raise warning ''apuestas a futuro: %'', sqlerrm; end;');
  end if;
end $$;

-- «brocoins» en lugar de «puntos» en los avisos, los errores y los títulos
do $$
declare g text; f text;
begin
  foreach g in array array['_bets_settle(date)', '_bets_tick()', 'place_bet(text,text,text[],integer)', 'vote_trial(text,text,uuid,boolean)'] loop
    f := pg_get_functiondef(('brocoli.' || g)::regprocedure);
    if f ~ '\mpuntos\M' then execute regexp_replace(f, '\mpuntos\M', 'brocoins', 'g'); end if;
  end loop;
  update brocoli.bet_weeks set titles = replace(titles::text, ' puntos', ' brocoins')::jsonb where titles::text like '% puntos%';
end $$;

revoke all on function brocoli._future_stats(date, date), brocoli._futures_odds(text), brocoli._futures_settle(text), brocoli._futures_tick(),
  brocoli._futures_state(), brocoli._future_cash(uuid), brocoli._bet_balance(text), brocoli.place_future(text, text, text, text, text, int, int, numeric),
  brocoli.cancel_future(text, text, uuid), brocoli.cash_future(text, text, uuid, int) from public;
revoke all on function brocoli._future_stats(date, date), brocoli._futures_odds(text), brocoli._futures_settle(text), brocoli._futures_tick(),
  brocoli._futures_state(), brocoli._future_cash(uuid), brocoli._bet_balance(text) from anon, authenticated;
grant execute on function brocoli.place_future(text, text, text, text, text, int, int, numeric), brocoli.cancel_future(text, text, uuid), brocoli.cash_future(text, text, uuid, int) to anon, authenticated;

notify pgrst, 'reload schema';

-- Comprobación: tienen que salir dos "true"
select to_regclass('brocoli.bet_futures') is not null as futuro,
       pg_get_functiondef('brocoli.bets_state(text,text)'::regprocedure) like '%_futures_state%' as enganchado;
