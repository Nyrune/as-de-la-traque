-- AS DE LA TRAQUE — Affichage et validation des défis Discord par le staff
-- À exécuter dans Supabase > SQL Editor.
-- Les défis restent dans la file jusqu'à l'enregistrement du résultat.
-- Seuls les modos/admins connectés au site peuvent consulter et valider les défis.

begin;

-- Crée la table si la migration initiale des défis n'a pas encore été exécutée.
create table if not exists public.duel_challenges (
  id uuid primary key default gen_random_uuid(),
  duel_type text not null check (duel_type in ('ranked', 'friendly')),
  challenger_player_id uuid not null references public.players(id),
  defender_player_id uuid not null references public.players(id),
  challenger_discord_id text not null,
  defender_discord_id text not null,
  guild_id text not null,
  channel_id text not null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint duel_challenge_different_players
    check (challenger_player_id <> defender_player_id)
);

alter table public.duel_challenges enable row level security;
revoke all on public.duel_challenges from public, anon, authenticated;
grant all on public.duel_challenges to service_role;

-- S'assure que les matchs savent distinguer les duels compétitifs et amicaux.
alter table public.matches
  add column if not exists match_type text;

update public.matches
set match_type = 'legacy'
where match_type is null;

alter table public.matches
  alter column match_type set default 'ranked';

alter table public.matches
  alter column match_type set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'matches_match_type_check'
      and conrelid = 'public.matches'::regclass
  ) then
    alter table public.matches
      add constraint matches_match_type_check
      check (match_type in ('ranked', 'friendly', 'legacy'));
  end if;
end;
$$;

-- Ajoute les informations de résultat aux défis déjà créés par le Worker.
alter table public.duel_challenges
  add column if not exists winner_player_id uuid references public.players(id),
  add column if not exists processed_by uuid references auth.users(id),
  add column if not exists completed_at timestamptz,
  add column if not exists result_match_id bigint references public.matches(id);

-- Un défi peut être en attente, accepté, refusé ou terminé.
alter table public.duel_challenges
  drop constraint if exists duel_challenges_status_check;

alter table public.duel_challenges
  add constraint duel_challenges_status_check
  check (status in ('pending', 'accepted', 'rejected', 'completed'));

create index if not exists duel_challenges_open_queue_idx
  on public.duel_challenges (created_at asc)
  where status in ('pending', 'accepted');

create unique index if not exists duel_challenges_result_match_id_uidx
  on public.duel_challenges (result_match_id)
  where result_match_id is not null;

-- Liste les défis ouverts, uniquement pour les administrateurs et modérateurs.
create or replace function public.get_moderator_duel_challenges()
returns table (
  challenge_id uuid,
  duel_type text,
  status text,
  challenger_player_id uuid,
  challenger_roblox text,
  challenger_position integer,
  defender_player_id uuid,
  defender_roblox text,
  defender_position integer,
  created_at timestamptz,
  responded_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role in ('admin', 'moderator')
  ) then
    raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
  end if;

  return query
  select
    dc.id,
    dc.duel_type,
    dc.status,
    challenger.id,
    challenger.roblox,
    challenger.position,
    defender.id,
    defender.roblox,
    defender.position,
    dc.created_at,
    dc.responded_at
  from public.duel_challenges dc
  join public.players challenger on challenger.id = dc.challenger_player_id
  join public.players defender on defender.id = dc.defender_player_id
  where dc.status in ('pending', 'accepted')
  order by dc.created_at asc;
end;
$$;

revoke all on function public.get_moderator_duel_challenges() from public, anon;
grant execute on function public.get_moderator_duel_challenges() to authenticated;

