-- =================================================================
--  TEAM BRÓCOLI · migración v11: juicios a fichajes ⚖️
--  Ejecutar UNA vez en Supabase > SQL Editor, DESPUÉS de la v10
--  (se puede repetir). Si el jurado dice culpable, el fichaje deja de
--  contar pero no se borra. Si es inocente, quien denunció paga 100
--  puntos de apuestas al acusado.
-- =================================================================

create table if not exists brocoli.trials (
  id         uuid primary key default gen_random_uuid(),
  checkin_id uuid not null unique references brocoli.checkins(id) on delete cascade,
  player     text not null references brocoli.players(name) on delete cascade,  -- acusado
  accuser    text not null references brocoli.players(name) on delete cascade,
  day        date not null,
  kind       text not null check (kind in ('antigua', 'sospechosa', 'gym', 'otro')),
  reason     text check (length(reason) <= 200),
  created_at timestamptz not null default now(),
  appeal     text,
  appeal_at  timestamptz,
  check (player <> accuser)
);
create table if not exists brocoli.trial_votes (
  trial_id   uuid not null references brocoli.trials(id) on delete cascade,
  voter      text not null references brocoli.players(name) on delete cascade,
  round      smallint not null check (round in (1, 2)),
  guilty     boolean not null,
  created_at timestamptz not null default now(),
  primary key (trial_id, voter, round)
);
alter table brocoli.trials      enable row level security;
alter table brocoli.trial_votes enable row level security;
revoke all on brocoli.trials, brocoli.trial_votes from anon, authenticated;
grant select on brocoli.trials, brocoli.trial_votes to anon, authenticated;
drop policy if exists "todos ven juicios" on brocoli.trials;
create policy "todos ven juicios" on brocoli.trials for select to anon, authenticated using (true);
drop policy if exists "todos ven votos de juicios" on brocoli.trial_votes;
create policy "todos ven votos de juicios" on brocoli.trial_votes for select to anon, authenticated using (true);

-- pending | guilty | innocent (igual que trialVerdict() en la app). No votan ni el
-- acusado ni quien denuncia. Sin mayoría a las 48 h, más votos; el empate es inocente.
create or replace function brocoli._trial_status(p_id uuid) returns text
language plpgsql stable security definer set search_path = brocoli
as $$
declare t brocoli.trials; g int; i int; need int;
begin
  select * into t from brocoli.trials where id = p_id;
  select count(*) filter (where guilty), count(*) filter (where not guilty) into g, i
    from brocoli.trial_votes where trial_id = p_id and round = case when t.appeal_at is null then 1 else 2 end;
  select (count(*) - 2) / 2 + 1 into need from brocoli.players;
  if g >= need then return 'guilty'; end if;
  if i >= need then return 'innocent'; end if;
  if now() <= coalesce(t.appeal_at, t.created_at) + interval '48 hours' then return 'pending'; end if;
  return case when g > i then 'guilty' else 'innocent' end;
end;
$$;

-- Fichajes que cuentan: todos menos los declarados culpables
create or replace view brocoli.valid_checkins as
  select c.* from brocoli.checkins c
   where not exists (select 1 from brocoli.trials t where t.checkin_id = c.id and brocoli._trial_status(t.id) = 'guilty');
revoke all on brocoli.valid_checkins from anon, authenticated;

-- La foto se conserva mientras se vota y mientras el culpable pueda recurrir
create or replace function brocoli._photo_hold(p_checkin uuid) returns boolean
language sql stable security definer set search_path = brocoli
as $$
  select exists (select 1 from brocoli.trials t where t.checkin_id = p_checkin
    and (brocoli._trial_status(t.id) = 'pending'
      or (brocoli._trial_status(t.id) = 'guilty' and t.appeal_at is null and now() < t.created_at + interval '96 hours')));
$$;

