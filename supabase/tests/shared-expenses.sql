-- Shared expenses: people splits, queued payback reviews, confirmed allocations,
-- proportional merchant refunds, dependent undo, capacity and ownership. Synthetic data only.
do $$
declare
  actor uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  workspace uuid;
  account uuid := gen_random_uuid();
  usd_account uuid := gen_random_uuid();
  dining uuid := gen_random_uuid();
  ali uuid;
  sara uuid;
  foreign_person uuid;
  result jsonb;
  d1 uuid; d1_set uuid; ali_d1 uuid; sara_d1 uuid;
  r1 uuid; ali_r1 uuid; sara_r1 uuid;
  c1 uuid;
  pay_a uuid; pay_s uuid; pay_p uuid; pay_m uuid; pay_r uuid; pay_u uuid; pay_n uuid; pay_i uuid;
  p3 uuid; ali_p3 uuid; sara_p3 uuid;
  p6 uuid; ali_p6 uuid; sara_p6 uuid;
  p7 uuid; ali_p7 uuid; sara_p7 uuid;
  p10 uuid; ali_p10 uuid;
  p8 uuid; ali_p8 uuid; sara_p8 uuid;
  p9 uuid; p9_set uuid; ali_p9 uuid; sara_p9 uuid;
  refund8 uuid; return8 uuid; return8b uuid; link8 uuid; alloc_return8 uuid;
  rr uuid;
  fx_pay uuid; sign_pay uuid; pending_pay uuid; transfer_pay uuid;
  pay_m2 uuid; pay_b uuid;
  ident_sara uuid; ident_ali uuid;
  imp uuid; src uuid;
  req uuid;
  dummy jsonb;
  hotel uuid; ali_hotel uuid; hotel_pay uuid; hotel_alloc uuid; treat uuid;
