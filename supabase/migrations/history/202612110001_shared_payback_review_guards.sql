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
    v_queued := v_queued + 1;
  end loop;
  return jsonb_build_object('queued',v_queued,'preserved',v_preserved);
end;
$$;

create or replace function public.apply_ai_organization(p_workspace uuid,p_run uuid,p_items jsonb,p_proposal uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item jsonb; t public.transactions%rowtype; ids uuid[]; new_category uuid; new_merchant uuid; merchant_name text; normalized text;
  create_merchant boolean; was_suppressed boolean; op uuid; reason text; applied uuid[]:='{}'; skipped jsonb:='{}';
begin
  if p_workspace is null or not exists(select 1 from public.workspaces where id=p_workspace) then raise exception 'Workspace not found' using errcode='P0002'; end if;
  if p_run is not null and not exists(select 1 from public.agent_runs where id=p_run and workspace_id=p_workspace) then raise exception 'Run not found' using errcode='P0002'; end if;
  if p_proposal is not null and not exists(select 1 from public.agent_proposals where id=p_proposal and workspace_id=p_workspace) then raise exception 'Proposal not found' using errcode='P0002'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 500 then raise exception 'Invalid AI organization' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item)<>'object' or item-array['transaction_id','expected_version','category_id','merchant_id','merchant_name','confidence','reason','identity_key','source']<>'{}'::jsonb
      or coalesce(item->>'source','ai') not in ('ai','rule','memory','system')
      or jsonb_typeof(item->'transaction_id') is distinct from 'string' or coalesce(item->>'expected_version','') !~ '^[0-9]+$'
      or coalesce(item->>'confidence','') not in ('high','medium','low')
      or jsonb_typeof(item->'identity_key') is distinct from 'string' or char_length(item->>'identity_key')>1000
      or coalesce(jsonb_typeof(item->'reason'),'null') not in ('string','null')
      or coalesce(jsonb_typeof(item->'category_id'),'null') not in ('string','null') or coalesce(jsonb_typeof(item->'merchant_id'),'null') not in ('string','null')
      or coalesce(jsonb_typeof(item->'merchant_name'),'null') not in ('string','null')
      or (item->>'merchant_name' is not null and (char_length(btrim(item->>'merchant_name')) not between 1 and 100 or item->>'merchant_id' is not null))
      or coalesce(item->>'category_id',item->>'merchant_id',item->>'merchant_name') is null
      then raise exception 'Invalid AI organization item' using errcode='22023'; end if;
  end loop;
  select array_agg((value->>'transaction_id')::uuid) into ids from jsonb_array_elements(p_items);
  if cardinality(ids)<>(select count(distinct id) from unnest(ids) id) then raise exception 'Duplicate AI organization row' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) i where (i->>'category_id' is not null and not exists(select 1 from public.categories c where c.id=(i->>'category_id')::uuid and c.workspace_id=p_workspace))
    or (i->>'merchant_id' is not null and not exists(select 1 from public.merchants m where m.id=(i->>'merchant_id')::uuid and m.workspace_id=p_workspace)))
    then raise exception 'Organization target not found' using errcode='P0002'; end if;
  perform 1 from public.transactions where id=any(ids) and workspace_id=p_workspace order by id for update;
  for item in select value from jsonb_array_elements(p_items) order by value->>'transaction_id' loop
    select * into t from public.transactions where id=(item->>'transaction_id')::uuid and workspace_id=p_workspace;
    reason := null;
    if not found then reason := 'missing';
    elsif item->>'confidence'='low' then reason := 'low_confidence';
    elsif t.version<>(item->>'expected_version')::integer then reason := 'changed';
    elsif exists(select 1 from public.shared_payback_reviews r where r.payment_id=t.id and r.status in ('pending','needs_fix')) then reason := 'payback_review';
    elsif t.organized_by='owner' then reason := 'owner';
    elsif t.organized_by='memory' then reason := 'memory';
    elsif exists(select 1 from public.correction_events e where e.transaction_id=t.id and e.workspace_id=p_workspace and not e.undone and e.origin='owner'
      and ((e.before ? 'category_id' and e.after ? 'category_id' and e.before->'category_id' is distinct from e.after->'category_id')
        or (e.before ? 'merchant_id' and e.after ? 'merchant_id' and e.before->'merchant_id' is distinct from e.after->'merchant_id'))) then reason := 'owner_corrected';
    elsif exists(select 1 from public.transaction_split_sets s where s.transaction_id=t.id and s.undone_at is null) then reason := 'split';
    end if;
    if reason is null then
      new_category := case when t.category_id is null then (item->>'category_id')::uuid end;
      new_merchant := null; create_merchant := false; was_suppressed := false; merchant_name := null;
      if t.merchant_id is null and item->>'merchant_id' is not null then new_merchant := (item->>'merchant_id')::uuid;
      elsif t.merchant_id is null and item->>'merchant_name' is not null then
        merchant_name := btrim(item->>'merchant_name'); normalized := lower(regexp_replace(merchant_name,'\s+',' ','g'));
        select id into new_merchant from public.merchants where workspace_id=p_workspace and normalized_name=normalized;
        create_merchant := new_merchant is null;
      end if;
      if new_category is not null and exists(select 1 from public.organizer_ops o where o.workspace_id=p_workspace and o.suppressed
        and o.identity_key=item->>'identity_key' and o.category_id=new_category) then new_category := null; was_suppressed := true; end if;
      if new_merchant is not null and exists(select 1 from public.organizer_ops o where o.workspace_id=p_workspace and o.suppressed
        and o.identity_key=item->>'identity_key' and o.merchant_id=new_merchant) then new_merchant := null; was_suppressed := true; end if;
      if new_category is null and new_merchant is null and not create_merchant then reason := case when was_suppressed then 'suppressed' else 'labelled' end; end if;
    end if;
    if reason is not null then
      skipped := jsonb_set(skipped,array[reason],to_jsonb(coalesce((skipped->>reason)::integer,0)+1));
      continue;
    end if;
    if create_merchant then
      insert into public.merchants(workspace_id,name,normalized_name,created_by) values(p_workspace,merchant_name,normalized,'ai') on conflict(workspace_id,normalized_name) do nothing;
      select id into strict new_merchant from public.merchants where workspace_id=p_workspace and normalized_name=normalized;
    end if;
    insert into public.organizer_ops(workspace_id,run_id,proposal_id,transaction_id,identity_key,category_id,merchant_id,before,after)
      values(p_workspace,p_run,p_proposal,t.id,item->>'identity_key',new_category,new_merchant,
        jsonb_build_object('category_id',t.category_id,'merchant_id',t.merchant_id,'organized_by',t.organized_by,'ai_confidence',t.ai_confidence,
          'ai_reason',t.ai_reason,'organize_op_id',t.organize_op_id,'version',t.version),'{}') returning id into op;
    update public.transactions set category_id=coalesce(new_category,category_id),merchant_id=coalesce(new_merchant,merchant_id),
      organized_by=coalesce(item->>'source','ai'),ai_confidence=case when coalesce(item->>'source','ai')='ai' then item->>'confidence' end,ai_reason=left(nullif(btrim(item->>'reason'),''),500),organize_op_id=op,version=version+1
      where id=t.id returning * into t;
    update public.organizer_ops set after=jsonb_build_object('category_id',t.category_id,'merchant_id',t.merchant_id,'organized_by',t.organized_by,
      'ai_confidence',t.ai_confidence,'ai_reason',t.ai_reason,'organize_op_id',t.organize_op_id,'version',t.version) where id=op;
    applied := applied||t.id;
  end loop;
  return jsonb_build_object('applied',cardinality(applied),'transactionIds',to_jsonb(applied),'skipped',skipped);
