-- Encrypted Solana wallet backups. Only the Edge Function service role can
-- access these rows; a passkey PRF is required to decrypt the ciphertext.
create table public.solana_recovery_backups (
  credential_id text primary key check (length(credential_id) between 16 and 2048),
  wallet_address text not null,
  cluster text not null check (cluster = 'devnet'),
  rp_id text not null check (rp_id = 'tappay-seeker.vercel.app'),
  blob jsonb not null check (octet_length(blob::text) < 10000),
  updated_at timestamptz not null default now()
);
create table public.solana_recovery_challenges (
  nonce uuid primary key,
  wallet_address text not null,
  credential_id text not null,
  cluster text not null check (cluster = 'devnet'),
  action text not null check (action in ('put','delete')),
  message text not null,
  blob jsonb,
  expires_at timestamptz not null,
  consumed_at timestamptz
);
alter table public.solana_recovery_backups enable row level security;
alter table public.solana_recovery_challenges enable row level security;
revoke all on public.solana_recovery_backups, public.solana_recovery_challenges from public, anon, authenticated;
grant select, insert, update, delete on public.solana_recovery_backups, public.solana_recovery_challenges to service_role;

create function public.apply_solana_recovery_proof(p_nonce uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare proof public.solana_recovery_challenges%rowtype;
begin
  select * into proof from public.solana_recovery_challenges where nonce=p_nonce for update;
  if not found or proof.consumed_at is not null or proof.expires_at <= now() then return false; end if;
  if proof.action='put' then
    insert into public.solana_recovery_backups(credential_id,wallet_address,cluster,rp_id,blob)
    values(proof.credential_id,proof.wallet_address,proof.cluster,'tappay-seeker.vercel.app',proof.blob)
    on conflict (credential_id) do update set blob=excluded.blob,updated_at=now()
      where public.solana_recovery_backups.wallet_address=excluded.wallet_address
        and public.solana_recovery_backups.cluster=excluded.cluster;
    if not found then return false; end if;
  else
    delete from public.solana_recovery_backups where credential_id=proof.credential_id
      and wallet_address=proof.wallet_address and cluster=proof.cluster;
  end if;
  update public.solana_recovery_challenges set consumed_at=now() where nonce=p_nonce;
  return true;
end;
$$;
revoke all on function public.apply_solana_recovery_proof(uuid) from public,anon,authenticated;
grant execute on function public.apply_solana_recovery_proof(uuid) to service_role;
create index solana_recovery_challenge_expiry on public.solana_recovery_challenges(expires_at);
do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('solana-recovery-cleanup','23 * * * *','delete from public.solana_recovery_challenges where expires_at < now() - interval ''1 day'';');
  end if;
end $$;