-- -----------------------------------------------------------------
-- ACCIONES
-- -----------------------------------------------------------------
create or replace function brocoli.open_trial(p_name text, p_pin text, p_checkin uuid, p_kind text, p_reason text)
returns uuid
language plpgsql security definer set search_path = brocoli
as $$
declare c brocoli.checkins; txt text := nullif(left(trim(coalesce(p_reason, '')), 200), ''); new_id uuid;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into c from brocoli.checkins where id = p_checkin;
  if not found then raise exception 'Ese fichaje ya no existe'; end if;
  if c.player = p_name then raise exception 'No puedes denunciarte a ti mismo'; end if;
  if c.photo_path is null or c.created_at < now() - interval '24 hours' then raise exception 'Solo se puede denunciar durante las primeras 24 horas'; end if;
  if p_kind is null or p_kind not in ('antigua', 'sospechosa', 'gym', 'otro') then raise exception 'Elige un motivo'; end if;
  if p_kind = 'otro' and length(coalesce(txt, '')) < 3 then raise exception 'Explica el motivo'; end if;
  insert into brocoli.trials (checkin_id, player, accuser, day, kind, reason)
  values (c.id, c.player, p_name, c.day, p_kind, txt) returning id into new_id;
  return new_id;
exception when unique_violation then raise exception 'Ese fichaje ya ha pasado por un juicio';
end;
$$;

create or replace function brocoli.vote_trial(p_name text, p_pin text, p_id uuid, p_guilty boolean)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare t brocoli.trials; st text;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into t from brocoli.trials where id = p_id for update;
  if not found then raise exception 'Ese juicio no existe'; end if;
  if p_name in (t.player, t.accuser) then raise exception 'En este juicio no puedes votar'; end if;
  if p_guilty is null then raise exception 'Voto no válido'; end if;
  if brocoli._trial_status(p_id) <> 'pending' then raise exception 'La votación ya está cerrada'; end if;
  insert into brocoli.trial_votes (trial_id, voter, round, guilty)
  values (p_id, p_name, case when t.appeal_at is null then 1 else 2 end, p_guilty);
  st := brocoli._trial_status(p_id);
  if st <> 'pending' then
    perform brocoli._push('juicio', array[t.player, t.accuser],
      '⚖️ ' || t.player || ', ' || case st when 'guilty' then 'culpable' else 'inocente' end,
      case when st = 'innocent' then t.accuser || ' le paga 100 puntos.'
           when t.appeal_at is null then 'El fichaje del ' || to_char(t.day, 'DD/MM') || ' deja de contar. Puede recurrir.'
           else 'El fichaje del ' || to_char(t.day, 'DD/MM') || ' no cuenta. Sentencia firme.' end,
      './?go=chat&juicio=' || t.id);
  end if;
exception when unique_violation then raise exception 'Ya has votado. El voto es definitivo';
end;
$$;

create or replace function brocoli.appeal_trial(p_name text, p_pin text, p_id uuid, p_text text)
returns void
language plpgsql security definer set search_path = brocoli
as $$
declare t brocoli.trials;
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  select * into t from brocoli.trials where id = p_id and player = p_name for update;
  if not found then raise exception 'Solo el acusado puede recurrir'; end if;
  if t.appeal_at is not null then raise exception 'Ya usaste tu recurso'; end if;
  if brocoli._trial_status(p_id) <> 'guilty' then raise exception 'No te han declarado culpable'; end if;
  if now() >= t.created_at + interval '96 hours' then raise exception 'Se ha pasado el plazo para recurrir'; end if;
  if length(trim(coalesce(p_text, ''))) < 5 then raise exception 'Escribe tu alegato'; end if;
  update brocoli.trials set appeal = left(trim(p_text), 500), appeal_at = now() where id = p_id;
end;
$$;

