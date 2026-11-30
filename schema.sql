-- AS DE LA TRAQUE — Supabase schema
-- Run this entire file in Supabase > SQL Editor.
-- Creates six initial players from the supplied leaderboard.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'visitor' check (role in ('visitor','moderator','admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  position integer not null unique check (position > 0),
  roblox text not null,
  discord text not null,
  duels integer not null default 0 check (duels >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.matches (
  id bigint generated always as identity primary key,
  challenger_id uuid not null references public.players(id),
  defender_id uuid not null references public.players(id),
  winner_id uuid not null references public.players(id),
  challenger_position_before integer not null,
  played_by uuid references auth.users(id),
  played_at timestamptz not null default now(),
  constraint different_players check (challenger_id <> defender_id),
  constraint winner_is_participant check (winner_id = challenger_id or winner_id = defender_id)
);

alter table public.profiles enable row level security;
alter table public.players enable row level security;
alter table public.matches enable row level security;

drop policy if exists "Profiles readable by signed-in users" on public.profiles;
create policy "Profiles readable by signed-in users" on public.profiles
for select to authenticated using (true);

drop policy if exists "Players readable by everyone" on public.players;
create policy "Players readable by everyone" on public.players
for select to anon, authenticated using (active = true);

drop policy if exists "Matches readable by everyone" on public.matches;
create policy "Matches readable by everyone" on public.matches
for select to anon, authenticated using (true);

-- Create a profile automatically whenever someone signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id, role) values (new.id, 'visitor')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Only moderators/admins can record a duel.
-- The challenger must be exactly one position below the defender.
-- Challenger victory swaps positions; defender victory leaves positions unchanged.
create or replace function public.record_ladder_match(
  p_challenger uuid,
  p_defender uuid,
  p_winner uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.players%rowtype;
  d public.players%rowtype;
  actor_role text;
begin
  select role into actor_role from public.profiles where id = auth.uid();
  if actor_role is null or actor_role not in ('admin','moderator') then
    raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
  end if;

  if p_challenger = p_defender then
    raise exception 'Un joueur ne peut pas se défier lui-même.';
  end if;
  if p_winner not in (p_challenger,p_defender) then
    raise exception 'Le vainqueur doit être l’un des deux participants.';
  end if;

  select * into c from public.players where id = p_challenger and active = true for update;
  select * into d from public.players where id = p_defender and active = true for update;

  if c.id is null or d.id is null then
    raise exception 'Joueur introuvable ou inactif.';
  end if;
  if c.position <> d.position + 1 then
    raise exception 'Défi refusé : seul le joueur immédiatement inférieur peut défier cette position.';
  end if;

  insert into public.matches(challenger_id, defender_id, winner_id, challenger_position_before, played_by)
  values (c.id, d.id, p_winner, c.position, auth.uid());

  update public.players set duels = duels + 1,
    wins = wins + case when id = p_winner then 1 else 0 end,
    losses = losses + case when id <> p_winner then 1 else 0 end
  where id in (p_challenger,p_defender);

  if p_winner = p_challenger then
    update public.players set position = position + 1000000
    where id in (p_challenger,p_defender);
    update public.players set position = case
      when id = p_challenger then d.position
      when id = p_defender then c.position
    end
    where id in (p_challenger,p_defender);
  end if;
end;
$$;

revoke all on function public.record_ladder_match(uuid,uuid,uuid) from public;
grant execute on function public.record_ladder_match(uuid,uuid,uuid) to authenticated;

-- Duel amical : met à jour les statistiques sans modifier les positions.
create or replace function public.record_friendly_match(
  p_challenger uuid,
  p_defender uuid,
  p_winner uuid
) returns void
language plpgsql
security definer
set search_path = public
as $
declare
  c public.players%rowtype;
  d public.players%rowtype;
  actor_role text;
begin
  select role into actor_role
  from public.profiles
  where id = auth.uid();

  if actor_role is null or actor_role not in ('admin','moderator') then
    raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
  end if;

  if p_challenger = p_defender then
    raise exception 'Un joueur ne peut pas se défier lui-même.';
  end if;

  if p_winner not in (p_challenger,p_defender) then
    raise exception 'Le vainqueur doit être l’un des deux participants.';
  end if;

  select * into c
  from public.players
  where id = p_challenger and active = true
  for update;

  select * into d
  from public.players
  where id = p_defender and active = true
  for update;

  if c.id is null or d.id is null then
    raise exception 'Joueur introuvable ou inactif.';
  end if;

  insert into public.matches(
    challenger_id,
    defender_id,
    winner_id,
    challenger_position_before,
    played_by
  )
  values (c.id, d.id, p_winner, c.position, auth.uid());

  update public.players
  set
    duels = duels + 1,
    wins = wins + case when id = p_winner then 1 else 0 end,
    losses = losses + case when id <> p_winner then 1 else 0 end
  where id in (p_challenger, p_defender);

  -- Aucune modification de la colonne position pour un duel amical.
end;
$;

revoke all on function public.record_friendly_match(uuid,uuid,uuid) from public;
grant execute on function public.record_friendly_match(uuid,uuid,uuid) to authenticated;

-- Initial roster. Run only once; duplicate Roblox names are ignored.
insert into public.players(position, roblox, discord) values
(1,'vct_626','vct989'),
(2,'mr_renard2007','mr_renard2006'),
(3,'Karamelldu63','karamiell63'),
(4,'MidnightShadows64','nyrune_'),
(5,'anonime213_DZ','abdell._.'),
(6,'picauls','Jimmyls33')
on conflict (position) do nothing;

-- After creating your own account, promote it manually:
-- update public.profiles set role = 'admin'
-- where id = (select id from auth.users where email = 'TON-EMAIL');