begin
  insert into auth.users(id,email) values(actor,'qa-'||actor||'@example.invalid'),(stranger,'qa-'||stranger||'@example.invalid');
  select id into strict workspace from public.workspaces where owner_id=actor;
  insert into public.workspace_settings(workspace_id,timezone) values(workspace,'Europe/Berlin');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  insert into public.accounts(id,workspace_id,name,currency_code) values(account,workspace,'Shared','EUR'),(usd_account,workspace,'Shared USD','USD');
  insert into public.categories(id,workspace_id,name) values(dining,workspace,'Dining') on conflict (workspace_id,name) do nothing;
  select id into strict dining from public.categories where workspace_id=workspace and name='Dining';

  result := public.create_expense_person('Ali');
  ali := (result->>'id')::uuid;
  result := public.create_expense_person('Sara');
  sara := (result->>'id')::uuid;
  result := public.create_expense_person(' ALI ');
  if (result->>'id')::uuid <> ali or result->>'name' <> 'Ali' then raise exception 'Duplicate person name made a second person'; end if;
  perform set_config('request.jwt.claim.sub',stranger::text,true);
  result := public.create_expense_person('Foreign');
  foreign_person := (result->>'id')::uuid;
  perform set_config('request.jwt.claim.sub',actor::text,true);

  result := public.create_manual_transaction(account,'2026-10-01','Dinner','-9000','posted',dining,'',gen_random_uuid());
  d1 := (result->>'id')::uuid;
  result := public.split_transaction(d1,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-3000','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-3000','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-3000','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  d1_set := (result->>'setId')::uuid;
  select id into ali_d1 from public.transaction_splits where split_set_id=d1_set and person_id=ali;
  select id into sara_d1 from public.transaction_splits where split_set_id=d1_set and person_id=sara;
  if (select count(*) from public.effective_transactions where parent_transaction_id=d1) <> 3
    or (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=d1 and person_id is null) <> -3000
    or (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=d1 and kind='transfer' and person_id=ali) <> -3000
    or exists(select 1 from public.effective_transactions where id=d1)
    then raise exception 'Dinner effective split wrong'; end if;
  if (select count(*) from public.transaction_category_ledger where id=d1) <> 1
    or not exists(select 1 from public.transaction_category_ledger where id=d1 and category_id=dining and amount_minor=-9000)
    then raise exception 'Category ledger must show only the personal line'; end if;
  if public.shared_share_open_minor(ali_d1) <> 3000 or public.shared_share_open_minor(sara_d1) <> 3000
    or (select open_minor from public.shared_expense_shares where id=ali_d1) <> 3000
    then raise exception 'Dinner open shares wrong'; end if;
  begin
    perform public.split_transaction(d1,1,jsonb_build_array(
      jsonb_build_object('amount_minor','-4500','category_id',null,'note',''),
      jsonb_build_object('amount_minor','-4500','category_id',null,'note','')),gen_random_uuid());
    raise exception 'Second active split accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-01','Rounding','-100','posted',dining,'',gen_random_uuid());
  r1 := (result->>'id')::uuid;
  perform public.split_transaction(r1,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-34','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-33','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-33','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  select id into ali_r1 from public.transaction_splits where person_id=ali and parent_transaction_id=r1;
  select id into sara_r1 from public.transaction_splits where person_id=sara and parent_transaction_id=r1;
  if public.shared_share_open_minor(ali_r1) <> 33 or public.shared_share_open_minor(sara_r1) <> 33 then raise exception 'Rounding shares wrong'; end if;

  result := public.create_manual_transaction(account,'2026-10-01','Category only','-1000','posted',null,'',gen_random_uuid());
  c1 := (result->>'id')::uuid;
  perform public.split_transaction(c1,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-600','category_id',dining,'note',''),
    jsonb_build_object('amount_minor','-400','category_id',null,'note','')),gen_random_uuid());
  if (select count(*) from public.effective_transactions where parent_transaction_id=c1 and kind<>'ordinary') <> 0
    then raise exception 'Category only split changed kind'; end if;
  result := public.create_manual_transaction(account,'2026-10-02','Refund candidate','100','posted',null,'',gen_random_uuid());
  begin
    perform public.mark_transaction_refund((result->>'id')::uuid,0,c1);
    raise exception 'Category split refund link accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-01','Person category','-1000','posted',null,'',gen_random_uuid());
  begin
    perform public.split_transaction((result->>'id')::uuid,0,jsonb_build_array(
      jsonb_build_object('amount_minor','-500','category_id',dining,'note','','person_id',ali),
      jsonb_build_object('amount_minor','-500','category_id',null,'note','')),gen_random_uuid());
    raise exception 'Person share with category accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  result := public.create_manual_transaction(account,'2026-10-01','Duplicate person','-1000','posted',null,'',gen_random_uuid());
  begin
    perform public.split_transaction((result->>'id')::uuid,0,jsonb_build_array(
      jsonb_build_object('amount_minor','-400','category_id',null,'note','','person_id',ali),
      jsonb_build_object('amount_minor','-300','category_id',null,'note','','person_id',ali),
      jsonb_build_object('amount_minor','-300','category_id',null,'note','')),gen_random_uuid());
    raise exception 'Duplicate person line accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  result := public.create_manual_transaction(account,'2026-10-01','Foreign person','-1000','posted',null,'',gen_random_uuid());
  begin
    perform public.split_transaction((result->>'id')::uuid,0,jsonb_build_array(
      jsonb_build_object('amount_minor','-500','category_id',null,'note','','person_id',foreign_person),
      jsonb_build_object('amount_minor','-500','category_id',null,'note','')),gen_random_uuid());
    raise exception 'Foreign person split accepted' using errcode='ZX001';
  exception when sqlstate 'P0002' then null; end;
  result := public.create_manual_transaction(account,'2026-10-01','Money in','1000','posted',null,'',gen_random_uuid());
  begin
    perform public.split_transaction((result->>'id')::uuid,0,jsonb_build_array(
      jsonb_build_object('amount_minor','500','category_id',null,'note','','person_id',ali),
      jsonb_build_object('amount_minor','500','category_id',null,'note','')),gen_random_uuid());
    raise exception 'Person share on money in accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-03','Ali pays','3000','posted',null,'',gen_random_uuid());
  pay_a := (result->>'id')::uuid;
  begin
    perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_a,'paymentVersion',0,'personId',ali,'candidatePersonIds',jsonb_build_array(ali),'suggestedShareIds',jsonb_build_array(ali_d1))));
    raise exception 'Owner queued a payback review' using errcode='ZX001';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_a,'paymentVersion',0,'personId',ali,'candidatePersonIds',jsonb_build_array(ali,sara),'suggestedShareIds',jsonb_build_array(ali_d1))));
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_a,'paymentVersion',0,'personId',ali,'candidatePersonIds',jsonb_build_array(ali,sara),'suggestedShareIds',jsonb_build_array(ali_d1))));
  perform set_config('request.jwt.claim.role','authenticated',true);
  if (select count(*) from public.shared_payback_reviews where payment_id=pay_a) <> 1
    or not exists(select 1 from public.shared_payback_reviews where payment_id=pay_a and status='pending')
    then raise exception 'Queued review wrong'; end if;
  if not exists(select 1 from public.effective_transactions where parent_transaction_id=pay_a and 'shared_payback' = any(review_reasons))
    then raise exception 'Pending payback must be unresolved in effective rows'; end if;
  if exists(select 1 from public.shared_payback_allocations where payment_id=pay_a) then raise exception 'Queue created allocations'; end if;

  req := gen_random_uuid();
  begin
    perform public.decide_shared_payback(pay_a,99,req,jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_d1,'transactionVersion',1,'amountMinor','3000'))));
    raise exception 'Stale payment version accepted' using errcode='ZX001';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.decide_shared_payback(pay_a,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_d1,'transactionVersion',99,'amountMinor','3000'))));
    raise exception 'Stale share version accepted' using errcode='ZX001';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.decide_shared_payback(pay_a,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_d1,'transactionVersion',1,'amountMinor','3001'))));
    raise exception 'Over allocated share accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.decide_shared_payback(pay_a,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(
      jsonb_build_object('shareId',ali_d1,'transactionVersion',1,'amountMinor','3000'),
      jsonb_build_object('shareId',sara_d1,'transactionVersion',1,'amountMinor','3000'))));
    raise exception 'Over capacity payment accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  perform public.decide_shared_payback(pay_a,0,req,jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_d1,'transactionVersion',1,'amountMinor','3000')),'rememberSenderAs',ali));
  if public.shared_share_open_minor(ali_d1) <> 0 or public.shared_share_open_minor(sara_d1) <> 3000
    or (select count(*) from public.shared_payback_allocations where payment_id=pay_a and undone_at is null) <> 1
    or not exists(select 1 from public.shared_payback_allocations where payment_id=pay_a and amount_minor=3000 and person_id=ali and payer_person_id=ali)
    then raise exception 'Confirmed payback wrong'; end if;
  if (select count(*) from public.effective_transactions where parent_transaction_id=pay_a) <> 1
    or not exists(select 1 from public.effective_transactions where parent_transaction_id=pay_a and kind='transfer' and person_id=ali and amount_minor=3000)
    then raise exception 'Confirmed payback effective rows wrong'; end if;
  perform public.decide_shared_payback(pay_a,0,req,jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_d1,'transactionVersion',1,'amountMinor','3000')),'rememberSenderAs',ali));
  if (select count(*) from public.shared_payback_allocations where payment_id=pay_a) <> 1 then raise exception 'Replay duplicated payback'; end if;
  begin
    perform public.decide_shared_payback(pay_a,1,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_d1,'transactionVersion',1,'amountMinor','1'))));
    raise exception 'Second confirm on confirmed payment accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-04','Sara pays','3000','posted',null,'',gen_random_uuid());
  pay_s := (result->>'id')::uuid;
  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_s,'paymentVersion',0,'personId',sara,'candidatePersonIds',jsonb_build_array(sara),'suggestedShareIds',jsonb_build_array(sara_d1))));
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform public.decide_shared_payback(pay_s,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',sara_d1,'transactionVersion',1,'amountMinor','3000'))));
  select id into rr from public.shared_payback_allocations where payment_id=pay_s;
  begin
    perform public.undo_shared_payback(rr,99,gen_random_uuid());
    raise exception 'Stale payback undo accepted' using errcode='ZX001';
  exception when sqlstate 'PT409' then null; end;
  perform public.undo_shared_payback(rr,1,gen_random_uuid());
  if public.shared_share_open_minor(sara_d1) <> 3000
    or not exists(select 1 from public.shared_payback_reviews where payment_id=pay_s and status='pending')
    then raise exception 'Payback undo did not reopen the share and review'; end if;
  perform public.undo_shared_payback(rr,1,gen_random_uuid());
  perform public.decide_shared_payback(pay_s,2,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',sara_d1,'transactionVersion',1,'amountMinor','3000'))));
  if public.shared_share_open_minor(sara_d1) <> 0 then raise exception 'Reconfirm after undo wrong'; end if;
  begin
    perform public.undo_transaction_splits(d1_set,1);
    raise exception 'Split undo with linked paybacks accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-05','Outing three','-4500','posted',dining,'',gen_random_uuid());
  p3 := (result->>'id')::uuid;
  perform public.split_transaction(p3,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-1500','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-1500','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-1500','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  select id into ali_p3 from public.transaction_splits where person_id=ali and parent_transaction_id=p3;
  select id into sara_p3 from public.transaction_splits where person_id=sara and parent_transaction_id=p3;
  result := public.create_manual_transaction(account,'2026-10-06','Ali partial','1000','posted',null,'',gen_random_uuid());
  pay_p := (result->>'id')::uuid;
  perform public.decide_shared_payback(pay_p,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p3,'transactionVersion',1,'amountMinor','1000'))));
  if public.shared_share_open_minor(ali_p3) <> 500 then raise exception 'Partial payback wrong'; end if;

  result := public.create_manual_transaction(account,'2026-10-05','Outing four','-6000','posted',dining,'',gen_random_uuid());
  p6 := (result->>'id')::uuid;
  perform public.split_transaction(p6,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-2000','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-2000','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-2000','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  select id into ali_p6 from public.transaction_splits where person_id=ali and parent_transaction_id=p6;
  select id into sara_p6 from public.transaction_splits where person_id=sara and parent_transaction_id=p6;
  result := public.create_manual_transaction(account,'2026-10-07','Combined','5000','posted',null,'',gen_random_uuid());
  pay_m := (result->>'id')::uuid;
  perform public.decide_shared_payback(pay_m,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(
    jsonb_build_object('shareId',ali_p3,'transactionVersion',1,'amountMinor','500'),
    jsonb_build_object('shareId',sara_p3,'transactionVersion',1,'amountMinor','1500'),
    jsonb_build_object('shareId',ali_p6,'transactionVersion',1,'amountMinor','2000'),
    jsonb_build_object('shareId',sara_p6,'transactionVersion',1,'amountMinor','1000'))));
  if public.shared_share_open_minor(ali_p3) <> 0 or public.shared_share_open_minor(sara_p3) <> 0
    or public.shared_share_open_minor(ali_p6) <> 0 or public.shared_share_open_minor(sara_p6) <> 1000
    then raise exception 'Combined payback wrong'; end if;
  if (select count(*) from public.effective_transactions where parent_transaction_id=pay_m) <> 4
    then raise exception 'Combined payback effective rows wrong'; end if;

  result := public.create_manual_transaction(account,'2026-10-08','Remainder','5000','posted',null,'',gen_random_uuid());
  pay_r := (result->>'id')::uuid;
  perform public.decide_shared_payback(pay_r,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',sara_p6,'transactionVersion',1,'amountMinor','1000'))));
  if not exists(select 1 from public.effective_transactions where parent_transaction_id=pay_r and kind='ordinary' and amount_minor=4000 and 'shared_payback' = any(review_reasons))
    then raise exception 'Partially linked remainder must stay unresolved until classified'; end if;
  perform public.correct_transaction(pay_r,1,'Dining','');
  if exists(select 1 from public.effective_transactions where parent_transaction_id=pay_r and kind='ordinary' and 'shared_payback' = any(review_reasons))
    then raise exception 'Classified remainder still unresolved'; end if;

  result := public.create_manual_transaction(account,'2026-10-05','Outing six','-3000','posted',dining,'',gen_random_uuid());
  p10 := (result->>'id')::uuid;
  perform public.split_transaction(p10,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-1000','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-1000','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-1000','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  select id into ali_p10 from public.transaction_splits where person_id=ali and parent_transaction_id=p10;
  result := public.create_manual_transaction(account,'2026-10-09','Gift','777','posted',null,'',gen_random_uuid());
  pay_u := (result->>'id')::uuid;
  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_u,'paymentVersion',0,'personId',null,'candidatePersonIds',jsonb_build_array(ali),'suggestedShareIds',jsonb_build_array(ali_p6))));
  if not exists(select 1 from public.shared_payback_reviews where payment_id=pay_u and status='pending' and person_id is null and candidate_person_ids=array[ali])
    then raise exception 'An unconfirmed sender must still enter payback review'; end if;
  result := public.apply_ai_organization(workspace,null,jsonb_build_array(jsonb_build_object('transaction_id',pay_u,'expected_version',0,
    'category_id',dining,'confidence','high','identity_key','pending-payment')));
  if (result->'skipped'->>'payback_review')::integer is distinct from 1 then raise exception 'An organizer result ignored payback review'; end if;
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform public.decide_shared_payback(pay_u,0,gen_random_uuid(),jsonb_build_object('kind','unrelated'));
  if not exists(select 1 from public.shared_payback_reviews where payment_id=pay_u and status='unrelated')
    or exists(select 1 from public.effective_transactions where parent_transaction_id=pay_u and 'shared_payback' = any(review_reasons))
    then raise exception 'Unrelated decision wrong'; end if;
  perform public.decide_shared_payback(pay_u,1,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p10,'transactionVersion',1,'amountMinor','777'))));
  if public.shared_share_open_minor(ali_p10) <> 223 then raise exception 'Confirm after unrelated wrong'; end if;

  result := public.create_manual_transaction(account,'2026-10-10','Stale suggestion','100','posted',null,'',gen_random_uuid());
  pay_n := (result->>'id')::uuid;
  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_n,'paymentVersion',0,'personId',sara,'candidatePersonIds',jsonb_build_array(sara),'suggestedShareIds',jsonb_build_array(sara_p6))));
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_n,'paymentVersion',0,'personId',sara,'candidatePersonIds',jsonb_build_array(sara),'suggestedShareIds',jsonb_build_array(sara_p6))));
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform public.correct_transaction(pay_n,0,'Dining','changed');
  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_n,'paymentVersion',0,'personId',sara,'candidatePersonIds',jsonb_build_array(sara),'suggestedShareIds',jsonb_build_array(sara_p6))));
  perform set_config('request.jwt.claim.role','authenticated',true);
  if not exists(select 1 from public.shared_payback_reviews where payment_id=pay_n and status='needs_fix')
    then raise exception 'Stale suggestion must need a fix'; end if;
  perform public.decide_shared_payback(pay_n,1,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p10,'transactionVersion',1,'amountMinor','100'))));
  if public.shared_share_open_minor(ali_p10) <> 123 then raise exception 'Confirm after needs_fix wrong'; end if;
  update public.transactions set amount_minor=50,version=version+1 where id=pay_n;
  if not exists(select 1 from public.shared_payback_reviews where payment_id=pay_n and status='needs_fix') then
    raise exception 'A changed booked payment must reopen for review'; end if;

  result := public.create_manual_transaction(account,'2026-10-05','Outing five','-6000','posted',dining,'',gen_random_uuid());
  p7 := (result->>'id')::uuid;
  perform public.split_transaction(p7,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-2000','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-2000','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-2000','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  select id into ali_p7 from public.transaction_splits where person_id=ali and parent_transaction_id=p7;
  select id into sara_p7 from public.transaction_splits where person_id=sara and parent_transaction_id=p7;
  result := public.create_manual_transaction(account,'2026-10-11','IOU and share','2000','posted',null,'',gen_random_uuid());
  pay_i := (result->>'id')::uuid;
  insert into public.wealth_items(id,workspace_id,kind,name,currency_code,amount_minor,as_of)
    values(md5('shared-wealth'||workspace)::uuid,workspace,'asset','Lent to Ali','EUR',5000,'2026-10-01');
  insert into public.wealth_events(workspace_id,item_id,actor_id,request_id,before,after)
    values(workspace,md5('shared-wealth'||workspace)::uuid,actor,gen_random_uuid(),null,'{}');
  insert into public.iou_repayments(workspace_id,item_id,transaction_id,wealth_event_id,applied_minor,currency_code,transaction_amount_minor,transaction_posted_on,request_id)
    values(workspace,md5('shared-wealth'||workspace)::uuid,pay_i,(select id from public.wealth_events where workspace_id=workspace and item_id=md5('shared-wealth'||workspace)::uuid),1500,'EUR',2000,'2026-10-11',gen_random_uuid());
  begin
    perform public.decide_shared_payback(pay_i,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p7,'transactionVersion',1,'amountMinor','2000'))));
    raise exception 'IOU counted payment reused for a share' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  perform public.decide_shared_payback(pay_i,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p7,'transactionVersion',1,'amountMinor','500'))));
  if public.shared_share_open_minor(ali_p7) <> 1500
    or (select remaining_minor from public.shared_payback_review_rows where payment_id=pay_i) <> 0
    then raise exception 'IOU capacity remainder wrong'; end if;
  begin
    perform public.apply_iou_repayment(md5('shared-wealth'||workspace)::uuid,pay_i,1,gen_random_uuid());
    raise exception 'A legacy loan reused an allocated shared-expense cent' using errcode='ZX001';
  exception when sqlstate '22023' then
    if sqlerrm not like 'This payment is already linked to a loan or shared expense%' then raise; end if;
  end;

  result := public.create_manual_transaction(account,'2026-10-05','Refund outing','-9000','posted',dining,'',gen_random_uuid());
  p8 := (result->>'id')::uuid;
  perform public.split_transaction(p8,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-3000','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-3000','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-3000','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  select id into ali_p8 from public.transaction_splits where person_id=ali and parent_transaction_id=p8;
  select id into sara_p8 from public.transaction_splits where person_id=sara and parent_transaction_id=p8;
  result := public.create_manual_transaction(account,'2026-10-12','Ali pays outing','3000','posted',null,'',gen_random_uuid());
  perform public.decide_shared_payback((result->>'id')::uuid,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p8,'transactionVersion',1,'amountMinor','3000'))));
  result := public.create_manual_transaction(account,'2026-10-13','Merchant refund','3000','posted',null,'',gen_random_uuid());
  refund8 := (result->>'id')::uuid;
  perform public.link_transactions('refund',refund8,0,p8,1,null,'[]',gen_random_uuid());
  if (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=refund8 and person_id is null) <> 1000
    or not exists(select 1 from public.effective_transactions where parent_transaction_id=refund8 and kind='refund' and category_id=dining and amount_minor=1000)
    or (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=refund8 and person_id=ali) <> 1000
    or (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=refund8 and person_id=sara) <> 1000
    then raise exception 'Proportional refund effective rows wrong'; end if;
  if public.shared_share_open_minor(ali_p8) <> -1000 or public.shared_share_open_minor(sara_p8) <> 2000
    then raise exception 'Refund credit and open shares wrong'; end if;
  result := public.create_manual_transaction(account,'2026-10-14','Return to Ali','-1000','posted',null,'',gen_random_uuid());
  return8 := (result->>'id')::uuid;
  perform public.decide_shared_payback(return8,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p8,'transactionVersion',1,'amountMinor','1000'))));
  select id into alloc_return8 from public.shared_payback_allocations where payment_id=return8;
  if not exists(select 1 from public.shared_payback_allocations where payment_id=return8 and amount_minor=-1000)
    or public.shared_share_open_minor(ali_p8) <> 0
    then raise exception 'Return allocation wrong'; end if;
  result := public.create_manual_transaction(account,'2026-10-14','Extra return','-500','posted',null,'',gen_random_uuid());
  return8b := (result->>'id')::uuid;
  begin
    perform public.decide_shared_payback(return8b,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p8,'transactionVersion',1,'amountMinor','500'))));
    raise exception 'Over return accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  select id into link8 from public.transaction_links where primary_transaction_id=refund8 and undone_at is null;
  begin
    perform public.undo_transaction_link(link8,jsonb_build_array(jsonb_build_object('id',refund8,'version',1)));
    raise exception 'Refund unlink with dependent return accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  perform public.undo_shared_payback(alloc_return8,1,gen_random_uuid());
  perform public.undo_transaction_link(link8,jsonb_build_array(jsonb_build_object('id',refund8,'version',1)));
  if public.shared_share_open_minor(ali_p8) <> 0 or public.shared_share_open_minor(sara_p8) <> 3000
    then raise exception 'Refund undo did not restore opens'; end if;

  result := public.create_manual_transaction(account,'2026-10-15','Small refund','10','posted',null,'',gen_random_uuid());
  rr := (result->>'id')::uuid;
  perform public.link_transactions('refund',rr,0,r1,1,null,'[]',gen_random_uuid());
  if (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=rr and person_id is null) <> 4
    or (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=rr and person_id=ali) <> 3
    or (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=rr and person_id=sara) <> 3
    then raise exception 'Small refund rounding wrong'; end if;
  result := public.create_manual_transaction(account,'2026-10-16','Second small refund','10','posted',null,'',gen_random_uuid());
  rr := (result->>'id')::uuid;
  perform public.link_transactions('refund',rr,0,r1,1,null,'[]',gen_random_uuid());
  result := public.create_manual_transaction(account,'2026-10-17','Final refund','80','posted',null,'',gen_random_uuid());
  rr := (result->>'id')::uuid;
  perform public.link_transactions('refund',rr,0,r1,1,null,'[]',gen_random_uuid());
  if public.shared_share_open_minor(ali_r1) <> 0 or public.shared_share_open_minor(sara_r1) <> 0
    then raise exception 'Cumulative refund caps wrong'; end if;
  result := public.create_manual_transaction(account,'2026-10-18','Extra cent refund','1','posted',null,'',gen_random_uuid());
  rr := (result->>'id')::uuid;
  begin
    perform public.link_transactions('refund',rr,0,r1,1,null,'[]',gen_random_uuid());
    raise exception 'Refund over the original accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(usd_account,'2026-10-05','Dollar outing','-3000','posted',null,'',gen_random_uuid());
  perform public.split_transaction((result->>'id')::uuid,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-1000','category_id',null,'note','Me'),
    jsonb_build_object('amount_minor','-1000','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-1000','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  select id into rr from public.transaction_splits where person_id=ali and parent_transaction_id in (select id from public.transactions where account_id=usd_account);
  result := public.create_manual_transaction(account,'2026-10-19','Euro for dollars','1000','posted',null,'',gen_random_uuid());
  fx_pay := (result->>'id')::uuid;
  begin
    perform public.decide_shared_payback(fx_pay,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',rr,'transactionVersion',1,'amountMinor','1000'))));
    raise exception 'Cross currency payback accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-19','Wrong way','-500','posted',null,'',gen_random_uuid());
  sign_pay := (result->>'id')::uuid;
  begin
    perform public.decide_shared_payback(sign_pay,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p7,'transactionVersion',1,'amountMinor','500'))));
    raise exception 'Return payment against an open share accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-19','Pending pay','100','pending',null,'',gen_random_uuid());
  pending_pay := (result->>'id')::uuid;
  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pending_pay,'paymentVersion',0,'personId',ali,'candidatePersonIds',jsonb_build_array(ali),'suggestedShareIds',jsonb_build_array(ali_p7))));
  perform set_config('request.jwt.claim.role','authenticated',true);
  if not exists(select 1 from public.shared_payback_reviews where payment_id=pending_pay and status='needs_fix')
    then raise exception 'Pending payment review must need a fix'; end if;
  begin
    perform public.decide_shared_payback(pending_pay,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p7,'transactionVersion',1,'amountMinor','100'))));
    raise exception 'Pending payment payback accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  result := public.create_manual_transaction(account,'2026-10-19','Transfer pay','100','posted',null,'',gen_random_uuid());
  transfer_pay := (result->>'id')::uuid;
  update public.transactions set kind='transfer' where id=transfer_pay;
  begin
    perform public.decide_shared_payback(transfer_pay,0,gen_random_uuid(),jsonb_build_object('kind','unrelated'));
    raise exception 'Transfer payment payback accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;

  insert into public.organize_identities(id,workspace_id,kind,display_name,created_by) values(md5('shared-sara-identity'||workspace)::uuid,workspace,'person','Sara S','owner');
  ident_sara := md5('shared-sara-identity'||workspace)::uuid;
  result := public.create_manual_transaction(account,'2026-10-20','Sara remembered','1500','posted',null,'',gen_random_uuid());
  pay_m2 := (result->>'id')::uuid;
  update public.transactions set identity_id=ident_sara where id=pay_m2;
  perform public.decide_shared_payback(pay_m2,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',sara_p7,'transactionVersion',1,'amountMinor','1500')),'rememberSenderAs',sara));
  if exists(select 1 from public.organize_identities where id=ident_sara and person_id is not null)
    or not exists(select 1 from public.shared_payback_allocations where payment_id=pay_m2 and payer_person_id=sara)
    then raise exception 'A name-only identity was remembered or payer attribution was lost'; end if;

  result := public.create_manual_transaction(account,'2026-10-05','Bank outing','-3000','posted',dining,'',gen_random_uuid());
  p9 := (result->>'id')::uuid;
  result := public.split_transaction(p9,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-1000','category_id',dining,'note','Me'),
    jsonb_build_object('amount_minor','-1000','category_id',null,'note','','person_id',ali),
    jsonb_build_object('amount_minor','-1000','category_id',null,'note','','person_id',sara)),gen_random_uuid());
  p9_set := (result->>'setId')::uuid;
  select id into ali_p9 from public.transaction_splits where person_id=ali and parent_transaction_id=p9;
  select id into sara_p9 from public.transaction_splits where person_id=sara and parent_transaction_id=p9;
  result := public.create_manual_transaction(account,'2026-10-21','Ali bank pay','1000','posted',null,'',gen_random_uuid());
  pay_b := (result->>'id')::uuid;
  insert into public.imports(id,workspace_id,filename,storage_path,file_hash,status) values(md5('shared-import'||workspace)::uuid,workspace,'synthetic.csv','synthetic',gen_random_uuid()::text,'completed');
  imp := md5('shared-import'||workspace)::uuid;
  insert into public.source_transactions(id,workspace_id,import_id,row_number,original_row) values(md5('shared-source'||workspace)::uuid,workspace,imp,2,'{}');
  src := md5('shared-source'||workspace)::uuid;
  insert into public.transaction_sources(transaction_id,source_transaction_id) values(pay_b,src);
  insert into public.bank_transaction_raw(import_id,row_number,workspace_id,counterparty_iban,counterparty_name) values(imp,2,workspace,'DE89370400440532013000','Ali Account');
  update public.source_transactions set review_reasons=array['source_transfer'] where id=src;
  update public.transactions set review_reasons=array['source_transfer'] where id=pay_b;
  perform public.recount_import_progress(imp);
  if (select classification_review_rows from public.imports where id=imp) <> 1 then raise exception 'Expected one source transfer decision'; end if;
  perform set_config('request.jwt.claim.role','service_role',true);
  perform public.queue_shared_payback_reviews(workspace,jsonb_build_array(jsonb_build_object('paymentId',pay_b,'paymentVersion',0,'personId',ali,'candidatePersonIds',jsonb_build_array(ali),'suggestedShareIds',jsonb_build_array(ali_p9))));
  perform set_config('request.jwt.claim.role','authenticated',true);
  if (select classification_review_rows from public.imports where id=imp) <> 0
    or not exists(select 1 from public.source_transactions where id=src and 'source_transfer'=any(review_reasons))
    or not exists(select 1 from public.effective_transactions where parent_transaction_id=pay_b and review_reasons=array['shared_payback'])
    or exists(select 1 from public.shared_payback_allocations where payment_id=pay_b)
    then raise exception 'Pending payback must own the source transfer review and retain imported evidence'; end if;
  req := gen_random_uuid();
  dummy := jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',sara_p9,'transactionVersion',1,'amountMinor','600')),'payerPersonId',ali,'rememberSenderAs',ali);
  perform public.decide_shared_payback(pay_b,0,req,dummy);
  if public.shared_share_open_minor(sara_p9) <> 400 or public.shared_share_open_minor(ali_p9) <> 1000
    or not exists(select 1 from public.shared_payback_allocations where payment_id=pay_b and person_id=sara and payer_person_id=ali and amount_minor=600)
    then raise exception 'Third-party payment was applied to the payer instead of the selected person'; end if;
  perform public.decide_shared_payback(pay_b,1,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_p9,'transactionVersion',1,'amountMinor','400'))));
  perform public.decide_shared_payback(pay_b,0,req,dummy);
  if (select count(*) from public.shared_payback_allocations where payment_id=pay_b) <> 2
    or not exists(select 1 from public.shared_payback_allocations where payment_id=pay_b and person_id=ali and payer_person_id=ali and amount_minor=400)
    then raise exception 'Remainder link or first decision replay was incorrect'; end if;
  select identity_id into ident_ali from public.organize_identity_aliases where workspace_id=workspace and alias_type='iban' and value='DE89370400440532013000';
  if ident_ali is null
    or not exists(select 1 from public.organize_identities where id=ident_ali and person_id=ali)
    or (select identity_id from public.transactions where id=pay_b) <> ident_ali
    then raise exception 'Bank sender IBAN not remembered'; end if;

  perform set_config('request.jwt.claim.sub',stranger::text,true);
  begin
    perform public.decide_shared_payback(pay_a,1,gen_random_uuid(),jsonb_build_object('kind','unrelated'));
    raise exception 'Foreign payback decision accepted' using errcode='ZX001';
  exception when sqlstate 'P0002' then null; end;
  execute 'set local role authenticated';
  if exists(select 1 from public.expense_people where workspace_id=workspace)
    or exists(select 1 from public.shared_expense_shares where workspace_id=workspace)
    or exists(select 1 from public.shared_payback_review_rows where workspace_id=workspace)
    or exists(select 1 from public.shared_payback_allocation_rows where workspace_id=workspace)
    then raise exception 'Foreign shared expense evidence visible'; end if;
  execute 'reset role';
  perform set_config('request.jwt.claim.sub',actor::text,true);

  select id into rr from public.shared_payback_allocations where payment_id=pay_b and share_id=sara_p9 and undone_at is null;
  perform public.undo_shared_payback(rr,2,gen_random_uuid());
  if public.shared_share_open_minor(sara_p9) <> 1000 or public.shared_share_open_minor(ali_p9) <> 600
    then raise exception 'Undo disturbed a different allocation from the same payment'; end if;
  select id into rr from public.shared_payback_allocations where payment_id=pay_b and share_id=ali_p9 and undone_at is null;
  perform public.undo_shared_payback(rr,3,gen_random_uuid());
  perform public.undo_transaction_splits(p9_set,1);
  if not exists(select 1 from public.effective_transactions where id=p9 and amount_minor=-3000)
    or exists(select 1 from public.shared_expense_shares where transaction_id=p9)
    then raise exception 'Split undo after payback undo wrong'; end if;
  if (select coalesce(sum(applied_minor),0) from public.iou_repayments where workspace_id=workspace and undone_at is null) <> 1500
    then raise exception 'Legacy IOU repayment changed'; end if;

  perform public.set_expense_person_account(ali,'BE68539007547034');
  perform public.set_expense_person_account(ali,'BE68539007547034');
  if (select i.person_id from public.organize_identity_aliases a join public.organize_identities i on i.id=a.identity_id where a.workspace_id=workspace and a.alias_type='iban' and a.value='BE68539007547034') is distinct from ali
    then raise exception 'Typed IBAN not attached to the person'; end if;
  begin
    perform public.set_expense_person_account(sara,'BE68539007547034');
    raise exception 'One IBAN attached to two people' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  insert into public.own_account_identifiers(workspace_id,iban,label) values(workspace,'GB82WEST12345698765432','Mine');
  begin
    perform public.set_expense_person_account(ali,'GB82WEST12345698765432');
    raise exception 'Own account attached to a person' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  perform set_config('request.jwt.claim.sub',stranger::text,true);
  begin
    perform public.set_expense_person_account(ali,null);
    raise exception 'Foreign account change accepted' using errcode='ZX001';
  exception when sqlstate 'P0002' then null; end;
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform public.set_expense_person_account(ali,null);
  perform public.set_expense_person_account(sara,'BE68539007547034');

  hotel := (public.create_manual_transaction(usd_account,'2026-10-20','Hotel','-22000','posted',null,'',gen_random_uuid())->>'id')::uuid;
  perform public.split_transaction(hotel,0,jsonb_build_array(
    jsonb_build_object('amount_minor','-11000','category_id',null,'note',''),
    jsonb_build_object('amount_minor','-11000','category_id',null,'note','','person_id',ali)),gen_random_uuid());
  select id into strict ali_hotel from public.transaction_splits where parent_transaction_id=hotel and person_id=ali;
  hotel_pay := (public.create_manual_transaction(account,'2026-10-21','Ali hotel','9800','posted',null,'',gen_random_uuid())->>'id')::uuid;
  begin
    perform public.decide_shared_payback(hotel_pay,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_hotel,'transactionVersion',1,'amountMinor','9800'))));
    raise exception 'Another currency accepted without saying what it settles' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.decide_shared_payback(hotel_pay,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_hotel,'transactionVersion',1,'amountMinor','9800','shareMinor','11001'))));
    raise exception 'More settled than was open' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  perform public.decide_shared_payback(hotel_pay,0,gen_random_uuid(),jsonb_build_object('kind','confirm','shares',jsonb_build_array(jsonb_build_object('shareId',ali_hotel,'transactionVersion',1,'amountMinor','9800','shareMinor','11000'))));
  if public.shared_share_open_minor(ali_hotel) <> 0 or (select remaining_minor from public.shared_payback_review_rows where payment_id=hotel_pay) <> 0
    or not exists(select 1 from public.shared_payback_allocation_rows where payment_id=hotel_pay and amount_minor=9800 and currency_code='EUR' and share_minor=11000 and share_currency='USD')
    then raise exception 'Payback in another currency did not settle the share'; end if;
  if (select sum(amount_minor) from public.effective_transactions where parent_transaction_id=hotel_pay) <> 9800 then raise exception 'Payback in another currency changed the payment'; end if;
  select id into strict hotel_alloc from public.shared_payback_allocations where payment_id=hotel_pay and undone_at is null;
  perform public.undo_shared_payback(hotel_alloc,1,gen_random_uuid());
  if public.shared_share_open_minor(ali_hotel) <> 11000 then raise exception 'Undo did not reopen the share in its own currency'; end if;

  treat := (public.create_manual_transaction(account,'2026-10-22','Paid for Ali','-1500','posted',dining,'',gen_random_uuid())->>'id')::uuid;
  begin
    perform public.split_transaction(treat,0,jsonb_build_array(jsonb_build_object('amount_minor','-1500','category_id',dining,'note','')),gen_random_uuid());
    raise exception 'One-part category split accepted' using errcode='ZX001';
  exception when sqlstate '22023' then null; end;
  perform public.split_transaction(treat,0,jsonb_build_array(jsonb_build_object('amount_minor','-1500','category_id',null,'note','','person_id',ali)),gen_random_uuid());
  if (select open_minor from public.shared_expense_shares where transaction_id=treat) <> 1500
    or exists(select 1 from public.effective_transactions where parent_transaction_id=treat and person_id is null)
    then raise exception 'Payment made entirely for someone wrong'; end if;
end;
$$;
