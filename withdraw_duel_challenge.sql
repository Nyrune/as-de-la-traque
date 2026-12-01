-- AS DE LA TRAQUE — Retirer un défi Discord de la file de modération
-- À exécuter dans Supabase > SQL Editor.
-- Les défis retirés restent dans l'historique, mais ne peuvent plus être acceptés
-- ni recevoir un résultat.

begin;

alter table public.duel_challenges
  add column if not exists withdrawn_by uuid references auth.users(id),
  add column if not exists withdrawn_at timestamptz;

alter table public.duel_challenges
  drop constraint if exists duel_challenges_status_check;

alter table public.duel_challenges
  add constraint duel_challenges_status_check
  check (status in ('pending', 'accepted', 'rejected', 'completed', 'withdrawn'));

create or replace function public.withdraw_duel_challenge(
  p_challenge_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_challenge public.duel_challenges%rowtype;
  v_actor_role text;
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

  if v_challenge.status not in ('pending', 'accepted') then
    raise exception 'Seuls les défis en attente ou acceptés peuvent être retirés.';
  end if;

  update public.duel_challenges
  set
    status = 'withdrawn',
    withdrawn_by = auth.uid(),
    withdrawn_at = now()
  where id = p_challenge_id;

  return jsonb_build_object(
    'success', true,
    'challenge_id', p_challenge_id,
    'status', 'withdrawn'
  );
end;
$$;

revoke all on function public.withdraw_duel_challenge(uuid) from public, anon;
grant execute on function public.withdraw_duel_challenge(uuid) to authenticated;

commit;
