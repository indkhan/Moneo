create function public.recount_shared_payback_imports(p_payment_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare
  v_import uuid;
begin
  for v_import in select i.id from public.imports i where i.id in (
      select s.import_id from public.transaction_sources ts join public.source_transactions s on s.id=ts.source_transaction_id
      where ts.transaction_id=p_payment_id) order by i.id for update of i skip locked
  loop
    perform public.recount_import_progress(v_import);
  end loop;
end;
$$;
revoke all on function public.recount_shared_payback_imports(uuid) from public, anon, authenticated;

create or replace function public.queue_shared_payback_reviews(p_workspace uuid,p_suggestions jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_item jsonb;
  v_payment public.transactions%rowtype;
  v_review public.shared_payback_reviews%rowtype;
  v_payment_id uuid;
  v_payment_version integer;
  v_person uuid;
  v_candidates uuid[];
  v_suggested uuid[];
  v_seen_payments uuid[] := '{}';
  v_queued integer := 0;
  v_preserved integer := 0;
  v_has_allocations boolean;
  v_new_status text;
begin
  if coalesce((select auth.jwt()->>'role'), current_setting('request.jwt.claim.role',true)) is distinct from 'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  if p_workspace is null or not exists(select 1 from public.workspaces where id = p_workspace) then raise exception 'Workspace not found' using errcode='P0002'; end if;
  if p_suggestions is null or jsonb_typeof(p_suggestions) <> 'array' or jsonb_array_length(p_suggestions) > 500
    then raise exception 'Invalid payback suggestions' using errcode='22023'; end if;
  for v_item in select value from jsonb_array_elements(p_suggestions) order by value->>'paymentId' loop
    if jsonb_typeof(v_item) <> 'object' or v_item - array['paymentId','paymentVersion','personId','candidatePersonIds','suggestedShareIds'] <> '{}'::jsonb
      or not (v_item ? 'paymentId' and v_item ? 'paymentVersion' and v_item ? 'personId' and v_item ? 'candidatePersonIds' and v_item ? 'suggestedShareIds')
      or jsonb_typeof(v_item->'paymentId') is distinct from 'string' or (v_item->>'paymentId') !~ '^[0-9a-fA-F-]{36}$'
      or jsonb_typeof(v_item->'paymentVersion') is distinct from 'number' or v_item->>'paymentVersion' !~ '^[0-9]{1,10}$'
      or jsonb_typeof(v_item->'personId') not in ('string','null')
      or jsonb_typeof(v_item->'candidatePersonIds') is distinct from 'array' or jsonb_array_length(v_item->'candidatePersonIds') > 50
      or jsonb_typeof(v_item->'suggestedShareIds') is distinct from 'array' or jsonb_array_length(v_item->'suggestedShareIds') > 50
      then raise exception 'Invalid payback suggestion' using errcode='22023'; end if;
    begin
      v_payment_id := (v_item->>'paymentId')::uuid;
      v_payment_version := (v_item->>'paymentVersion')::integer;
      v_person := (v_item->>'personId')::uuid;
      select coalesce(array_agg((value)::uuid),'{}') into v_candidates from jsonb_array_elements_text(v_item->'candidatePersonIds') value;
      select coalesce(array_agg((value)::uuid),'{}') into v_suggested from jsonb_array_elements_text(v_item->'suggestedShareIds') value;
    exception when numeric_value_out_of_range or invalid_text_representation then raise exception 'Invalid payback suggestion' using errcode='22023'; end;
    if v_payment_id = any(v_seen_payments) then raise exception 'Add each payment once' using errcode='22023'; end if;
    v_seen_payments := array_append(v_seen_payments, v_payment_id);
    if v_candidates is not null and (select count(distinct c) from unnest(v_candidates) c) <> coalesce(cardinality(v_candidates),0)
      then raise exception 'Add each candidate once' using errcode='22023'; end if;
    if v_suggested is not null and (select count(distinct s) from unnest(v_suggested) s) <> coalesce(cardinality(v_suggested),0)
      then raise exception 'Add each suggested share once' using errcode='22023'; end if;
    select * into v_payment from public.transactions where id = v_payment_id and workspace_id = p_workspace for update;
    if not found then raise exception 'Payment not found' using errcode='P0002'; end if;
    if v_person is not null and not exists(select 1 from public.expense_people where id = v_person and workspace_id = p_workspace)
      then raise exception 'Person not found' using errcode='P0002'; end if;
    if coalesce(cardinality(v_candidates),0) > 0 and (select count(*) from public.expense_people where workspace_id = p_workspace and id = any(v_candidates)) <> cardinality(v_candidates)
      then raise exception 'Candidate person not found' using errcode='P0002'; end if;
    if coalesce(cardinality(v_suggested),0) > 0 and (select count(*) from public.transaction_splits s join public.transaction_split_sets sets on sets.id = s.split_set_id and sets.transaction_id = s.parent_transaction_id and sets.workspace_id = s.workspace_id and sets.undone_at is null where s.id = any(v_suggested) and s.workspace_id = p_workspace and s.person_id is not null) <> cardinality(v_suggested)
      then raise exception 'Suggested share not found' using errcode='P0002'; end if;
    select * into v_review from public.shared_payback_reviews where payment_id = v_payment.id for update;
    v_has_allocations := exists(select 1 from public.shared_payback_allocations a where a.payment_id = v_payment.id and a.undone_at is null);
    if found and v_review.status in ('confirmed','unrelated') then
      if v_payment.version is distinct from v_review.payment_version then
        update public.shared_payback_reviews set status='needs_fix',updated_at=now() where id = v_review.id;
        v_queued := v_queued + 1;
      else
        v_preserved := v_preserved + 1;
      end if;
      continue;
    end if;
    v_new_status := case
      when v_has_allocations then 'needs_fix'
      when v_payment.status <> 'posted' or v_payment.amount_minor = 0 or v_payment.kind <> 'ordinary' or v_payment.transfer_id is not null or v_payment.refund_of_id is not null
        or v_payment.version is distinct from v_payment_version then 'needs_fix'
      else 'pending' end;
    if found then
      update public.shared_payback_reviews set payment_version=v_payment_version,person_id=v_person,candidate_person_ids=v_candidates,suggested_share_ids=v_suggested,status=v_new_status,updated_at=now() where id = v_review.id;
    else
      insert into public.shared_payback_reviews(workspace_id,payment_id,payment_version,person_id,candidate_person_ids,suggested_share_ids,status)
        values(p_workspace,v_payment.id,v_payment_version,v_person,v_candidates,v_suggested,v_new_status);
    end if;
    if v_new_status='pending' and 'source_transfer'=any(v_payment.review_reasons) then
      update public.transactions set review_reasons=array_remove(review_reasons,'source_transfer') where id=v_payment.id;
      perform public.recount_shared_payback_imports(v_payment.id);
    end if;
    v_queued := v_queued + 1;
  end loop;
  return jsonb_build_object('queued',v_queued,'preserved',v_preserved);
end;
$$;

create or replace function public.decide_shared_payback(p_payment_id uuid,p_expected_version integer,p_request_id uuid,p_decision jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_payment public.transactions%rowtype;
  v_review public.shared_payback_reviews%rowtype;
  v_kind text;
  v_remember uuid;
  v_payer uuid;
  v_existing_decision jsonb;
  v_normalized jsonb;
  v_shares jsonb := '[]';
  v_item jsonb;
  v_share_id uuid;
  v_share_version integer;
  v_amount bigint;
  v_seen uuid[] := '{}';
  v_share_ids uuid[] := '{}';
  v_stored_amounts bigint[] := '{}';
  v_total numeric := 0;
  v_used_alloc numeric := 0;
  v_used_iou numeric := 0;
  v_new_version integer;
  v_correction_id uuid := gen_random_uuid();
  v_alloc_ids uuid[] := '{}';
  v_alloc_id uuid;
  v_i integer;
  v_share public.transaction_splits%rowtype;
  v_parent public.transactions%rowtype;
  v_open bigint;
  v_stored bigint;
  v_remember_name text;
  v_sender_iban text;
  v_identity_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_payment_id is null or p_request_id is null or p_expected_version is null or p_expected_version < 0 or p_decision is null or jsonb_typeof(p_decision) <> 'object' then
    raise exception 'Invalid payback decision' using errcode='22023'; end if;
  v_kind := p_decision->>'kind';
  if v_kind not in ('confirm','unrelated') then raise exception 'Invalid payback decision' using errcode='22023'; end if;
  if v_kind = 'unrelated' then
    if p_decision - array['kind'] <> '{}'::jsonb then raise exception 'Invalid payback decision' using errcode='22023'; end if;
    v_normalized := jsonb_build_object('kind','unrelated');
  else
    if p_decision - array['kind','shares','payerPersonId','rememberSenderAs'] <> '{}'::jsonb or not (p_decision ? 'shares') or jsonb_typeof(p_decision->'shares') is distinct from 'array'
      or jsonb_array_length(p_decision->'shares') not between 1 and 50 then raise exception 'Invalid payback shares' using errcode='22023'; end if;
    if p_decision ? 'rememberSenderAs' and p_decision->'rememberSenderAs' is not null then
      if jsonb_typeof(p_decision->'rememberSenderAs') is distinct from 'string' then raise exception 'Invalid remembered sender' using errcode='22023'; end if;
      begin v_remember := (p_decision->>'rememberSenderAs')::uuid;
      exception when invalid_text_representation then raise exception 'Invalid remembered sender' using errcode='22023'; end;
    end if;
    if p_decision ? 'payerPersonId' then
      if jsonb_typeof(p_decision->'payerPersonId') is distinct from 'string' then raise exception 'Invalid payer' using errcode='22023'; end if;
      begin v_payer := (p_decision->>'payerPersonId')::uuid;
      exception when invalid_text_representation then raise exception 'Invalid payer' using errcode='22023'; end;
    end if;
    if v_payer is not null and v_remember is not null and v_payer <> v_remember then
      raise exception 'The remembered account must belong to the payer' using errcode='22023'; end if;
    for v_item in select value from jsonb_array_elements(p_decision->'shares') loop
      if jsonb_typeof(v_item) <> 'object' or v_item - array['shareId','transactionVersion','amountMinor'] <> '{}'::jsonb
        or not (v_item ? 'shareId' and v_item ? 'transactionVersion' and v_item ? 'amountMinor')
        or jsonb_typeof(v_item->'shareId') is distinct from 'string'
        or jsonb_typeof(v_item->'transactionVersion') is distinct from 'number' or v_item->>'transactionVersion' !~ '^[0-9]{1,10}$'
        or jsonb_typeof(v_item->'amountMinor') is distinct from 'string' or v_item->>'amountMinor' !~ '^[0-9]{1,19}$'
        then raise exception 'Invalid payback share' using errcode='22023'; end if;
      begin
        v_share_id := (v_item->>'shareId')::uuid;
        v_share_version := (v_item->>'transactionVersion')::integer;
        v_amount := (v_item->>'amountMinor')::bigint;
      exception when numeric_value_out_of_range or invalid_text_representation then raise exception 'Invalid payback share' using errcode='22023'; end;
      if v_amount <= 0 then raise exception 'A payback share amount must be positive' using errcode='22023'; end if;
      if v_share_id = any(v_seen) then raise exception 'Add each share once' using errcode='22023'; end if;
      v_seen := array_append(v_seen, v_share_id);
      v_shares := v_shares || jsonb_build_array(jsonb_build_object('shareId',v_share_id,'transactionVersion',v_share_version,'amountMinor',v_amount::text));
      v_total := v_total + v_amount::numeric;
    end loop;
    select coalesce(jsonb_agg(value order by value->>'shareId'),'[]') into v_shares from jsonb_array_elements(v_shares) value;
    v_normalized := jsonb_build_object('kind','confirm','shares',v_shares);
    if v_payer is not null then v_normalized := v_normalized || jsonb_build_object('payerPersonId',v_payer); end if;
    if v_remember is not null then v_normalized := v_normalized || jsonb_build_object('rememberSenderAs',v_remember); end if;
  end if;
  select * into v_payment from public.transactions where id = p_payment_id and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Payment not found' using errcode='P0002'; end if;
  select * into v_review from public.shared_payback_reviews where payment_id = v_payment.id for update;
  if not found then
    insert into public.shared_payback_reviews(workspace_id,payment_id,payment_version,status)
      values(v_payment.workspace_id,v_payment.id,v_payment.version,'pending') returning * into v_review;
  end if;
  if v_review.decided_request_id = p_request_id then
    if v_review.decision is distinct from v_normalized then raise exception 'Request ID reused for another payback decision' using errcode='22023'; end if;
    return jsonb_build_object('paymentId',v_payment.id,'status',v_review.status,'replayed',true);
  end if;
  select e.after->'payback_input' into v_existing_decision from public.correction_events e
    where e.workspace_id=v_payment.workspace_id and e.transaction_id=v_payment.id and e.after->>'operation'='shared_payback'
      and e.after->>'request_id'=p_request_id::text and e.after ? 'payback_input' limit 1;
  if found then
    if v_existing_decision is distinct from v_normalized then raise exception 'Request ID reused for another payback decision' using errcode='22023'; end if;
    return jsonb_build_object('paymentId',v_payment.id,'status',v_review.status,'replayed',true);
  end if;
  if v_payment.version is distinct from p_expected_version then raise exception 'Payment changed; refresh before deciding' using errcode='PT409'; end if;
  if v_payment.status <> 'posted' or v_payment.amount_minor = 0 or v_payment.kind <> 'ordinary' or v_payment.transfer_id is not null or v_payment.refund_of_id is not null
    or exists(select 1 from public.transaction_split_sets where transaction_id = v_payment.id and undone_at is null)
    or exists(select 1 from public.transactions where refund_of_id = v_payment.id or transfer_id = v_payment.id)
    then raise exception 'Only a booked, unlinked payment can be decided as a payback' using errcode='22023'; end if;
  if v_kind = 'unrelated' then
    if exists(select 1 from public.shared_payback_allocations where payment_id = v_payment.id and undone_at is null)
      then raise exception 'Undo linked paybacks before marking this payment unrelated' using errcode='22023'; end if;
    if v_review.status = 'unrelated' then return jsonb_build_object('paymentId',v_payment.id,'status','unrelated','replayed',true); end if;
    update public.transactions set version = version + 1 where id = v_payment.id returning version into v_new_version;
    insert into public.correction_events(id,workspace_id,transaction_id,actor_id,before,after)
      values(v_correction_id,v_payment.workspace_id,v_payment.id,auth.uid(),
        jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'version',v_payment.version,'review_status',v_review.status),
        jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'operation','shared_payback','decision','unrelated','request_id',p_request_id,'version',v_new_version));
    update public.shared_payback_reviews set status='unrelated',decided_request_id=p_request_id,decision=v_normalized,decided_at=now(),actor_id=auth.uid(),payment_version=v_new_version,updated_at=now() where id = v_review.id;
    return jsonb_build_object('paymentId',v_payment.id,'status','unrelated','allocationIds',to_jsonb(v_alloc_ids));
  end if;
  if v_review.status = 'needs_fix' and exists(select 1 from public.shared_payback_allocations where payment_id=v_payment.id and undone_at is null)
    then raise exception 'Undo the affected payback links before applying a new one' using errcode='22023'; end if;
  v_payer := coalesce(v_payer,v_remember,v_review.person_id);
  if v_payer is not null and not exists(select 1 from public.expense_people where id = v_payer and workspace_id = v_payment.workspace_id)
    then raise exception 'Person not found' using errcode='P0002'; end if;
  select coalesce(sum(abs(a.amount_minor))::numeric,0) into v_used_alloc from public.shared_payback_allocations a where a.payment_id = v_payment.id and a.undone_at is null;
  select coalesce(sum(i.applied_minor)::numeric,0) into v_used_iou from public.iou_repayments i where i.transaction_id = v_payment.id and i.undone_at is null;
  if v_total + v_used_alloc + v_used_iou > abs(v_payment.amount_minor)::numeric
    then raise exception 'This payment does not cover the selected payback shares' using errcode='22023'; end if;
  for v_item in select value from jsonb_array_elements(v_shares) loop
    v_share_ids := array_append(v_share_ids, (v_item->>'shareId')::uuid);
  end loop;
  perform 1 from public.transactions t where t.id in (select s.parent_transaction_id from public.transaction_splits s where s.id = any(v_share_ids)) order by t.id for update;
  perform 1 from public.transaction_splits s where s.id = any(v_share_ids) order by s.id for update;
  for v_i in 1..cardinality(v_share_ids) loop
    select value into v_item from jsonb_array_elements(v_shares) value where (value->>'shareId')::uuid = v_share_ids[v_i];
    v_amount := (v_item->>'amountMinor')::bigint;
    select s.* into v_share from public.transaction_splits s
      join public.transaction_split_sets sets on sets.id = s.split_set_id and sets.transaction_id = s.parent_transaction_id and sets.workspace_id = s.workspace_id and sets.undone_at is null
      where s.id = v_share_ids[v_i] and s.workspace_id = v_payment.workspace_id and s.person_id is not null;
    if not found then raise exception 'Share not found' using errcode='P0002'; end if;
    select * into v_parent from public.transactions where id = v_share.parent_transaction_id and workspace_id = v_payment.workspace_id;
    if not found then raise exception 'Share not found' using errcode='P0002'; end if;
    if v_parent.version is distinct from (v_item->>'transactionVersion')::integer
      then raise exception 'Purchase changed; refresh before confirming' using errcode='PT409'; end if;
    if v_parent.status <> 'posted' or v_parent.kind <> 'ordinary' or v_parent.currency_code is distinct from v_payment.currency_code
      then raise exception 'Payback share currency or purchase state does not match this payment' using errcode='22023'; end if;
    v_open := public.shared_share_open_minor(v_share.id);
    v_stored := case when v_payment.amount_minor > 0 then v_amount else -v_amount end;
    if v_payment.amount_minor > 0 and (v_open <= 0 or v_amount::numeric > v_open::numeric)
      then raise exception 'This share is already settled for more than this payment covers' using errcode='22023'; end if;
    if v_payment.amount_minor < 0 and (v_open >= 0 or v_amount::numeric > -v_open::numeric)
      then raise exception 'This share has no credit for this return payment' using errcode='22023'; end if;
    v_stored_amounts := array_append(v_stored_amounts, v_stored);
    v_alloc_ids := array_append(v_alloc_ids, gen_random_uuid());
  end loop;
  update public.transactions set version = version + 1, review_reasons = array_remove(review_reasons,'source_transfer')
    where id = v_payment.id returning version into v_new_version;
  if 'source_transfer' = any(v_payment.review_reasons) then perform public.recount_shared_payback_imports(v_payment.id); end if;
  insert into public.correction_events(id,workspace_id,transaction_id,actor_id,before,after)
    values(v_correction_id,v_payment.workspace_id,v_payment.id,auth.uid(),
      jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'version',v_payment.version,'review_status',v_review.status),
      jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'operation','shared_payback','decision','confirm','request_id',p_request_id,'allocation_ids',to_jsonb(v_alloc_ids),'payer_person_id',v_payer,'payback_input',v_normalized,'version',v_new_version));
  for v_i in 1..cardinality(v_share_ids) loop
    select s.person_id into v_share_id from public.transaction_splits s where s.id = v_share_ids[v_i];
    insert into public.shared_payback_allocations(id,workspace_id,payment_id,share_id,person_id,payer_person_id,amount_minor,currency_code,request_id,actor_id,correction_event_id)
      values(v_alloc_ids[v_i],v_payment.workspace_id,v_payment.id,v_share_ids[v_i],v_share_id,v_payer,v_stored_amounts[v_i],v_payment.currency_code,p_request_id,auth.uid(),v_correction_id);
  end loop;
  if v_remember is not null and v_payment.amount_minor > 0 then
    select case when count(distinct br.counterparty_iban)=1 then min(br.counterparty_iban) end into v_sender_iban
      from public.transaction_sources ts
      join public.source_transactions st on st.id=ts.source_transaction_id and st.workspace_id=v_payment.workspace_id
      join public.bank_transaction_raw br on br.import_id=st.import_id and br.row_number=st.row_number and br.workspace_id=st.workspace_id
      where ts.transaction_id=v_payment.id and br.counterparty_iban is not null and br.own_account is not true;
    if v_sender_iban is not null then
      select a.identity_id into v_identity_id from public.organize_identity_aliases a join public.organize_identities i on i.id=a.identity_id
        where a.workspace_id=v_payment.workspace_id and a.alias_type='iban' and a.value=v_sender_iban and i.kind='person';
      if v_identity_id is null and not exists(select 1 from public.organize_identity_aliases where workspace_id=v_payment.workspace_id and alias_type='iban' and value=v_sender_iban) then
        select name into v_remember_name from public.expense_people where id=v_remember and workspace_id=v_payment.workspace_id;
        insert into public.organize_identities(workspace_id,kind,display_name,person_id,created_by)
          values(v_payment.workspace_id,'person',v_remember_name,v_remember,'owner') returning id into v_identity_id;
        insert into public.organize_identity_aliases(workspace_id,identity_id,alias_type,value)
          values(v_payment.workspace_id,v_identity_id,'iban',v_sender_iban) on conflict do nothing;
        if not found then
          delete from public.organize_identities where id=v_identity_id;
          v_identity_id := null;
        end if;
      end if;
      if v_identity_id is not null then
        update public.organize_identities set person_id=v_remember,updated_at=now()
          where id=v_identity_id and (person_id is null or person_id=v_remember);
        if found then update public.transactions set identity_id=v_identity_id where id=v_payment.id; end if;
      end if;
    end if;
  end if;
  update public.shared_payback_reviews set status='confirmed',
    person_id = v_payer,
    decided_request_id=p_request_id,decision=v_normalized,decided_at=now(),actor_id=auth.uid(),payment_version=v_new_version,updated_at=now()
    where id = v_review.id;
  return jsonb_build_object('paymentId',v_payment.id,'status','confirmed','allocationIds',to_jsonb(v_alloc_ids));
end;
$$;

