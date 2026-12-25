-- =================================================================
--  TEAM BRÓCOLI · REINICIO PARA EL ESTRENO
--  ¡¡IRREVERSIBLE!! Ejecutar UNA vez en Supabase > SQL Editor, cuando
--  ya no se vaya a probar nada más.
--
--  Borra entrenos, juicios, stories, chat, apuestas, retos, avisos,
--  fallos, sesiones, PIN y fotos de perfil. Deja a los cinco con su
--  nombre correcto y como si nadie hubiera entrado nunca.
--  Solo toca la sección "brocoli": Hall of Bets se queda igual.
--  Si encuentra algo que no espera, se para y no borra nada.
-- =================================================================
begin;

do $$
declare
  buenos constant text[] := array['Alex', 'Fran', 'Rubén', 'John', 'Greg'];
  raros  text;
begin
  -- 1. Nombres (con los datos aún dentro: las tablas siguen al nombre nuevo)
  update brocoli.players set name = 'Rubén' where name in ('Rúben', 'Ruben')
     and not exists (select 1 from brocoli.players where name = 'Rubén');
  update brocoli.players set name = 'John' where name = 'El Negro'
     and not exists (select 1 from brocoli.players where name = 'John');

  -- 2. Tienen que ser exactamente esos cinco, y Alex el administrador
  select string_agg(name, ', ') into raros from brocoli.players where name <> all (buenos);
  if raros is not null then
    raise exception 'No he borrado nada: hay nombres que no esperaba (%). Pásale este mensaje a Claude.', raros;
  end if;
  if (select count(*) from brocoli.players) <> 5 then
    raise exception 'No he borrado nada: faltan jugadores. Pásale este mensaje a Claude.';
  end if;
  if not exists (select 1 from brocoli.players where name = 'Alex' and is_admin) then
    raise exception 'No he borrado nada: Alex no es el administrador. Pásale este mensaje a Claude.';
  end if;
end $$;

-- 3. Vaciar todo menos los jugadores y la configuración de los avisos
truncate table
  brocoli.checkins, brocoli.checkin_mates, brocoli.kudos, brocoli.plans, brocoli.nudges,
  brocoli.excuses, brocoli.excuse_votes, brocoli.excuse_laughs, brocoli.trials, brocoli.trial_votes,
  brocoli.stories, brocoli.story_reactions,
  brocoli.messages, brocoli.message_reactions, brocoli.challenges, brocoli.weekly_summaries,
  brocoli.bets, brocoli.bet_markets, brocoli.bet_porra, brocoli.bet_grants, brocoli.bet_powers, brocoli.bet_weeks,
  brocoli.bet_periods, brocoli.bet_future_odds, brocoli.bet_futures, brocoli.shop_orders,
  brocoli.duels, brocoli.crazy_weeks, brocoli.crazy_pays, brocoli.dinners,
  brocoli.bug_reports, brocoli.push_subscriptions, brocoli.sessions, brocoli.login_attempts;

-- 4. Sin PIN ni foto de perfil: cada uno elige los suyos al entrar
update brocoli.players
   set pin_hash = null, avatar_path = null, avatar_emoji = null, avatar_color = null
 where name is not null;

commit;

-- Comprobación: cinco nombres, todos "primera vez" y todo lo demás a 0
select p.name as jugador, p.is_admin as administrador, p.pin_hash is null as primera_vez, p.avatar_path is null as sin_foto,
       (select count(*) from brocoli.checkins) as entrenos, (select count(*) from brocoli.messages) as mensajes,
       (select count(*) from brocoli.bets) as apuestas, (select count(*) from brocoli.sessions) as sesiones
  from brocoli.players p order by p.pos;
