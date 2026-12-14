-- Who shared a trip with me: the owner's name and picture for the trips the
-- caller may open (can_access_trip), so the home page can say 「Tiffany 分享」
-- with their face instead of a bare 「朋友分享」. Profiles stay private
-- otherwise: no email, nothing about trips the caller can't see.
create or replace function public.trip_sharers(ids bigint[])
returns table(trip_id bigint, name text, avatar text)
language sql stable security definer
set search_path = public
as $$
  select t.id,
         coalesce(nullif(p.display_name, ''), u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '朋友'),
         coalesce(nullif(p.avatar, ''), u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture', '')
  from public.trips t
  left join public.trip_profiles p on p.user_id = t.owner_id
  left join auth.users u on u.id = t.owner_id
  where t.id = any(ids)
    and t.owner_id is not null
    and public.can_access_trip(t.id);
$$;
revoke all on function public.trip_sharers(bigint[]) from public;
grant execute on function public.trip_sharers(bigint[]) to anon, authenticated;
