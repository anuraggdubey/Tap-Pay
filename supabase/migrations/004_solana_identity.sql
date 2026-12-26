-- Fresh Solana-only identity. Public clients may resolve exact handles, never enumerate tables.
create table public.usernames (
  id uuid primary key default gen_random_uuid(),
  cluster text not null check (cluster in ('devnet','mainnet-beta')),
  username text not null check (username ~ '^[a-z0-9]{3,20}$'),
  normalized_username text not null,
  wallet_address text not null check (wallet_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  created_at timestamptz not null default now(),
  unique (cluster, normalized_username), unique (cluster, wallet_address),
  check (normalized_username = lower(replace(replace(username,'0','o'),'1','l')))
);
create table public.username_challenges (
  nonce uuid primary key default gen_random_uuid(),
  cluster text not null check (cluster in ('devnet','mainnet-beta')),
  action text not null check (action in ('register','release')),
  username text not null check (username ~ '^[a-z0-9]{3,20}$'),
  wallet_address text not null check (wallet_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  expires_at timestamptz not null default now()+interval '5 minutes',
  consumed_at timestamptz
);
create table public.released_usernames (
  cluster text not null, normalized_username text not null,
  previous_wallet text not null, released_at timestamptz not null default now(),
  primary key(cluster,normalized_username)
);
create table public.identity_rate_limits (
  bucket text primary key check (bucket ~ '^[0-9a-f]{64}$'),
  window_start timestamptz not null default now(), hits integer not null default 1
);
create index username_challenges_expiry_idx on public.username_challenges(expires_at);
alter table public.usernames enable row level security;
alter table public.username_challenges enable row level security;
alter table public.released_usernames enable row level security;
alter table public.identity_rate_limits enable row level security;
revoke all on public.usernames,public.username_challenges,public.released_usernames,public.identity_rate_limits from public,anon,authenticated;
grant select,insert,update,delete on public.usernames,public.username_challenges,public.released_usernames,public.identity_rate_limits to service_role;
create or replace function public.resolve_username_details(p_username text,p_cluster text)
returns table(wallet_address text,registered_at timestamptz)
language sql stable security definer set search_path='' as $$
  select u.wallet_address,u.created_at from public.usernames u
  where u.cluster=p_cluster and u.normalized_username=lower(replace(replace(p_username,'0','o'),'1','l')) limit 1;
$$;
create or replace function public.reverse_resolve_address(p_address text,p_cluster text)
returns text language sql stable security definer set search_path='' as $$
  select username from public.usernames where cluster=p_cluster and wallet_address=p_address limit 1;
$$;
revoke all on function public.resolve_username_details(text,text),public.reverse_resolve_address(text,text) from public;
grant execute on function public.resolve_username_details(text,text),public.reverse_resolve_address(text,text) to anon,authenticated,service_role;
create or replace function public.consume_identity_rate_limit(p_bucket text)
returns integer language plpgsql security definer set search_path='' as $$
declare count integer;
begin
 insert into public.identity_rate_limits(bucket) values(p_bucket)
 on conflict(bucket) do update set hits=case when public.identity_rate_limits.window_start<now()-interval '10 minutes' then 1 else public.identity_rate_limits.hits+1 end,
 window_start=case when public.identity_rate_limits.window_start<now()-interval '10 minutes' then now() else public.identity_rate_limits.window_start end
 returning hits into count;
 return count;
end; $$;
create or replace function public.apply_username_proof(p_nonce uuid)
returns void language plpgsql security definer set search_path='' as $$
declare proof public.username_challenges; normalized text; released public.released_usernames;
begin
 select * into proof from public.username_challenges where nonce=p_nonce for update;
 if not found or proof.consumed_at is not null or proof.expires_at<=now() then raise exception 'proof_expired_or_used'; end if;
 normalized:=lower(replace(replace(proof.username,'0','o'),'1','l'));
 -- Serialize competing claim/release operations for this handle, including when no row exists yet.
 perform pg_advisory_xact_lock(hashtextextended(proof.cluster||':'||normalized,0));
 if proof.action='release' then
   delete from public.usernames where cluster=proof.cluster and normalized_username=normalized and wallet_address=proof.wallet_address;
   if not found then raise exception 'not_owner'; end if;
   insert into public.released_usernames(cluster,normalized_username,previous_wallet) values(proof.cluster,normalized,proof.wallet_address)
   on conflict(cluster,normalized_username) do update set previous_wallet=excluded.previous_wallet,released_at=now();
 else
   select * into released from public.released_usernames where cluster=proof.cluster and normalized_username=normalized;
   if found and released.released_at>now()-interval '60 days' and released.previous_wallet<>proof.wallet_address then raise exception 'username_cooldown'; end if;
   insert into public.usernames(cluster,username,normalized_username,wallet_address) values(proof.cluster,proof.username,normalized,proof.wallet_address);
 end if;
 update public.username_challenges set consumed_at=now() where nonce=p_nonce;
end; $$;
create or replace function public.purge_identity_state()
returns void language sql security definer set search_path='' as $$
 delete from public.username_challenges where expires_at<now()-interval '1 day';
 delete from public.identity_rate_limits where window_start<now()-interval '1 day';
$$;
revoke all on function public.consume_identity_rate_limit(text),public.apply_username_proof(uuid),public.purge_identity_state() from public,anon,authenticated;
grant execute on function public.consume_identity_rate_limit(text),public.apply_username_proof(uuid),public.purge_identity_state() to service_role;