end;
$$;

create function public.refresh_shared_payback_on_payment_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if (new.account_id,new.posted_on,new.status,new.amount_minor,new.currency_code,new.kind,new.transfer_id,new.refund_of_id)
    is distinct from (old.account_id,old.posted_on,old.status,old.amount_minor,old.currency_code,old.kind,old.transfer_id,old.refund_of_id) then
    update public.shared_payback_reviews set status='needs_fix',updated_at=now()
      where payment_id=new.id and workspace_id=new.workspace_id and status in ('pending','confirmed');
  end if;
  return new;
end;
$$;
revoke all on function public.refresh_shared_payback_on_payment_change() from public, anon, authenticated;
create trigger transactions_refresh_shared_payback after update of account_id,posted_on,status,amount_minor,currency_code,kind,transfer_id,refund_of_id on public.transactions
  for each row execute function public.refresh_shared_payback_on_payment_change();

create function public.require_iou_payment_capacity() returns trigger
language plpgsql security definer set search_path='' as $$
declare payment public.transactions%rowtype; legacy_used numeric; shared_used numeric;
begin
  if new.transaction_id is null or new.undone_at is not null then return new; end if;
  select * into payment from public.transactions where id=new.transaction_id and workspace_id=new.workspace_id for update;
  if not found then raise exception 'Payment not found' using errcode='P0002'; end if;
  select coalesce(sum(applied_minor),0) into legacy_used from public.iou_repayments
    where transaction_id=payment.id and workspace_id=payment.workspace_id and undone_at is null and id<>new.id;
  select coalesce(sum(abs(amount_minor::numeric)),0) into shared_used from public.shared_payback_allocations
    where payment_id=payment.id and workspace_id=payment.workspace_id and undone_at is null;
  if legacy_used+shared_used+new.applied_minor > abs(payment.amount_minor::numeric) then
    raise exception 'This payment is already linked to a loan or shared expense for more than this repayment covers' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function public.require_iou_payment_capacity() from public, anon, authenticated;
create trigger iou_repayment_payment_capacity before insert or update of transaction_id,undone_at,applied_minor,transaction_amount_minor,transaction_posted_on on public.iou_repayments
  for each row execute function public.require_iou_payment_capacity();
