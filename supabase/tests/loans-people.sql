do $$
declare actor uuid:=gen_random_uuid(); workspace uuid; account uuid:=gen_random_uuid(); sam uuid; loan uuid:=gen_random_uuid(); second_loan uuid:=gen_random_uuid(); debt uuid:=gen_random_uuid();
  dinner uuid; share uuid; receipt uuid; sent uuid; other uuid; result jsonb; request uuid:=gen_random_uuid(); decision jsonb; event uuid; record jsonb;
begin
  insert into auth.users(id,email) values(actor,'qa-loans-'||actor||'@example.invalid');
  select id into strict workspace from public.workspaces where owner_id=actor;
  insert into public.workspace_settings(workspace_id,timezone) values(workspace,'Europe/Berlin');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  insert into public.accounts(id,workspace_id,name,currency_code) values(account,workspace,'Loans','EUR');
  sam := (public.create_expense_person('Sam')->>'id')::uuid;

  record := jsonb_build_object('kind','asset','name','Lent to SAM ','currency_code','EUR','amount_minor','10000','as_of','2026-09-01');
  perform public.edit_wealth_item(loan,0,record,false,gen_random_uuid());
  insert into public.wealth_items(id,workspace_id,kind,name,currency_code,amount_minor,as_of) values(second_loan,workspace,'asset','Lent to Sam','EUR',4000,'2026-09-02'),(debt,workspace,'debt','Owed to Sam','EUR',-5000,'2026-09-03');
  if (select count(*) from public.wealth_items where person_id=sam)<>3 then raise exception 'Loans did not join the saved person'; end if;

  perform public.edit_wealth_item(second_loan,1,jsonb_build_object('kind','asset','name','Lent to Alex','currency_code','EUR','amount_minor','4000','as_of','2026-09-02'),false,request);
  if (select p.name from public.wealth_items w join public.expense_people p on p.id=w.person_id where w.id=second_loan) is distinct from 'Alex' then raise exception 'Renamed loan kept its old person'; end if;
  select id into strict event from public.wealth_events where request_id=request;
  perform public.undo_wealth_event(event,2);
  if (select person_id from public.wealth_items where id=second_loan) is distinct from sam then raise exception 'Undo did not move the loan back'; end if;
  update public.wealth_items set name='Car' where id=second_loan;
  if (select person_id from public.wealth_items where id=second_loan) is not null then raise exception 'An ordinary asset kept a person'; end if;
  update public.wealth_items set name='Lent to Sam' where id=second_loan;

  dinner := (public.create_manual_transaction(account,'2026-09-10','Dinner','-6000','posted',null,'',gen_random_uuid())->>'id')::uuid;
  perform public.split_transaction(dinner,0,jsonb_build_array(jsonb_build_object('amount_minor','-3000','category_id',null,'note',''),
    jsonb_build_object('amount_minor','-3000','category_id',null,'note','','person_id',sam)),gen_random_uuid());
  select id into strict share from public.transaction_splits where parent_transaction_id=dinner and person_id=sam;
  receipt := (public.create_manual_transaction(account,'2026-10-01','From Sam','15000','posted',null,'',gen_random_uuid())->>'id')::uuid;

  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',receipt,'paymentVersion',0,'personId',sam,'candidatePersonIds',jsonb_build_array(sam),'suggestedShareIds',jsonb_build_array(loan,share))));
  perform set_config('request.jwt.claim.role','authenticated',true);
  if (select amount_minor from public.wealth_items where id=loan)<>10000 then raise exception 'A question changed the loan'; end if;

  decision := jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',share,'transactionVersion',1,'amountMinor','3000')),
    'loans',jsonb_build_array(jsonb_build_object('itemId',loan,'amountMinor','12001')));
  begin perform public.decide_shared_payback(receipt,0,gen_random_uuid(),decision); raise exception 'Loan overpaid' using errcode='ZX001'; exception when invalid_parameter_value then null; end;
  if exists(select 1 from public.shared_payback_allocations where payment_id=receipt) then raise exception 'A refused decision left half of it behind'; end if;
  decision := jsonb_set(decision,'{loans,0,amountMinor}','"10000"');
  request := gen_random_uuid();
  perform public.decide_shared_payback(receipt,0,request,decision);
  if public.decide_shared_payback(receipt,0,request,decision)->>'replayed' is distinct from 'true' or (select count(*) from public.iou_repayments where transaction_id=receipt)<>1 then raise exception 'Retry applied the loan twice'; end if;
  begin perform public.decide_shared_payback(receipt,0,request,jsonb_set(decision,'{loans,0,amountMinor}','"9999"')); raise exception 'Request reused' using errcode='ZX001'; exception when invalid_parameter_value then null; end;
  if (select removed_at from public.wealth_items where id=loan) is null or public.shared_share_open_minor(share)<>0 then raise exception 'One payment did not settle the loan and the share together'; end if;
  if (select remaining_minor from public.shared_payback_review_rows where payment_id=receipt)<>2000 then raise exception 'Wrong amount left on the payment'; end if;
  if (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=receipt)<>15000
    or (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=receipt and kind='ordinary')<>2000
    or (select count(*) from public.effective_transactions where parent_transaction_id=receipt and person_id is null and kind='transfer' and amount_minor=10000)<>1
    then raise exception 'Only the unmatched rest may count as income'; end if;

  select wealth_event_id into strict event from public.iou_repayments where transaction_id=receipt;
  perform public.undo_wealth_event(event,(select version from public.wealth_items where id=loan));
  if (select status from public.shared_payback_reviews where payment_id=receipt)<>'confirmed' then raise exception 'Undoing the loan reopened a question its share still answers'; end if;
  perform public.undo_shared_payback((select id from public.shared_payback_allocations where payment_id=receipt and undone_at is null),(select version from public.transactions where id=receipt),gen_random_uuid());
  if (select status from public.shared_payback_reviews where payment_id=receipt)<>'pending' then raise exception 'Undoing everything must ask again'; end if;

  request := gen_random_uuid();
  perform public.decide_shared_payback(receipt,(select version from public.transactions where id=receipt),request,jsonb_build_object('kind','confirm','shares','[]'::jsonb,'loans',jsonb_build_array(jsonb_build_object('itemId',loan,'amountMinor','10000'))));
  begin perform public.decide_shared_payback(receipt,(select version from public.transactions where id=receipt),gen_random_uuid(),'{"kind":"unrelated"}'); raise exception 'A linked payment was marked unrelated' using errcode='ZX001'; exception when invalid_parameter_value then null; end;
  select wealth_event_id into strict event from public.iou_repayments where transaction_id=receipt and undone_at is null;
  perform public.undo_wealth_event(event,(select version from public.wealth_items where id=loan));
  if not exists(select 1 from public.shared_payback_review_rows where payment_id=receipt and status='pending' and remaining_minor=15000) then raise exception 'Undoing a loan repayment must ask again'; end if;
  perform public.decide_shared_payback(receipt,(select version from public.transactions where id=receipt),gen_random_uuid(),'{"kind":"unrelated"}');

  sent := (public.create_manual_transaction(account,'2026-10-02','To Sam','-2000','posted',null,'',gen_random_uuid())->>'id')::uuid;
  begin perform public.decide_shared_payback(sent,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares','[]'::jsonb,'loans',jsonb_build_array(jsonb_build_object('itemId',loan,'amountMinor','2000')))); raise exception 'Money sent paid back money lent' using errcode='ZX001'; exception when invalid_parameter_value then null; end;
  perform public.decide_shared_payback(sent,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares','[]'::jsonb,'loans',jsonb_build_array(jsonb_build_object('itemId',debt,'amountMinor','2000'))));
  if (select amount_minor from public.wealth_items where id=debt)<>-3000 then raise exception 'Repaying what the owner owes did not reduce it'; end if;
  if exists(select 1 from public.effective_transactions where parent_transaction_id=sent and kind='ordinary') then raise exception 'Repaying a loan counted as spending'; end if;

  other := (public.create_manual_transaction(account,'2026-08-01','From Sam','100','posted',null,'',gen_random_uuid())->>'id')::uuid;
  begin perform public.decide_shared_payback(other,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares','[]'::jsonb,'loans','[]'::jsonb)); raise exception 'Empty decision accepted' using errcode='ZX001'; exception when invalid_parameter_value then null; end;
end;
$$;
