-- New money: which account it lands in, own transfers in the background, what incoming payments mean, and the way back.
do $$
declare actor uuid:=gen_random_uuid(); ws uuid; bank uuid:=gen_random_uuid(); giro uuid; savings uuid; renamed uuid; imp uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid();
  out_leg uuid:=gen_random_uuid(); in_leg uuid:=gen_random_uuid(); bought uuid:=gen_random_uuid(); returned uuid:=gen_random_uuid(); friend uuid:=gen_random_uuid(); src uuid; answer uuid; seen record; own text:='{"role":"authenticated","sub":"'||actor||'"}';
begin
  insert into auth.users(id,email) values(actor,'qa-'||actor||'@example.invalid');
  select id into strict ws from public.workspaces where owner_id=actor;
  insert into public.bank_connections(id,workspace_id,aspsp_name,aspsp_country,status,session_id_encrypted,valid_until) values(bank,ws,'Test Bank','DE','active','sealed',now()+interval '30 days');
  insert into public.bank_connection_accounts(connection_id,workspace_id,provider_account_uid,iban,currency_code,account_name) values
    (bank,ws,'giro','DE02120300000000202051','EUR','Test Bank ••2051'),(bank,ws,'savings',null,'EUR','Test Bank ••2051');
  insert into public.own_account_identifiers(workspace_id,iban,label) values(ws,'DE02120300000000202051','My other bank');
  insert into public.organize_identities(id,workspace_id,kind,display_name) values(shop,ws,'merchant','Shop');
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);

  giro:=public.settle_bank_account(bank,'giro'); savings:=public.settle_bank_account(bank,'savings');
  if (select name from public.accounts where id=savings)<>'Test Bank ••2051 2' then raise exception 'Two bank accounts landed under one name'; end if;
  if (select account_id from public.own_account_identifiers where workspace_id=ws)<>giro then raise exception 'A declared IBAN was not tied to its account'; end if;
  update public.accounts set name='Everyday' where id=giro;
  if public.settle_bank_account(bank,'giro')<>giro then raise exception 'A renamed account was opened twice'; end if;

  insert into public.imports(id,workspace_id,filename,storage_path,file_hash,status,total_rows,new_rows) values(imp,ws,'a.csv','x','x','completed',5,5);
  insert into public.transactions(id,workspace_id,account_id,posted_on,description,amount_minor,currency_code,kind,identity_id) values
    (out_leg,ws,giro,'2026-03-02','To savings',-20000,'EUR','transfer',null),(in_leg,ws,savings,'2026-03-03','From giro',20000,'EUR','ordinary',null),
    (bought,ws,giro,'2026-03-05','Shop order',-3999,'EUR','ordinary',shop),(returned,ws,giro,'2026-04-04','Shop order',3999,'EUR','ordinary',shop),(friend,ws,giro,'2026-04-05','Anna',1500,'EUR','ordinary',null);
  for seen in select t.id, row_number() over () n from public.transactions t where t.workspace_id=ws and t.id<>out_leg loop
    src:=gen_random_uuid();
    insert into public.source_transactions(id,workspace_id,import_id,row_number,original_row,status) values(src,ws,imp,seen.n+1,'{}','new');
    insert into public.transaction_sources(transaction_id,source_transaction_id) values(seen.id,src);
  end loop;

  perform public.link_transactions('transfer',out_leg,0,in_leg,0,null,'[]',gen_random_uuid());
  if (select count(*) from public.transactions where id in(out_leg,in_leg) and kind='transfer' and transfer_id is not null)<>2 then raise exception 'The worker did not pair a marked leg'; end if;
  perform public.link_transactions('refund',returned,0,bought,0,null,'[]',gen_random_uuid());
  select kind, counts_on, posted_on into seen from public.effective_transactions where id=returned;
  if (seen.kind,seen.counts_on,seen.posted_on) is distinct from ('refund','2026-03-05'::date,'2026-04-04'::date) then raise exception 'A refund does not count against its purchase: %', seen; end if;

  if public.derive_payment_meanings(ws,jsonb_build_array(jsonb_build_object('id',friend,'meaning','unsure')))<>1 then raise exception 'Meaning not stored'; end if;
  if (select kind from public.effective_transactions where id=friend)<>'transfer' then raise exception 'An unclear payment counts as income'; end if;
  perform set_config('request.jwt.claims',own,true);
  perform public.set_payment_meaning(friend,0,'back');
  if (select kind from public.effective_transactions where id=friend)<>'refund' then raise exception 'Money back does not lower spending'; end if;
  if public.derive_payment_meanings(ws,jsonb_build_array(jsonb_build_object('id',friend,'meaning','earned')))<>0 then raise exception 'Moneo overruled the owner'; end if;
  begin perform public.set_payment_meaning(friend,0,'earned'); raise exception 'A stale change was accepted'; exception when sqlstate 'PT409' then null; end;
  perform public.undo_transaction_correction((select id from public.correction_events where transaction_id=friend and not undone),1);
  if (select (meaning,meaning_by) from public.transactions where id=friend) is distinct from ('unsure'::text,'system'::text) then raise exception 'Undo did not bring the meaning back'; end if;

  answer:=public.answer_payee(shop,'back');
  if (select incoming from public.organize_memory where identity_id=shop)<>'back' then raise exception 'Answer not remembered'; end if;
  perform public.undo_payee_answer(answer);
  if exists(select 1 from public.organize_memory where identity_id=shop) then raise exception 'Undone answer still remembered'; end if;

  delete from public.correction_events where transaction_id=friend;
  if not (public.preview_import_undo(imp)->>'safe')::boolean then raise exception 'Automatic links hold an import: %', public.preview_import_undo(imp); end if;
  perform public.undo_import(imp,4,0);
  if (select (kind,transfer_id) from public.transactions where id=out_leg) is distinct from ('transfer'::text,null::uuid) then raise exception 'The other side did not go back to how it was'; end if;
  if (select count(*) from public.transactions where workspace_id=ws)<>1 then raise exception 'Import not undone'; end if;

  insert into public.organize_identities(id,workspace_id,kind,display_name) values(gen_random_uuid(),ws,'person','Me at another bank') returning id into shop;
  insert into public.organize_identity_aliases(workspace_id,identity_id,alias_type,value) values(ws,shop,'iban','DE44500105175407324931');
  insert into public.own_account_identifiers(workspace_id,iban,label) values(ws,'DE44500105175407324931','Mine');
  if (select kind from public.organize_identities where id=shop)<>'own_account' then raise exception 'An own IBAN is still somebody else'; end if;
  insert into public.organize_identity_aliases(workspace_id,identity_id,alias_type,value) values(ws,shop,'counterparty_name','me beispiel');
  update public.transactions set identity_id=null where id=out_leg;
  perform public.resolve_organize_identities(ws,jsonb_build_array(jsonb_build_object('transaction_id',out_leg,'kind','person','display_name','Me Beispiel','aliases',
    '[{"type":"iban","value":"DE98500105175407324932"},{"type":"counterparty_name","value":"me beispiel"}]'::jsonb)));
  if (select i.kind from public.transactions t join public.organize_identities i on i.id=t.identity_id where t.id=out_leg) is distinct from 'person' then raise exception 'A shared name made a strange account the owner''s'; end if;
  delete from public.own_account_identifiers where workspace_id=ws and iban='DE44500105175407324931';
  if (select (kind,before_own) from public.organize_identities where id=shop) is distinct from ('person'::text,null::jsonb) then raise exception 'Taking an own IBAN back did not bring the payee back'; end if;
end $$;
