-- =================================================================
--  TEAM BRÓCOLI · migración v16: nadie apuesta sobre sí mismo
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v15
--  (se puede repetir). Se bloquea cualquier apuesta en la que salga
--  quien apuesta y se añaden duelos entre todos, para que cada uno
--  tenga los de los demás. Las apuestas ya hechas no cambian.
-- =================================================================

-- Duelos de una semana: todos contra todos (si hay más de 6, solo entre los de nivel parecido)
create or replace function brocoli._bets_duels(p_week date)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare
  since date; span int; pl text[]; pr float8[]; np int;
  i int; j int; k int; t int; win float8; lose float8; q float8;
begin
  select greatest(p_week - 56, min(day)) into since from brocoli.valid_checkins where day < p_week;
  span := coalesce(p_week - since, 0);
  select array_agg(name order by p desc, name), array_agg(p order by p desc, name) into pl, pr from (
    select p.name, ((select count(distinct c.day) from brocoli.valid_checkins c where c.player = p.name and c.day >= since and c.day < p_week) + 6.0)
                   / (span + 14) as p
      from brocoli.players p) s;
  np := cardinality(pl);
  for i in 1..np - 1 loop for j in i + 1..np loop
    continue when np > 6 and j - i > 2;
    win := 0; lose := 0;
    for k in 0..7 loop for t in 0..7 loop
      q := brocoli._bet_binom(k, pr[i]) * brocoli._bet_binom(t, pr[j]);
      if k > t then win := win + q; elsif t > k then lose := lose + q; end if;
    end loop; end loop;
    insert into brocoli.bet_markets (week, key, kind, a, b, label, odds, pos) values
      (p_week, 'duelo:' || pl[i] || ':' || pl[j], 'duelo', pl[i], pl[j], pl[i] || ' va más días que ' || pl[j], brocoli._bet_odds(win / (win + lose)), 2100 + i * 40 + j * 2),
      (p_week, 'duelo:' || pl[j] || ':' || pl[i], 'duelo', pl[j], pl[i], pl[j] || ' va más días que ' || pl[i], brocoli._bet_odds(lose / (win + lose)), 2101 + i * 40 + j * 2)
    on conflict do nothing;
  end loop; end loop;
end;
$$;
revoke all on function brocoli._bets_duels(date) from public, anon, authenticated;

do $$
declare f text;
begin
  -- Al abrir cada semana
  f := pg_get_functiondef('brocoli._bets_open()'::regprocedure);
  if f not like '%_bets_duels%' then
    if f not like '%  -- Total del grupo%' then raise exception 'No encuentro dónde añadir los duelos en _bets_open'; end if;
    execute replace(f, '  -- Total del grupo', E'  perform brocoli._bets_duels(mon);\n\n  -- Total del grupo');
  end if;
  -- Nada en lo que salga quien apuesta
  f := pg_get_functiondef('brocoli.place_bet(text,text,text[],integer)'::regprocedure);
  if f like '%No puedes apostar contra ti%' then
    f := replace(f, '((kind in (''falla'', ''cero'') and a = p_name) or (kind = ''duelo'' and b = p_name))', 'p_name in (a, b)');
    f := replace(f, 'No puedes apostar contra ti', 'No puedes apostar sobre ti');
    if f not like '%p_name in (a, b)%' then raise exception 'No encuentro la regla de place_bet'; end if;
    execute f;
  end if;
end $$;

-- Los duelos nuevos, también en la semana que está abierta
do $$
declare w date;
begin
  select week into w from brocoli.bet_weeks where closes_at > now() order by week desc limit 1;
  if w is not null then perform brocoli._bets_duels(w); end if;
end $$;

notify pgrst, 'reload schema';

-- Comprobación: tiene que salir "true" dos veces
select pg_get_functiondef('brocoli._bets_open()'::regprocedure) like '%_bets_duels%' as duelos,
       pg_get_functiondef('brocoli.place_bet(text,text,text[],integer)'::regprocedure) like '%p_name in (a, b)%' as bloqueo;