-- Retirar la denuncia: solo antes del primer voto
create or replace function brocoli.delete_trial(p_name text, p_pin text, p_id uuid)
returns void
language plpgsql security definer set search_path = brocoli
as $$
begin
  if not brocoli._pin_ok(p_name, p_pin) then raise exception 'Sesión caducada: vuelve a entrar con tu PIN'; end if;
  delete from brocoli.trials t where t.id = p_id and t.accuser = p_name
     and brocoli._trial_status(t.id) = 'pending' and not exists (select 1 from brocoli.trial_votes where trial_id = t.id);
  if not found then raise exception 'Ya no se puede retirar'; end if;
end;
$$;

-- Avisos: al jurado para que vote y al acusado para que se entere
create or replace function brocoli._push_on_trial()
returns trigger
language plpgsql security definer set search_path = brocoli
as $$
declare
  jury text[] := array(select name from brocoli.players where name not in (new.player, new.accuser));
  url  text := './?go=chat&juicio=' || new.id;
begin
  if tg_op = 'INSERT' then
    perform brocoli._push('juicio', jury, '⚖️ ' || new.accuser || ' denuncia a ' || new.player, 'Dice que su fichaje del ' || to_char(new.day, 'DD/MM') || ' no vale. Te toca votar.', url);
    perform brocoli._push('juicio', array[new.player], '⚖️ Te han denunciado', new.accuser || ' dice que tu fichaje del ' || to_char(new.day, 'DD/MM') || ' no vale.', url);
  elsif new.appeal_at is not null and old.appeal_at is null then
    perform brocoli._push('juicio', jury, '⚖️ ' || new.player || ' recurre', 'Ha presentado su alegato. Vuelve a votar.', url);
  end if;
  return new;
end;
$$;
drop trigger if exists push_on_trial on brocoli.trials;
create trigger push_on_trial after insert or update on brocoli.trials
  for each row execute function brocoli._push_on_trial();

-- -----------------------------------------------------------------
-- APUESTAS Y RECORDATORIO: los fichajes anulados no cuentan
-- -----------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['_bets_open()', '_bets_settle(date)'] loop
    execute replace(pg_get_functiondef(('brocoli.' || f)::regprocedure), 'brocoli.checkins', 'brocoli.valid_checkins');
  end loop;
  -- La semana no se paga con juicios abiertos, tampoco los de fichajes
  f := pg_get_functiondef('brocoli._bets_tick()'::regprocedure);
  if f not like '%brocoli.trials%' then
    execute replace(f, 'order by week loop',
      'and not exists (select 1 from brocoli.trials t where t.day between w.week and w.week + 6 and brocoli._trial_status(t.id) = ''pending'') order by week loop');
  end if;
end $$;

-- Saldo: 100 puntos del denunciante al acusado cuando sale inocente
create or replace function brocoli._bet_balance(p_player text) returns int
language sql stable security definer set search_path = brocoli
as $$
  select (coalesce((select sum(amount) from brocoli.bet_grants where player = p_player), 0)
        + coalesce((select sum(payout - stake) from brocoli.bets where player = p_player), 0)
        + coalesce((select sum(prize) from brocoli.bet_porra where player = p_player), 0)
        + coalesce((select sum(case when player = p_player then 100 else -100 end) from brocoli.trials
                     where p_player in (player, accuser) and brocoli._trial_status(id) = 'innocent'), 0))::int;
$$;

do $$
declare f text;
begin
  foreach f in array array['_trial_status(uuid)', '_photo_hold(uuid)', '_push_on_trial()', '_bet_balance(text)'] loop
    execute 'revoke all on function brocoli.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['open_trial(text,text,uuid,text,text)', 'vote_trial(text,text,uuid,boolean)', 'appeal_trial(text,text,uuid,text)', 'delete_trial(text,text,uuid)'] loop
    execute 'grant execute on function brocoli.' || f || ' to anon, authenticated';
  end loop;
  foreach f in array array['trials', 'trial_votes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename = f) then
      execute format('alter publication supabase_realtime add table brocoli.%I', f);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Comprobación: deben salir 2 filas (trial_votes y trials)
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'brocoli' and tablename like 'trial%' order by 1;
