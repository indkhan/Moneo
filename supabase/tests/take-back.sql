do $$
declare ws uuid; actor uuid; shop uuid; imp uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); made uuid; kept uuid; older uuid; cash uuid; card uuid:=gen_random_uuid(); no_card uuid:=gen_random_uuid();
  out_leg uuid:=gen_random_uuid(); src uuid; own text; saved jsonb; entry public.transactions%rowtype; seen record; series uuid; anchor uuid:=gen_random_uuid();
begin
  actor:=gen_random_uuid();
  insert into auth.users(id,email) values(actor,'qa-'||actor||'@example.invalid');
  select id into ws from public.workspaces where owner_id=actor;

  insert into public.workspace_settings(workspace_id,timezone) values(ws,'Europe/Berlin') on conflict (workspace_id) do update set timezone=excluded.timezone;
  own:=jsonb_build_object('sub',actor,'role','authenticated')::text;
  perform set_config('request.jwt.claims',own,true); perform set_config('request.jwt.claim.sub',actor::text,true);

  insert into public.accounts(workspace_id,name,type,currency_code,created_at) values(ws,'Older','checking','EUR',now()-interval '1 day') returning id into older;
  insert into public.transactions(id,workspace_id,account_id,posted_on,description,amount_minor,currency_code,kind) values(out_leg,ws,older,'2026-03-02','Shop',-2000,'EUR','ordinary');
  perform public.set_payment_meaning(out_leg,0,'neither');
  update public.transactions set note='later edit', version=version+1 where id=out_leg;
  perform public.set_payment_meaning(out_leg,2,'spent');
  if (select (meaning,meaning_by) from public.transactions where id=out_leg) is distinct from (null::text,null::text) then raise exception 'A left-out payment cannot be counted again'; end if;
  begin perform public.set_payment_meaning(out_leg,3,'earned'); raise exception 'Money out was earned'; exception when sqlstate '22023' then null; end;

  insert into public.accounts(workspace_id,name,type,currency_code) values(ws,'Made here','checking','EUR') returning id into made;
  insert into public.accounts(workspace_id,name,type,currency_code) values(ws,'Used since','checking','EUR') returning id into kept;
  insert into public.imports(id,workspace_id,filename,storage_path,file_hash,status,total_rows,new_rows,created_at,route_accounts) values
    (imp,ws,'a.csv','x','take-back-a','completed',1,1,now()-interval '1 minute',jsonb_build_object('["Made here","EUR"]',made,'["Used since","EUR"]',kept,'["Older","EUR"]',older));
  update public.accounts set created_at=now() where id in(made,kept);
  insert into public.own_account_identifiers(workspace_id,iban,account_id,label,confirmed) values(ws,'DE02120300000000202051',made,'Made here',true);
  insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code) values(ws,made,'2026-03-03','Imported',-100,'EUR') returning * into entry;
  insert into public.transactions(workspace_id,account_id,posted_on,description,amount_minor,currency_code) values(ws,kept,'2026-03-03','By hand',-100,'EUR');
  src:=gen_random_uuid();
  insert into public.source_transactions(id,workspace_id,import_id,row_number,original_row,status) values(src,ws,imp,2,'{}','new');
  insert into public.transaction_sources(transaction_id,source_transaction_id) values(entry.id,src);
  perform public.undo_import(imp,1,0);
  if exists(select 1 from public.accounts where id=made) then raise exception 'An undone import left its empty account'; end if;
  if (select count(*) from public.accounts where id in(kept,older))<>2 then raise exception 'An undone import took an account that is in use'; end if;
  if exists(select 1 from public.own_account_identifiers where workspace_id=ws) then raise exception 'An undone import left its IBAN'; end if;

  insert into public.accounts(workspace_id,name,type,currency_code) values(ws,'Cash','cash','EUR') returning id into cash;
  insert into public.agent_proposals(id,workspace_id,agent,kind,conflict_key,title,status) values(card,ws,'chat','cash_withdrawal','cash:'||card,'Cash','accepted');
  saved:=public.create_manual_transaction(cash,'2026-03-04','Cash withdrawn from the bank','5000','posted',null,'',card);
  select * into entry from public.transactions where id=(saved->>'id')::uuid;
  perform public.mark_own_named_transfer(entry.id,entry.version,'cash');
  saved:=public.record_manual_balance(cash,'0','2026-03-03',false,null,null,0,gen_random_uuid());
  update public.agent_proposals set result=jsonb_build_object('snapshotId',saved->>'snapshotId','accountId',cash,'createdAccount',true) where id=card;
  perform public.reopen_proposal(card);
  if exists(select 1 from public.transactions where id=entry.id) or exists(select 1 from public.accounts where id=cash) then raise exception 'Undone cash is still there'; end if;
  if (select status from public.agent_proposals where id=card)<>'proposed' then raise exception 'The cash card did not come back'; end if;
  if (select count(*) from public.manual_transaction_entries where workspace_id=ws and undone_at is not null and request_id<>card)<>1 then raise exception 'The undone cash has no history, or the card cannot be answered again'; end if;
  begin perform public.reopen_proposal(card); raise exception 'An open card was opened again'; exception when sqlstate '22023' then null; end;

  insert into public.recurring_series(workspace_id,account_id,label,normalized_label,cadence,currency_code,amount_min_minor,amount_max_minor,occurrences,status,run_anchor_id)
    values(ws,older,'Gym','run:'||anchor,'monthly','EUR',-1000,-1000,3,'dismissed',anchor) returning id into series;
  insert into public.agent_proposals(id,workspace_id,agent,kind,conflict_key,title,status,payload) values(no_card,ws,'chat','recurring_edit','recurring_new:'||anchor||':monthly','Gym','rejected',
    jsonb_build_object('action','confirm','series',jsonb_build_object('accountId',older,'runAnchorId',anchor,'cadence','monthly')));
  perform public.reopen_proposal(no_card);
  if (select status from public.recurring_series where id=series)<>'pending' then raise exception 'A dismissed bill did not come back'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',gen_random_uuid(),'role','authenticated')::text,true); perform set_config('request.jwt.claim.sub','',true);
  begin perform public.reopen_proposal(no_card); raise exception 'Somebody else opened a card'; exception when sqlstate 'P0002' then null; end;
end $$;
