alter table public.shared_payback_allocations add column share_minor bigint, add column share_currency text,
  add constraint shared_payback_allocations_share_currency_check check ((share_minor is null and share_currency is null)
    or (share_minor is not null and share_minor <> 0 and sign(share_minor) = sign(amount_minor) and share_currency is not null and share_currency <> currency_code));

CREATE OR REPLACE FUNCTION public.shared_share_open_minor(p_share_id uuid, p_exclude_refund_id uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_parent_id uuid;
  v_amount bigint;
  v_line_ids uuid[];
  v_magnitudes bigint[];
  v_cumulative bigint[];
  v_position integer;
  v_allocated bigint;
begin
  select s.parent_transaction_id, s.amount_minor into v_parent_id, v_amount
    from public.transaction_splits s where s.id = p_share_id;
  if not found then return 0; end if;
  select array_agg(s.id order by s.ordinal), array_agg(abs(s.amount_minor) order by s.ordinal)
    into v_line_ids, v_magnitudes
    from public.transaction_splits s
    join public.transaction_split_sets sets on sets.id = s.split_set_id and sets.transaction_id = s.parent_transaction_id
      and sets.workspace_id = s.workspace_id and sets.undone_at is null
    where s.parent_transaction_id = v_parent_id;
  select coalesce(sum(coalesce(a.share_minor,a.amount_minor)),0) into v_allocated
    from public.shared_payback_allocations a where a.share_id = p_share_id and a.undone_at is null;
  if v_line_ids is null then return abs(v_amount) - v_allocated; end if;
  v_position := array_position(v_line_ids, p_share_id);
  v_cumulative := public.shared_refund_cumulative(v_parent_id, null, true, v_magnitudes, p_exclude_refund_id);
  return abs(v_amount) - v_cumulative[v_position] - v_allocated;
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_shared_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_share record;
  v_open_after bigint;
  v_positive bigint;
  v_return_abs bigint;
  v_prealloc bigint;
begin
  if (new.kind,new.transfer_id,new.refund_of_id) is distinct from (old.kind,old.transfer_id,old.refund_of_id)
    and exists(select 1 from public.shared_payback_allocations a where a.payment_id = old.id and a.undone_at is null)
    then raise exception 'Undo linked paybacks before changing this payment classification' using errcode='22023'; end if;
  if (new.kind,new.transfer_id,new.refund_of_id) is distinct from (old.kind,old.transfer_id,old.refund_of_id)
    and exists(select 1 from public.shared_payback_reviews r where r.payment_id = old.id and r.status in ('pending','needs_fix'))
    then raise exception 'Decide the payback question before reclassifying this payment' using errcode='22023'; end if;
  if old.refund_of_id is not null and new.refund_of_id is distinct from old.refund_of_id
    and exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = old.refund_of_id and sp.person_id is not null)
    then
    for v_share in
      select distinct s.id as share_id from public.transaction_splits s
      join public.transaction_split_sets ss on ss.id = s.split_set_id and ss.undone_at is null
      join public.shared_payback_allocations a on a.share_id = s.id and a.undone_at is null
      where s.parent_transaction_id = old.refund_of_id and s.person_id is not null
    loop
      v_open_after := public.shared_share_open_minor(v_share.share_id, old.id);
      select coalesce(sum(coalesce(a.share_minor,a.amount_minor)) filter (where a.amount_minor > 0),0),
             coalesce(-sum(coalesce(a.share_minor,a.amount_minor)) filter (where a.amount_minor < 0),0)
        into v_positive, v_return_abs
        from public.shared_payback_allocations a where a.share_id = v_share.share_id and a.undone_at is null;
      v_prealloc := v_open_after + v_positive - v_return_abs;
      if v_positive - v_return_abs > v_prealloc
        or (v_return_abs > 0 and (v_prealloc - v_positive >= 0 or v_return_abs > -(v_prealloc - v_positive)))
        then raise exception 'Undo linked paybacks before undoing this refund' using errcode='22023'; end if;
    end loop;
  end if;
  return new;
end;
$function$;

create or replace view public.shared_payback_allocation_rows with (security_invoker = true) as
SELECT a.id,
    a.workspace_id,
    a.payment_id,
    p.version AS payment_version,
    a.share_id,
    a.amount_minor,
    a.currency_code,
    p.description,
    p.posted_on,
    a.person_id,
    a.payer_person_id,
    a.created_at,
    COALESCE(a.share_minor, a.amount_minor) AS share_minor,
    COALESCE(a.share_currency, a.currency_code) AS share_currency
   FROM public.shared_payback_allocations a
     JOIN public.transactions p ON p.id = a.payment_id AND p.workspace_id = a.workspace_id
  WHERE a.undone_at IS NULL;