-- Enregistre le gagnant d'un défi accepté et met à jour les statistiques.
-- Le classement ne bouge que si le défi est compétitif et que le challenger gagne.
create or replace function public.complete_duel_challenge(
  p_challenge_id uuid,
  p_winner_player_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_challenge public.duel_challenges%rowtype;
  v_challenger public.players%rowtype;
  v_defender public.players%rowtype;
  v_actor_role text;
  v_match_id bigint;
begin
  select role into v_actor_role
  from public.profiles
  where id = auth.uid();

  if v_actor_role is null or v_actor_role not in ('admin', 'moderator') then
    raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
  end if;

  select *
  into v_challenge
  from public.duel_challenges
  where id = p_challenge_id
  for update;

  if v_challenge.id is null then
    raise exception 'Défi introuvable.';
  end if;

  if v_challenge.status <> 'accepted' then
    raise exception 'Ce défi doit être accepté sur Discord avant de saisir son résultat.';
  end if;

  select *
  into v_challenger
  from public.players
  where id = v_challenge.challenger_player_id
    and active = true
  for update;

  select *
  into v_defender
  from public.players
  where id = v_challenge.defender_player_id
    and active = true
  for update;

  if v_challenger.id is null or v_defender.id is null then
    raise exception 'Un des joueurs du défi est introuvable ou inactif.';
  end if;

  if p_winner_player_id <> v_challenger.id
     and p_winner_player_id <> v_defender.id then
    raise exception 'Le gagnant doit être l’un des deux participants.';
  end if;

  if v_challenge.duel_type = 'ranked' then
    if v_challenger.position <> v_defender.position + 1 then
      raise exception 'Ce duel classé ne respecte plus les positions adjacentes. Vérifie le classement avant de valider.';
    end if;

    insert into public.matches (
      challenger_id,
      defender_id,
      winner_id,
      challenger_position_before,
      played_by,
      match_type
    )
    values (
      v_challenger.id,
      v_defender.id,
      p_winner_player_id,
      v_challenger.position,
      auth.uid(),
      'ranked'
    )
    returning id into v_match_id;

    update public.players
    set
      duels = duels + 1,
      wins = wins + case when id = p_winner_player_id then 1 else 0 end,
      losses = losses + case when id <> p_winner_player_id then 1 else 0 end
    where id in (v_challenger.id, v_defender.id);

    if p_winner_player_id = v_challenger.id then
      -- Décale temporairement les deux positions pour respecter l'index unique.
      update public.players
      set position = position + 1000000
      where id in (v_challenger.id, v_defender.id);

      update public.players
      set position = case
        when id = v_challenger.id then v_defender.position
        when id = v_defender.id then v_challenger.position
      end
      where id in (v_challenger.id, v_defender.id);
    end if;

  elsif v_challenge.duel_type = 'friendly' then
    insert into public.matches (
      challenger_id,
      defender_id,
      winner_id,
      challenger_position_before,
      played_by,
      match_type
    )
    values (
      v_challenger.id,
      v_defender.id,
      p_winner_player_id,
      v_challenger.position,
      auth.uid(),
      'friendly'
    )
    returning id into v_match_id;

    update public.players
    set
      duels = duels + 1,
      wins = wins + case when id = p_winner_player_id then 1 else 0 end,
      losses = losses + case when id <> p_winner_player_id then 1 else 0 end
    where id in (v_challenger.id, v_defender.id);

    -- Les positions ne changent jamais en duel amical.
  else
    raise exception 'Type de duel inconnu.';
  end if;

  update public.duel_challenges
  set
    status = 'completed',
    winner_player_id = p_winner_player_id,
    processed_by = auth.uid(),
    completed_at = now(),
    result_match_id = v_match_id
  where id = p_challenge_id;

  return jsonb_build_object(
    'success', true,
    'challenge_id', p_challenge_id,
    'match_id', v_match_id,
    'duel_type', v_challenge.duel_type,
    'winner_player_id', p_winner_player_id
  );
end;
$$;

revoke all on function public.complete_duel_challenge(uuid, uuid) from public, anon;
grant execute on function public.complete_duel_challenge(uuid, uuid) to authenticated;

commit;
