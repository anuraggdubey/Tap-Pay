-- Bounded retention for expired challenges and hashed rate buckets.
do $$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('identity-state-cleanup','17 * * * *','select public.purge_identity_state();');
 else raise notice 'Schedule public.purge_identity_state() hourly when pg_cron is available';
 end if;
end $$;
