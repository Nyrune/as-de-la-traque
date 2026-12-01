-- AS DE LA TRAQUE — Ajout manuel de joueurs par le staff
-- À exécuter dans Supabase > SQL Editor.
-- Autorise le staff du site et le Worker (service_role) à ajouter un joueur actif.
-- Le nouveau joueur reçoit la prochaine position libre à la fin du classement.

begin;

alter table public.players
  add column if not exists discord_id text;

create index if not exists players_discord_id_idx
  on public.players (discord_id)
  where discord_id is not null;

create or replace function public.add_player_manually(
  p_roblox_username text,
  p_discord_username text,
  p_discord_id text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player public.players%rowtype;
  v_next_position integer;
  v_jwt_role text;
begin
  v_jwt_role := coalesce(auth.role(), '');

  -- Les appels du Worker utilisent la clé service_role.
  -- Les appels du site doivent provenir d'un administrateur ou modérateur connecté.
  if v_jwt_role <> 'service_role' then
    if not exists (
      select 1
      from public.profiles
      where id = auth.uid()
        and role in ('admin', 'moderator')
    ) then
      raise exception 'Accès refusé : rôle modérateur ou administrateur requis.';
    end if;
  end if;

  p_roblox_username := btrim(coalesce(p_roblox_username, ''));
  p_discord_username := btrim(coalesce(p_discord_username, ''));
  p_discord_id := btrim(coalesce(p_discord_id, ''));

  if p_roblox_username !~ '^[A-Za-z0-9_]{3,20}$' then
    raise exception 'Nom Roblox invalide : 3 à 20 caractères, lettres, chiffres et _ uniquement.';
  end if;

  if p_discord_username = '' or char_length(p_discord_username) > 100 then
    raise exception 'Nom Discord invalide.';
  end if;

  if p_discord_id !~ '^[0-9]{17,20}$' then
    raise exception 'Identifiant Discord invalide : 17 à 20 chiffres requis.';
  end if;

  -- Sérialise les ajouts pour éviter d'attribuer deux fois la même position.
  lock table public.players in exclusive mode;

  if exists (
    select 1 from public.players
    where active = true and lower(roblox) = lower(p_roblox_username)
  ) then
    raise exception 'Ce nom Roblox est déjà utilisé par un joueur actif.';
  end if;

  if exists (
    select 1 from public.players
    where active = true and discord_id = p_discord_id
  ) then
    raise exception 'Ce compte Discord est déjà associé à un joueur actif.';
  end if;

  select coalesce(max(position), 0) + 1
  into v_next_position
  from public.players;

  insert into public.players (
    position,
    roblox,
    discord,
    discord_id,
    duels,
    wins,
    losses,
    active
  )
  values (
    v_next_position,
    p_roblox_username,
    p_discord_username,
    p_discord_id,
    0,
    0,
    0,
    true
  )
  returning * into v_player;

  return jsonb_build_object(
    'success', true,
    'player_id', v_player.id,
    'position', v_player.position,
    'roblox', v_player.roblox,
    'discord', v_player.discord,
    'discord_id', v_player.discord_id
  );
end;
$$;

revoke all on function public.add_player_manually(text, text, text) from public, anon;
grant execute on function public.add_player_manually(text, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
