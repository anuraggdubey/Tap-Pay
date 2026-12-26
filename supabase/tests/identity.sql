begin;
do $$
begin
 if has_table_privilege('anon','public.usernames','SELECT') then raise exception 'anonymous enumeration allowed'; end if;
 if has_table_privilege('authenticated','public.username_challenges','INSERT') then raise exception 'untrusted challenge writes allowed'; end if;
 if has_function_privilege('anon','public.apply_username_proof(uuid)','EXECUTE') then raise exception 'untrusted proof mutation allowed'; end if;
 if not has_function_privilege('anon','public.resolve_username_details(text,text)','EXECUTE') then raise exception 'exact lookup unavailable'; end if;
end $$;
insert into public.username_challenges(nonce,cluster,action,username,wallet_address) values
('10000000-0000-4000-8000-000000000001','devnet','register','alice','So11111111111111111111111111111111111111112');
select public.apply_username_proof('10000000-0000-4000-8000-000000000001');
do $$ begin
 if (select wallet_address from public.resolve_username_details('alice','devnet')) <> 'So11111111111111111111111111111111111111112' then raise exception 'lookup incorrect'; end if;
 if public.reverse_resolve_address('so11111111111111111111111111111111111111112','devnet') is not null then raise exception 'address lowercased'; end if;
 if exists(select * from public.resolve_username_details('alice','mainnet-beta')) then raise exception 'cluster leak'; end if;
 begin perform public.apply_username_proof('10000000-0000-4000-8000-000000000001'); raise exception 'replay accepted'; exception when raise_exception then if sqlerrm='replay accepted' then raise; end if; end;
end $$;
rollback;
