begin;
do $$
declare nonce_id uuid:=gen_random_uuid();
begin
  if has_table_privilege('anon','public.solana_recovery_backups','select')
    or has_table_privilege('authenticated','public.solana_recovery_backups','insert')
    or has_function_privilege('anon','public.apply_solana_recovery_proof(uuid)','execute') then
    raise exception 'Recovery data permissions are too broad';
  end if;
  insert into public.solana_recovery_challenges(nonce,wallet_address,credential_id,cluster,action,message,blob,expires_at)
  values(nonce_id,'11111111111111111111111111111111','sql_recovery_credential_123','devnet','put','service-verified-test','{"version":2,"nonce":"AAAAAAAAAAAAAAAA","ciphertext":"opaque"}',now()+interval '5 minutes');
  if not public.apply_solana_recovery_proof(nonce_id) then raise exception 'Valid service proof failed'; end if;
  if public.apply_solana_recovery_proof(nonce_id) then raise exception 'Proof replay succeeded'; end if;
  if not exists(select 1 from public.solana_recovery_backups where credential_id='sql_recovery_credential_123') then raise exception 'Backup not stored'; end if;
  nonce_id:=gen_random_uuid();
  insert into public.solana_recovery_challenges(nonce,wallet_address,credential_id,cluster,action,message,expires_at)
  values(nonce_id,'11111111111111111111111111111111','sql_recovery_credential_123','devnet','delete','service-verified-delete',now()+interval '5 minutes');
  if not public.apply_solana_recovery_proof(nonce_id) then raise exception 'Delete failed'; end if;
  if exists(select 1 from public.solana_recovery_backups where credential_id='sql_recovery_credential_123') then raise exception 'Backup not removed'; end if;
end $$;
rollback;
