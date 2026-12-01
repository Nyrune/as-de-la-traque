-- AS DE LA TRAQUE — Demandes d'inscription via la commande Discord /join
-- À exécuter dans Supabase > SQL Editor après les migrations du classement.

begin;

-- Le Worker et le classement utilisent déjà cet identifiant pour relier Discord aux joueurs.
alter table public.players
  add column if not exists discord_id text;

create table if not exists public.discord_join_requests (
  id uuid primary key default gen_random_uuid(),
  discord_id text not null,
  discord_username text not null,
  roblox_username text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  player_id uuid references public.players(id)
);

create index if not exists discord_join_requests_pending_date_idx
  on public.discord_join_requests (created_at asc)
  where status = 'pending';

create unique index if not exists discord_join_requests_pending_discord_uidx
  on public.discord_join_requests (discord_id)
  where status = 'pending';

create unique index if not exists discord_join_requests_pending_roblox_uidx
  on public.discord_join_requests (lower(roblox_username))
  where status = 'pending';

alter table public.discord_join_requests enable row level security;
revoke all on public.discord_join_requests from public, anon, authenticated;
grant all on public.discord_join_requests to service_role;

-- Liste les demandes /join en attente. Réservé aux administrateurs et modérateurs.
create or replace function public.get_discord_join_requests()
returns table (
  request_id uuid,
  discord_id text,
  discord_username text,
  roblox_username text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'moderator')
  ) then
    raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
  end if;

  return query
  select r.id, r.discord_id, r.discord_username, r.roblox_username, r.created_at
  from public.discord_join_requests r
  where r.status = 'pending'
  order by r.created_at asc;
end;
$$;

revoke all on function public.get_discord_join_requests() from public, anon;
grant execute on function public.get_discord_join_requests() to authenticated;

-- Approuve la demande et ajoute le joueur à la dernière position disponible.
create or replace function public.approve_discord_join_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_request public.discord_join_requests%rowtype;
  v_existing_player public.players%rowtype;
  v_new_player public.players%rowtype;
  v_next_position integer;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'moderator')
  ) then
    raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
  end if;

  select * into v_request
  from public.discord_join_requests
  where id = p_request_id
  for update;

  if v_request.id is null then
    raise exception 'Demande d’inscription introuvable.';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'Cette demande a déjà été traitée.';
  end if;

  lock table public.players in exclusive mode;

  select * into v_existing_player
  from public.players
  where discord_id = v_request.discord_id and active = true
  limit 1;

  if v_existing_player.id is not null then
    update public.discord_join_requests
    set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid(), player_id = v_existing_player.id
    where id = p_request_id;

    return jsonb_build_object(
      'success', true, 'already_registered', true,
      'player_id', v_existing_player.id, 'position', v_existing_player.position,
      'roblox', v_existing_player.roblox
    );
  end if;

  if exists (
    select 1 from public.players
    where active = true and lower(roblox) = lower(v_request.roblox_username)
  ) then
    raise exception 'Ce nom Roblox est déjà utilisé par un joueur actif.';
  end if;

  select coalesce(max(position), 0) + 1 into v_next_position
  from public.players;

  insert into public.players (position, roblox, discord, discord_id, active)
  values (v_next_position, v_request.roblox_username, v_request.discord_username, v_request.discord_id, true)
  returning * into v_new_player;

  update public.discord_join_requests
  set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid(), player_id = v_new_player.id
  where id = p_request_id;

  return jsonb_build_object(
    'success', true, 'already_registered', false,
    'player_id', v_new_player.id, 'position', v_new_player.position,
    'roblox', v_new_player.roblox
  );
end;
$$;

revoke all on function public.approve_discord_join_request(uuid) from public, anon;
grant execute on function public.approve_discord_join_request(uuid) to authenticated;

-- Refuse la demande sans créer de joueur.
create or replace function public.reject_discord_join_request(p_request_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'moderator')
  ) then
    raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
  end if;

  select status into v_status
  from public.discord_join_requests
  where id = p_request_id
  for update;

  if v_status is null then raise exception 'Demande d’inscription introuvable.'; end if;
  if v_status <> 'pending' then raise exception 'Cette demande a déjà été traitée.'; end if;

  update public.discord_join_requests
  set status = 'rejected', reviewed_at = now(), reviewed_by = auth.uid()
  where id = p_request_id;
end;
$$;

revoke all on function public.reject_discord_join_request(uuid) from public, anon;
grant execute on function public.reject_discord_join_request(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