CREATE OR REPLACE FUNCTION public.decide_shared_payback(p_payment_id uuid, p_expected_version integer, p_request_id uuid, p_decision jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_payment public.transactions%rowtype;
  v_review public.shared_payback_reviews%rowtype;
  v_kind text;
  v_remember uuid;
  v_payer uuid;
  v_existing_decision jsonb;
  v_normalized jsonb;
  v_shares jsonb := '[]';
  v_loans jsonb := '[]';
  v_loan_ids uuid[] := '{}';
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
  v_settled bigint;
  v_settled_amounts bigint[] := '{}';
  v_share_currencies text[] := '{}';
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
    if p_decision - array['kind','shares','loans','payerPersonId','rememberSenderAs'] <> '{}'::jsonb or not (p_decision ? 'shares') or jsonb_typeof(p_decision->'shares') is distinct from 'array'
      or jsonb_typeof(coalesce(p_decision->'loans','[]'::jsonb)) is distinct from 'array'
      or jsonb_array_length(p_decision->'shares')+jsonb_array_length(coalesce(p_decision->'loans','[]'::jsonb)) not between 1 and 50 then raise exception 'Invalid payback shares' using errcode='22023'; end if;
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
      if jsonb_typeof(v_item) <> 'object' or v_item - array['shareId','transactionVersion','amountMinor','shareMinor'] <> '{}'::jsonb
        or (v_item ? 'shareMinor' and (jsonb_typeof(v_item->'shareMinor') is distinct from 'string' or v_item->>'shareMinor' !~ '^[1-9][0-9]{0,18}$'))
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
      v_shares := v_shares || jsonb_build_array(jsonb_build_object('shareId',v_share_id,'transactionVersion',v_share_version,'amountMinor',v_amount::text)
        || case when v_item ? 'shareMinor' then jsonb_build_object('shareMinor',v_item->>'shareMinor') else '{}'::jsonb end);
      v_total := v_total + v_amount::numeric;
    end loop;
    select coalesce(jsonb_agg(value order by value->>'shareId'),'[]') into v_shares from jsonb_array_elements(v_shares) value;
    for v_item in select value from jsonb_array_elements(coalesce(p_decision->'loans','[]'::jsonb)) loop
      if jsonb_typeof(v_item) <> 'object' or v_item - array['itemId','amountMinor'] <> '{}'::jsonb
        or jsonb_typeof(v_item->'itemId') is distinct from 'string'
        or jsonb_typeof(v_item->'amountMinor') is distinct from 'string' or v_item->>'amountMinor' !~ '^[0-9]{1,19}$'
        then raise exception 'Invalid loan repayment' using errcode='22023'; end if;
      begin
        v_share_id := (v_item->>'itemId')::uuid;
        v_amount := (v_item->>'amountMinor')::bigint;
      exception when numeric_value_out_of_range or invalid_text_representation then raise exception 'Invalid loan repayment' using errcode='22023'; end;
      if v_amount <= 0 then raise exception 'A loan repayment must be positive' using errcode='22023'; end if;
      if v_share_id = any(v_loan_ids) then raise exception 'Add each loan once' using errcode='22023'; end if;
      v_loan_ids := array_append(v_loan_ids, v_share_id);
      v_loans := v_loans || jsonb_build_array(jsonb_build_object('itemId',v_share_id,'amountMinor',v_amount::text));
      v_total := v_total + v_amount::numeric;
    end loop;
    select coalesce(jsonb_agg(value order by value->>'itemId'),'[]') into v_loans from jsonb_array_elements(v_loans) value;
    v_normalized := jsonb_build_object('kind','confirm','shares',v_shares);
    if v_loans <> '[]'::jsonb then v_normalized := v_normalized || jsonb_build_object('loans',v_loans); end if;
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
      or exists(select 1 from public.iou_repayments where transaction_id = v_payment.id and undone_at is null)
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
    if v_parent.status <> 'posted' or v_parent.kind <> 'ordinary'
      or (v_parent.currency_code = v_payment.currency_code) = (v_item ? 'shareMinor')
      then raise exception 'Payback share currency or purchase state does not match this payment' using errcode='22023'; end if;
    begin v_settled := coalesce((v_item->>'shareMinor')::bigint, v_amount);
    exception when numeric_value_out_of_range then raise exception 'Invalid payback share' using errcode='22023'; end;
    v_open := public.shared_share_open_minor(v_share.id);
    v_stored := case when v_payment.amount_minor > 0 then v_amount else -v_amount end;
    if v_payment.amount_minor > 0 and (v_open <= 0 or v_settled::numeric > v_open::numeric)
      then raise exception 'This share is already settled for more than this payment covers' using errcode='22023'; end if;
    if v_payment.amount_minor < 0 and (v_open >= 0 or v_settled::numeric > -v_open::numeric)
      then raise exception 'This share has no credit for this return payment' using errcode='22023'; end if;
    v_stored_amounts := array_append(v_stored_amounts, v_stored);
    v_settled_amounts := array_append(v_settled_amounts, case when v_item ? 'shareMinor' then sign(v_stored)::bigint * v_settled end);
    v_share_currencies := array_append(v_share_currencies, case when v_item ? 'shareMinor' then v_parent.currency_code end);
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
    insert into public.shared_payback_allocations(id,workspace_id,payment_id,share_id,person_id,payer_person_id,amount_minor,currency_code,request_id,actor_id,correction_event_id,share_minor,share_currency)
      values(v_alloc_ids[v_i],v_payment.workspace_id,v_payment.id,v_share_ids[v_i],v_share_id,v_payer,v_stored_amounts[v_i],v_payment.currency_code,p_request_id,auth.uid(),v_correction_id,v_settled_amounts[v_i],v_share_currencies[v_i]);
  end loop;
  for v_item in select value from jsonb_array_elements(v_loans) loop
    perform public.apply_iou_repayment((v_item->>'itemId')::uuid,v_payment.id,(v_item->>'amountMinor')::bigint,md5(p_request_id::text||':'||(v_item->>'itemId'))::uuid);
  end loop;
  if v_remember is not null then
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
$function$;

CREATE OR REPLACE FUNCTION public.split_transaction(p_transaction_id uuid, p_expected_version integer, p_children jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare parent public.transactions%rowtype; prior public.transaction_split_sets%rowtype; child jsonb; total numeric:=0; split_id uuid:=gen_random_uuid(); normalized jsonb:='[]'; normalized_child jsonb; child_amount bigint; child_category uuid; child_person uuid; has_person boolean:=false; seen_persons uuid[]:='{}'; position integer:=0; inbound_custom numeric:=0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_request_id is null or p_children is null or jsonb_typeof(p_children)<>'array' or jsonb_array_length(p_children) not between 1 and 20 then raise exception 'Up to twenty exact allocations required' using errcode='22023'; end if;
  select * into parent from public.transactions where id=p_transaction_id and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Transaction not found' using errcode='P0002'; end if;
  for child in select value from jsonb_array_elements(p_children) loop
    if jsonb_typeof(child)<>'object' or child-array['amount_minor','category_id','note','person_id']<>'{}'::jsonb or jsonb_typeof(child->'amount_minor') is distinct from 'string'
      or child->>'amount_minor' !~ '^-?[0-9]{1,19}$' or jsonb_typeof(child->'note') is distinct from 'string' or char_length(child->>'note')>500
      or not(child ? 'category_id') or jsonb_typeof(child->'category_id') not in ('string','null')
      or ((child ? 'person_id') and jsonb_typeof(child->'person_id') not in ('string','null')) then raise exception 'Invalid allocation' using errcode='22023'; end if;
    begin child_amount:=(child->>'amount_minor')::bigint; child_category:=(child->>'category_id')::uuid; child_person:=(child->>'person_id')::uuid;
    exception when numeric_value_out_of_range or invalid_text_representation then raise exception 'Invalid allocation money, category or person' using errcode='22023'; end;
    if child_amount=0 or sign(child_amount)<>sign(parent.amount_minor) then raise exception 'Allocations must have the source amount direction' using errcode='22023'; end if;
    if child_category is not null and not exists(select 1 from public.categories where id=child_category and workspace_id=parent.workspace_id) then raise exception 'Category not found' using errcode='P0002'; end if;
    if child_person is not null then
      if child_category is not null then raise exception 'A person share has no category' using errcode='22023'; end if;
      if parent.amount_minor>=0 then raise exception 'Only money out can be shared with people' using errcode='22023'; end if;
      if child_person = any(seen_persons) then raise exception 'Add each person once' using errcode='22023'; end if;
      if not exists(select 1 from public.expense_people where id=child_person and workspace_id=parent.workspace_id) then raise exception 'Person not found' using errcode='P0002'; end if;
      seen_persons:=array_append(seen_persons,child_person);
      has_person:=true;
    end if;
    total:=total+child_amount;
    normalized_child:=jsonb_build_object('amount_minor',child_amount::text,'category_id',child_category,'note',btrim(child->>'note'));
    if child_person is not null then normalized_child:=normalized_child||jsonb_build_object('person_id',child_person); end if;
    normalized:=normalized||jsonb_build_array(normalized_child);
  end loop;
  if jsonb_array_length(p_children)=1 and not has_person then raise exception 'A split by category needs two parts' using errcode='22023'; end if;
  if total<>parent.amount_minor then raise exception 'Allocation total must exactly equal the source amount' using errcode='22023'; end if;
  select * into prior from public.transaction_split_sets where workspace_id=parent.workspace_id and request_id=p_request_id;
  if found then
    if prior.transaction_id<>parent.id or prior.after->'children' is distinct from normalized then raise exception 'Request ID reused for another split' using errcode='22023'; end if;
    return jsonb_build_object('setId',prior.id,'undone',prior.undone_at is not null);
  end if;
  if parent.version is distinct from p_expected_version then raise exception 'Transaction changed; refresh before splitting' using errcode='PT409'; end if;
  select coalesce(sum(abs(t.amount_minor))::numeric,0) into inbound_custom from public.transactions t where t.refund_of_id=parent.id;
  if parent.kind<>'ordinary' or parent.status<>'posted' or cardinality(parent.review_reasons)>0 or parent.transfer_id is not null or parent.refund_of_id is not null
    or exists(select 1 from public.transactions where transfer_id=parent.id)
    or exists(select 1 from public.shared_payback_allocations where payment_id=parent.id and undone_at is null)
    or exists(select 1 from public.shared_payback_reviews where payment_id=parent.id and status in ('pending','needs_fix','confirmed'))
    or exists(select 1 from public.transaction_split_sets where transaction_id=parent.id and undone_at is null)
    or (exists(select 1 from public.transactions where refund_of_id=parent.id) and not (has_person and inbound_custom<=abs(parent.amount_minor)::numeric))
    then raise exception 'Only reviewed posted ordinary unlinked transactions can be split; undo existing splits first' using errcode='22023'; end if;
  insert into public.transaction_split_sets(id,workspace_id,transaction_id,request_id,actor_id,before,after)
    values(split_id,parent.workspace_id,parent.id,p_request_id,auth.uid(),jsonb_build_object('amount_minor',parent.amount_minor::text,'category_id',parent.category_id,'version',parent.version),jsonb_build_object('children',normalized,'version',parent.version+1));
  for child in select value from jsonb_array_elements(normalized) loop
    position:=position+1;
    insert into public.transaction_splits(workspace_id,parent_transaction_id,split_set_id,category_id,person_id,amount_minor,note,ordinal)
      values(parent.workspace_id,parent.id,split_id,(child->>'category_id')::uuid,(child->>'person_id')::uuid,(child->>'amount_minor')::bigint,child->>'note',position);
  end loop;
  update public.transactions set version=version+1 where id=parent.id;
  insert into public.correction_events(workspace_id,transaction_id,actor_id,before,after)
    values(parent.workspace_id,parent.id,auth.uid(),jsonb_build_object('version',parent.version),jsonb_build_object('operation','split','split_set_id',split_id,'version',parent.version+1));
  return jsonb_build_object('setId',split_id,'undone',false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_shared_payback_allocation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_share public.transaction_splits%rowtype;
  v_parent public.transactions%rowtype;
  v_payment public.transactions%rowtype;
begin
  if tg_op = 'UPDATE' then
    if (new.workspace_id,new.payment_id,new.share_id,new.person_id,new.payer_person_id,new.amount_minor,new.currency_code,new.share_minor,new.share_currency,new.request_id)
      is distinct from (old.workspace_id,old.payment_id,old.share_id,old.person_id,old.payer_person_id,old.amount_minor,old.currency_code,old.share_minor,old.share_currency,old.request_id)
      then raise exception 'A payback allocation link cannot be changed; undo it instead' using errcode='22023'; end if;
    return new;
  end if;
  select * into v_share from public.transaction_splits where id = new.share_id;
  if not found or v_share.person_id is null or v_share.person_id is distinct from new.person_id then
    raise exception 'Payback share does not belong to the person' using errcode='22023'; end if;
  select * into v_parent from public.transactions where id = v_share.parent_transaction_id;
  select * into v_payment from public.transactions where id = new.payment_id;
  if not found or v_parent.workspace_id is distinct from new.workspace_id or v_payment.workspace_id is distinct from new.workspace_id
    or v_parent.workspace_id is distinct from v_share.workspace_id
    or not exists(select 1 from public.transaction_split_sets sets where sets.id = v_share.split_set_id and sets.transaction_id = v_parent.id and sets.undone_at is null)
    or new.currency_code is distinct from v_payment.currency_code or coalesce(new.share_currency,new.currency_code) is distinct from v_parent.currency_code
    or sign(new.amount_minor) <> sign(v_payment.amount_minor)
    or not exists(select 1 from public.expense_people where id = new.person_id and workspace_id = new.workspace_id)
    or (new.payer_person_id is not null and not exists(select 1 from public.expense_people where id = new.payer_person_id and workspace_id = new.workspace_id))
    then raise exception 'Payback allocation does not match its payment and share' using errcode='22023'; end if;
  return new;
end;
$function$;
