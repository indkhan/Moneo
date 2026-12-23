do $$
declare actor uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); workspace uuid; eur uuid:=gen_random_uuid(); usd uuid:=gen_random_uuid(); debit uuid; credit uuid; link uuid; days text;
begin
  insert into auth.users(id,email) values(actor,'qa-rates-'||actor||'@example.invalid'),(other,'qa-rates-'||other||'@example.invalid');
  select id into strict workspace from public.workspaces where owner_id=actor;
  insert into public.workspace_settings(workspace_id,timezone) values(workspace,'Europe/Berlin');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  insert into public.accounts(id,workspace_id,name,currency_code) values(eur,workspace,'Euros','EUR'),(usd,workspace,'Dollars','USD');
  insert into public.fx_rates(workspace_id,from_currency,to_currency,rate_text,rate_date,source) values
    (workspace,'EUR','USD','1.05','2026-09-01','European Central Bank'),(workspace,'EUR','USD','1.1','2026-10-02','European Central Bank'),(workspace,'EUR','USD','1.2','2026-10-05','European Central Bank'),(workspace,'EUR','USD','1.3','2026-11-02','European Central Bank');

  select string_agg(rate_date::text,',' order by rate_date) into days from public.exchange_rates_for(workspace,'EUR','2026-10-03','2026-10-31');
  if days is distinct from '2026-10-02,2026-10-05' then raise exception 'A period needs the rate in force at its start and those inside it, got %',days; end if;
  select string_agg(rate_date::text,',' order by rate_date) into days from public.exchange_rates_for(workspace,'EUR','2026-08-01','2026-08-31');
  if days is distinct from '2026-09-01' then raise exception 'A period before the first rate needs the earliest one, got %',days; end if;
  if (select string_agg(currency_code,',' order by currency_code) from public.currencies_in_use(workspace)) is distinct from 'EUR,USD' then raise exception 'Currencies in use were not found'; end if;

  debit:=(public.create_manual_transaction(eur,'2026-10-06','Euros out','-10000','posted',null,'',gen_random_uuid())->>'id')::uuid;
  credit:=(public.create_manual_transaction(usd,'2026-10-06','Dollars in','11800','posted',null,'',gen_random_uuid())->>'id')::uuid;
  link:=(public.link_transactions('transfer',debit,0,credit,0,null,'[]',gen_random_uuid())->>'linkId')::uuid;
  if not exists(select 1 from public.transaction_links where id=link and fx_evidence->>'source'='amounts' and fx_evidence->>'from_minor'='10000' and fx_evidence->>'to_minor'='11800') then raise exception 'Transfer between currencies lost the amounts its rate comes from'; end if;
  if (select count(*) from public.transactions where id in(debit,credit) and kind='transfer')<>2 then raise exception 'Transfer between currencies still counts as spending'; end if;
  if (select count(*) from public.fx_rates r where r.workspace_id=workspace)<>4 then raise exception 'A transfer changed the stored rates'; end if;

  debit:=(public.create_manual_transaction(eur,'2026-10-06','Unrelated out','-10000','posted',null,'',gen_random_uuid())->>'id')::uuid;
  credit:=(public.create_manual_transaction(usd,'2026-10-06','Unrelated in','20000','posted',null,'',gen_random_uuid())->>'id')::uuid;
  begin
    perform public.link_transactions('transfer',debit,0,credit,0,null,'[]',gen_random_uuid());
    raise exception 'Amounts far from the day''s rate were linked' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  perform set_config('request.jwt.claim.sub',other::text,true);
  set local role authenticated;
  if exists(select 1 from public.exchange_rates_for(workspace,'EUR','2026-01-01','2026-12-31')) or exists(select 1 from public.currencies_in_use(workspace)) then raise exception 'Another owner read rates or currencies'; end if;
  reset role;
end $$;
