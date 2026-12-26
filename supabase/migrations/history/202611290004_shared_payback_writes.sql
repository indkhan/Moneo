create or replace function public.split_transaction(p_transaction_id uuid,p_expected_version integer,p_children jsonb,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare parent public.transactions%rowtype; prior public.transaction_split_sets%rowtype; child jsonb; total numeric:=0; split_id uuid:=gen_random_uuid(); normalized jsonb:='[]'; normalized_child jsonb; child_amount bigint; child_category uuid; child_person uuid; has_person boolean:=false; seen_persons uuid[]:='{}'; position integer:=0; inbound_custom numeric:=0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_request_id is null or p_children is null or jsonb_typeof(p_children)<>'array' or jsonb_array_length(p_children) not between 2 and 20 then raise exception 'Two to twenty exact allocations required' using errcode='22023'; end if;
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
$$;

create or replace function public.undo_transaction_splits(p_set_id uuid,p_expected_version integer)
returns void language plpgsql security definer set search_path='' as $$
declare allocation public.transaction_split_sets%rowtype; parent public.transactions%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into allocation from public.transaction_split_sets where id=p_set_id and public.owns_workspace(workspace_id);
  if not found then raise exception 'Split allocation not found' using errcode='P0002'; end if;
  select * into parent from public.transactions where id=allocation.transaction_id and workspace_id=allocation.workspace_id for update;
  select * into allocation from public.transaction_split_sets where id=p_set_id for update;
  if allocation.undone_at is not null then return; end if;
  if parent.version is distinct from p_expected_version then raise exception 'Transaction changed; refresh before undoing splits' using errcode='PT409'; end if;
  if exists(select 1 from public.shared_payback_allocations a join public.transaction_splits s on s.id=a.share_id where s.split_set_id=allocation.id and a.undone_at is null)
    then raise exception 'Undo linked paybacks before undoing this split' using errcode='22023'; end if;
  update public.transaction_split_sets set undone_at=now(),undone_by=auth.uid() where id=allocation.id;
  update public.transactions set version=version+1 where id=parent.id;
  update public.correction_events set undone=true where transaction_id=parent.id and after->>'split_set_id'=allocation.id::text;
end;
$$;
revoke all on function public.split_transaction(uuid,integer,jsonb,uuid),public.undo_transaction_splits(uuid,integer),public.guard_split_transaction() from public;
grant execute on function public.split_transaction(uuid,integer,jsonb,uuid),public.undo_transaction_splits(uuid,integer) to authenticated;

create or replace function public.link_transactions(p_operation text,p_primary_id uuid,p_expected_version integer,p_other_id uuid,p_other_version integer,p_fx_rate_id uuid,p_fees jsonb,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.transactions%rowtype; b public.transactions%rowtype; rate public.fx_rates%rowtype; prior public.transaction_links%rowtype; fee jsonb; normalized jsonb:='[]'; fee_id uuid; fee_amount bigint; fee_category uuid; principal_a numeric; principal_b numeric; equivalent numeric; refunded numeric; evidence jsonb; input jsonb; before_rows jsonb; after_rows jsonb; link uuid:=gen_random_uuid(); changes public.transactions%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_operation is null or p_operation not in ('transfer','refund') or p_primary_id is null or p_other_id is null or p_primary_id=p_other_id or p_request_id is null
    or p_expected_version is null or p_expected_version<0 or p_other_version is null or p_other_version<0 or p_fees is null or jsonb_typeof(p_fees)<>'array' or jsonb_array_length(p_fees)>2
    then raise exception 'Invalid verified link input' using errcode='22023'; end if;
  perform 1 from public.transactions where id in(p_primary_id,p_other_id) and public.owns_workspace(workspace_id) order by id for update;
  select * into a from public.transactions where id=p_primary_id and public.owns_workspace(workspace_id);
  if not found then raise exception 'Transaction not found' using errcode='P0002'; end if;
  select * into b from public.transactions where id=p_other_id and workspace_id=a.workspace_id;
  if not found then raise exception 'Counterpart not found' using errcode='P0002'; end if;
  for fee in select value from jsonb_array_elements(p_fees) loop
    if jsonb_typeof(fee)<>'object' or fee-array['transaction_id','fee_minor','treatment','category_id','note']<>'{}' or jsonb_typeof(fee->'fee_minor') is distinct from 'string' or fee->>'fee_minor' !~ '^[0-9]{1,19}$'
      or jsonb_typeof(fee->'note') is distinct from 'string' or length(btrim(fee->>'note')) not between 1 and 500 or fee->>'treatment' is null or fee->>'treatment' not in ('included','additional')
      then raise exception 'Explicit fee money, treatment and evidence required' using errcode='22023'; end if;
    begin fee_id:=(fee->>'transaction_id')::uuid; fee_amount:=(fee->>'fee_minor')::bigint; fee_category:=(fee->>'category_id')::uuid;
    exception when numeric_value_out_of_range or invalid_text_representation then raise exception 'Invalid exact fee fields' using errcode='22023'; end;
    if p_operation<>'transfer' or fee_id is null or fee_id not in(a.id,b.id) or fee_amount<=0 or exists(select 1 from jsonb_array_elements(normalized) n where n->>'transaction_id'=fee_id::text) then raise exception 'Invalid fee source' using errcode='22023'; end if;
    if fee_category is not null and not exists(select 1 from public.categories where id=fee_category and workspace_id=a.workspace_id) then raise exception 'Fee category not found' using errcode='P0002'; end if;
    normalized:=normalized||jsonb_build_array(jsonb_build_object('transaction_id',fee_id,'fee_minor',fee_amount::text,'treatment',fee->>'treatment','category_id',fee_category,'note',btrim(fee->>'note')));
  end loop;
  select coalesce(jsonb_agg(value order by value->>'transaction_id'),'[]') into normalized from jsonb_array_elements(normalized);
  input:=jsonb_build_object('operation',p_operation,'primary',a.id,'other',b.id,'primary_version',p_expected_version,'other_version',p_other_version,'fx_rate_id',p_fx_rate_id,'fees',normalized);
  select * into prior from public.transaction_links where workspace_id=a.workspace_id and request_id=p_request_id;
  if found then
    if prior.input<>input then raise exception 'Request reused for another link' using errcode='22023'; end if;
    return jsonb_build_object('linkId',prior.id,'undone',prior.undone_at is not null);
  end if;
  if a.version<>p_expected_version or b.version<>p_other_version then raise exception 'Posting changed; refresh both rows' using errcode='PT409'; end if;
  if a.status<>'posted' or b.status<>'posted' or a.transfer_id is not null or a.refund_of_id is not null or b.transfer_id is not null or b.refund_of_id is not null
    or a.kind not in ('ordinary','refund') or b.kind<>'ordinary'
    or exists(select 1 from public.shared_payback_allocations where undone_at is null and payment_id in(a.id,b.id))
    or exists(select 1 from public.shared_payback_reviews where payment_id in(a.id,b.id) and status in ('pending','needs_fix','confirmed'))
    or (p_operation='transfer' and exists(select 1 from public.transaction_split_sets where transaction_id in(a.id,b.id) and undone_at is null))
    or (p_operation='refund' and exists(select 1 from public.transaction_split_sets where transaction_id=a.id and undone_at is null))
    or (p_operation='refund' and exists(select 1 from public.transaction_split_sets where transaction_id=b.id and undone_at is null)
      and not exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id=sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id=b.id and sp.person_id is not null))
    then raise exception 'Only posted unlinked sources can be linked; undo splits first' using errcode='22023'; end if;
  if p_fx_rate_id is not null then
    select * into rate from public.fx_rates where id=p_fx_rate_id and workspace_id=a.workspace_id and rate_date<=(case when p_operation='refund' then a.posted_on else greatest(a.posted_on,b.posted_on) end);
    if not found then raise exception 'Owned dated FX evidence not found' using errcode='P0002'; end if;
    evidence:=to_jsonb(rate);
  end if;
  before_rows:=jsonb_build_array(public.link_money_snapshot(a));
  if p_operation='transfer' then
    if a.kind<>'ordinary' or a.account_id=b.account_id or sign(a.amount_minor)=sign(b.amount_minor) or a.amount_minor=0 or b.amount_minor=0
      or exists(select 1 from public.transactions where refund_of_id in(a.id,b.id) or transfer_id in(a.id,b.id)) then raise exception 'Opposite unlinked account postings required' using errcode='22023'; end if;
    principal_a:=abs(a.amount_minor::numeric); principal_b:=abs(b.amount_minor::numeric);
    for fee in select value from jsonb_array_elements(normalized) loop
      if fee->>'treatment'='included' then
        if fee->>'transaction_id'=a.id::text then principal_a:=principal_a+sign(a.amount_minor)*(fee->>'fee_minor')::numeric;
        else principal_b:=principal_b+sign(b.amount_minor)*(fee->>'fee_minor')::numeric; end if;
      end if;
    end loop;
    if principal_a<=0 or principal_b<=0 or public.link_fx_minor(principal_a,a.currency_code,b.currency_code,rate)<>principal_b then raise exception 'Transfer principals do not match exact dated evidence' using errcode='22023'; end if;
    if exists(select 1 from public.transaction_sources ts join public.source_transactions st on st.id=ts.source_transaction_id
      where ts.transaction_id in(a.id,b.id) and st.fee_evidence->>'feeMinor' ~ '^-?[0-9]{1,19}$' and abs((st.fee_evidence->>'feeMinor')::numeric)>0
      and not exists(select 1 from jsonb_array_elements(normalized) f where f->>'transaction_id'=ts.transaction_id::text
        and (f->>'fee_minor')::numeric=abs((st.fee_evidence->>'feeMinor')::numeric)
        and (st.fee_evidence->>'treatment'='unknown' or f->>'treatment'=st.fee_evidence->>'treatment')))
      then raise exception 'Document and preserve each known source fee before linking' using errcode='22023'; end if;
    before_rows:=before_rows||jsonb_build_array(public.link_money_snapshot(b));
  else
    if a.amount_minor<=0 or b.amount_minor>=0 or b.posted_on>a.posted_on or cardinality(b.review_reasons)>0 then raise exception 'Refund needs a preceding reviewed expense; review the original classification first' using errcode='22023'; end if;
    equivalent:=public.link_fx_minor(a.amount_minor,a.currency_code,b.currency_code,rate);
    if equivalent<=0 or equivalent>9223372036854775807 then raise exception 'Refund comparison exceeds supported money' using errcode='22023'; end if;
    select coalesce(sum(case when l.id is not null then l.original_equivalent_minor::numeric else t.amount_minor::numeric end),0) into refunded
      from public.transactions t left join public.transaction_links l on l.primary_transaction_id=t.id and l.operation='refund' and l.undone_at is null where t.refund_of_id=b.id;
    if refunded+equivalent>abs(b.amount_minor::numeric) then raise exception 'Combined refunds exceed the original expense' using errcode='22023'; end if;
  end if;
  perform set_config('moneo.link_edit','on',true);
  if p_operation='transfer' then
    update public.transactions t set kind='transfer',transfer_id=case when id=a.id then b.id else a.id end,
      review_reasons=array(select reason from unnest(t.review_reasons) reason where reason not in ('source_transfer','source_exchange')
        and (reason<>'fee_semantics' or not exists(select 1 from jsonb_array_elements(normalized) f where f->>'transaction_id'=t.id::text))),version=version+1 where id in(a.id,b.id);
  else update public.transactions t set kind='refund',refund_of_id=b.id,review_reasons=array(select reason from unnest(t.review_reasons) reason where reason<>'refund_sign'),version=version+1 where id=a.id; end if;
  select jsonb_agg(public.link_money_snapshot(t) order by t.id) into after_rows from public.transactions t where t.id=a.id or (p_operation='transfer' and t.id=b.id);
  insert into public.transaction_links(id,workspace_id,primary_transaction_id,counterpart_transaction_id,operation,request_id,input,before_rows,after_rows,fx_evidence,original_equivalent_minor,actor_id)
    values(link,a.workspace_id,a.id,b.id,p_operation,p_request_id,input,before_rows,after_rows,evidence,equivalent::bigint,auth.uid());
  for fee in select value from jsonb_array_elements(normalized) loop
    insert into public.transaction_link_fees(workspace_id,link_id,transaction_id,fee_minor,treatment,category_id,note) values(a.workspace_id,link,(fee->>'transaction_id')::uuid,(fee->>'fee_minor')::bigint,fee->>'treatment',(fee->>'category_id')::uuid,fee->>'note');
  end loop;
  for changes in select * from public.transactions where id=a.id or (p_operation='transfer' and id=b.id) loop
    insert into public.correction_events(workspace_id,transaction_id,actor_id,before,after) values(a.workspace_id,changes.id,auth.uid(),
      case when changes.id=a.id then public.link_money_snapshot(a) else public.link_money_snapshot(b) end,public.link_money_snapshot(changes)||jsonb_build_object('operation','verified_link','link_id',link));
  end loop;
  perform set_config('moneo.link_edit','off',true);
  return jsonb_build_object('linkId',link,'undone',false);
end;
$$;
revoke all on function public.link_transactions(text,uuid,integer,uuid,integer,uuid,jsonb,uuid) from public;
grant execute on function public.link_transactions(text,uuid,integer,uuid,integer,uuid,jsonb,uuid) to authenticated;

create function public.create_expense_person(p_name text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_workspace uuid;
  v_name text := btrim(coalesce(p_name,''));
  v_person public.expense_people%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if char_length(v_name) not between 1 and 100 then raise exception 'A person needs a name' using errcode='22023'; end if;
  select id into v_workspace from public.workspaces where owner_id = auth.uid();
  if v_workspace is null then raise exception 'Workspace not found' using errcode='P0002'; end if;
  insert into public.expense_people(workspace_id,name,normalized_name) values(v_workspace,v_name,lower(v_name))
    on conflict (workspace_id,normalized_name) do nothing returning * into v_person;
  if v_person.id is null then
    select * into v_person from public.expense_people where workspace_id=v_workspace and normalized_name=lower(v_name);
  end if;
  return jsonb_build_object('id',v_person.id,'name',v_person.name);
end;
$$;
revoke all on function public.create_expense_person(text) from public, anon;
grant execute on function public.create_expense_person(text) to authenticated;

create function public.decide_shared_payback(p_payment_id uuid,p_expected_version integer,p_request_id uuid,p_decision jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_payment public.transactions%rowtype;
  v_review public.shared_payback_reviews%rowtype;
  v_kind text;
  v_remember uuid;
  v_normalized jsonb;
  v_shares jsonb := '[]';
  v_item jsonb;
  v_share_id uuid;
  v_share_version integer;
  v_amount bigint;
  v_seen uuid[] := '{}';
  v_share_ids uuid[] := '{}';
  v_stored_amounts bigint[] := '{}';
  v_same_person boolean := true;
  v_first_person uuid;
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
    if p_decision - array['kind','shares','rememberSenderAs'] <> '{}'::jsonb or not (p_decision ? 'shares') or jsonb_typeof(p_decision->'shares') is distinct from 'array'
      or jsonb_array_length(p_decision->'shares') not between 1 and 50 then raise exception 'Invalid payback shares' using errcode='22023'; end if;
    if p_decision ? 'rememberSenderAs' and p_decision->'rememberSenderAs' is not null then
      if jsonb_typeof(p_decision->'rememberSenderAs') is distinct from 'string' then raise exception 'Invalid remembered sender' using errcode='22023'; end if;
      begin v_remember := (p_decision->>'rememberSenderAs')::uuid;
      exception when invalid_text_representation then raise exception 'Invalid remembered sender' using errcode='22023'; end;
    end if;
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
  if v_review.status = 'confirmed' then raise exception 'This payment is already confirmed; undo a payback to change it' using errcode='22023'; end if;
  if v_remember is not null and not exists(select 1 from public.expense_people where id = v_remember and workspace_id = v_payment.workspace_id)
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
    if v_first_person is null then v_first_person := v_share.person_id;
    elsif v_first_person is distinct from v_share.person_id then v_same_person := false; end if;
    v_stored_amounts := array_append(v_stored_amounts, v_stored);
    v_alloc_ids := array_append(v_alloc_ids, gen_random_uuid());
  end loop;
  update public.transactions set version = version + 1 where id = v_payment.id returning version into v_new_version;
  insert into public.correction_events(id,workspace_id,transaction_id,actor_id,before,after)
    values(v_correction_id,v_payment.workspace_id,v_payment.id,auth.uid(),
      jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'version',v_payment.version,'review_status',v_review.status),
      jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'operation','shared_payback','decision','confirm','request_id',p_request_id,'allocation_ids',to_jsonb(v_alloc_ids),'payer_person_id',v_remember,'version',v_new_version));
  for v_i in 1..cardinality(v_share_ids) loop
    select s.person_id into v_share_id from public.transaction_splits s where s.id = v_share_ids[v_i];
    insert into public.shared_payback_allocations(id,workspace_id,payment_id,share_id,person_id,payer_person_id,amount_minor,currency_code,request_id,actor_id,correction_event_id)
      values(v_alloc_ids[v_i],v_payment.workspace_id,v_payment.id,v_share_ids[v_i],v_share_id,v_remember,v_stored_amounts[v_i],v_payment.currency_code,p_request_id,auth.uid(),v_correction_id);
  end loop;
  if v_remember is not null then
    select name into v_remember_name from public.expense_people where id = v_remember and workspace_id = v_payment.workspace_id;
    if v_payment.identity_id is not null then
      update public.organize_identities set person_id = v_remember, updated_at = now() where id = v_payment.identity_id and workspace_id = v_payment.workspace_id;
    else
      select br.counterparty_iban into v_sender_iban
        from public.transaction_sources ts
        join public.source_transactions st on st.id = ts.source_transaction_id
        join public.bank_transaction_raw br on br.import_id = st.import_id and br.row_number = st.row_number
        where ts.transaction_id = v_payment.id and br.counterparty_iban is not null limit 1;
      if v_sender_iban is not null then
        select identity_id into v_identity_id from public.organize_identity_aliases
          where workspace_id = v_payment.workspace_id and alias_type = 'iban' and value = v_sender_iban;
        if v_identity_id is null then
          insert into public.organize_identities(workspace_id,kind,display_name,person_id,created_by)
            values(v_payment.workspace_id,'person',v_remember_name,v_remember,'owner') returning id into v_identity_id;
          insert into public.organize_identity_aliases(workspace_id,identity_id,alias_type,value)
            values(v_payment.workspace_id,v_identity_id,'iban',v_sender_iban) on conflict do nothing;
        else
          update public.organize_identities set person_id = v_remember, updated_at = now() where id = v_identity_id and workspace_id = v_payment.workspace_id;
        end if;
        update public.transactions set identity_id = v_identity_id where id = v_payment.id;
      end if;
    end if;
  end if;
  update public.shared_payback_reviews set status='confirmed',
    person_id = coalesce(v_remember, case when v_same_person then v_first_person else person_id end),
    decided_request_id=p_request_id,decision=v_normalized,decided_at=now(),actor_id=auth.uid(),payment_version=v_new_version,updated_at=now()
    where id = v_review.id;
  return jsonb_build_object('paymentId',v_payment.id,'status','confirmed','allocationIds',to_jsonb(v_alloc_ids));
end;
$$;
revoke all on function public.decide_shared_payback(uuid,integer,uuid,jsonb) from public, anon;
grant execute on function public.decide_shared_payback(uuid,integer,uuid,jsonb) to authenticated;

create function public.undo_shared_payback(p_allocation_id uuid,p_expected_version integer,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_allocation public.shared_payback_allocations%rowtype;
  v_payment public.transactions%rowtype;
  v_review public.shared_payback_reviews%rowtype;
  v_new_version integer;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_allocation_id is null or p_request_id is null or p_expected_version is null or p_expected_version < 0
    then raise exception 'Invalid payback undo' using errcode='22023'; end if;
  select * into v_allocation from public.shared_payback_allocations where id = p_allocation_id and public.owns_workspace(workspace_id);
  if not found then raise exception 'Payback not found' using errcode='P0002'; end if;
  select * into v_payment from public.transactions where id = v_allocation.payment_id and workspace_id = v_allocation.workspace_id for update;
  if not found then raise exception 'Payment not found' using errcode='P0002'; end if;
  select * into v_allocation from public.shared_payback_allocations where id = p_allocation_id for update;
  if v_allocation.undone_at is not null then return jsonb_build_object('id',v_allocation.id,'undone',true,'replayed',true); end if;
  if v_payment.version is distinct from p_expected_version then raise exception 'Payment changed; refresh before undoing' using errcode='PT409'; end if;
  update public.shared_payback_allocations set undone_at = now(), undone_by = auth.uid(), undone_request_id = p_request_id where id = v_allocation.id;
  update public.transactions set version = version + 1 where id = v_payment.id returning version into v_new_version;
  insert into public.correction_events(workspace_id,transaction_id,actor_id,before,after)
    values(v_payment.workspace_id,v_payment.id,auth.uid(),
      jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'version',v_payment.version),
      jsonb_build_object('category_id',v_payment.category_id,'note',v_payment.note,'kind',v_payment.kind,'transfer_id',v_payment.transfer_id,'refund_of_id',v_payment.refund_of_id,'operation','shared_payback_undo','allocation_id',v_allocation.id,'request_id',p_request_id,'version',v_new_version));
  select * into v_review from public.shared_payback_reviews where payment_id = v_payment.id for update;
  if found and v_review.status in ('confirmed','needs_fix')
    and not exists(select 1 from public.shared_payback_allocations a where a.payment_id = v_payment.id and a.undone_at is null)
    then
    update public.shared_payback_reviews set status='pending',payment_version=v_new_version,updated_at=now() where id = v_review.id;
  end if;
  return jsonb_build_object('id',v_allocation.id,'undone',true);
end;
$$;
revoke all on function public.undo_shared_payback(uuid,integer,uuid) from public, anon;
grant execute on function public.undo_shared_payback(uuid,integer,uuid) to authenticated;

create function public.queue_shared_payback_reviews(p_workspace uuid,p_suggestions jsonb)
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
  for v_item in select value from jsonb_array_elements(p_suggestions) loop
    if jsonb_typeof(v_item) <> 'object' or v_item - array['paymentId','paymentVersion','personId','candidatePersonIds','suggestedShareIds'] <> '{}'::jsonb
      or not (v_item ? 'paymentId' and v_item ? 'paymentVersion' and v_item ? 'personId' and v_item ? 'candidatePersonIds' and v_item ? 'suggestedShareIds')
      or jsonb_typeof(v_item->'paymentId') is distinct from 'string' or (v_item->>'paymentId') !~ '^[0-9a-fA-F-]{36}$'
      or jsonb_typeof(v_item->'paymentVersion') is distinct from 'number' or v_item->>'paymentVersion' !~ '^[0-9]{1,10}$'
      or (v_item->'personId' is not null and jsonb_typeof(v_item->'personId') is distinct from 'string')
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
revoke all on function public.queue_shared_payback_reviews(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.queue_shared_payback_reviews(uuid,jsonb) to service_role;

create or replace function public.reset_workspace() returns void language plpgsql security definer set search_path='' as $$
declare ws uuid; owner uuid := auth.uid();
begin
  if owner is null then raise exception 'Unauthorized' using errcode='42501'; end if;
  select id into ws from public.workspaces where owner_id=owner for update;
  if not found then raise exception 'Workspace unavailable' using errcode='P0002'; end if;
  perform set_config('moneo.planning_undo','true',true);
  perform set_config('moneo.link_edit','on',true);

  delete from public.agent_proposals where workspace_id=ws;
  delete from public.agent_tasks where workspace_id=ws;
  delete from public.agent_runs where workspace_id=ws;

  delete from public.saved_analyses where workspace_id=ws;
  delete from public.summary_runs where workspace_id=ws;
  delete from public.background_jobs where workspace_id=ws;
  delete from public.chat_requests where workspace_id=ws;
  delete from public.messages where workspace_id=ws;
  delete from public.conversations where workspace_id=ws;
  delete from public.dashboard_layouts where workspace_id=ws;

  delete from public.insight_dismissals where workspace_id=ws;
  delete from public.insight_preferences where workspace_id=ws;
  delete from public.financial_evidence_receipts where workspace_id=ws;
  delete from public.transaction_views where workspace_id=ws;
  delete from public.fx_rates where workspace_id=ws;
  delete from public.workspace_settings where workspace_id=ws;

  delete from public.transaction_link_fees where workspace_id=ws;
  delete from public.transaction_links where workspace_id=ws;
  delete from public.shared_payback_allocations where workspace_id=ws;
  delete from public.shared_payback_reviews where workspace_id=ws;
  delete from public.transaction_splits where workspace_id=ws;
  delete from public.transaction_split_sets where workspace_id=ws;
  delete from public.pending_hold_resolutions where workspace_id=ws;
  delete from public.correction_events where workspace_id=ws;
  delete from public.recurring_occurrence_settlements where workspace_id=ws;
  delete from public.recurring_series_transactions where workspace_id=ws;
  delete from public.recurring_series where workspace_id=ws;
  delete from public.manual_transaction_entries where workspace_id=ws;
  delete from public.money_metadata_events where workspace_id=ws;
  delete from public.organization_reviews where workspace_id=ws;
  delete from public.organization_rules where workspace_id=ws;
  delete from public.transaction_batches where workspace_id=ws;
  delete from public.scalable_value_history where workspace_id=ws;
  delete from public.wealth_events where workspace_id=ws;
  delete from public.wealth_items where workspace_id=ws;
  delete from public.transaction_sources where transaction_id in (select id from public.transactions where workspace_id=ws)
    or source_transaction_id in (select id from public.source_transactions where workspace_id=ws);
  delete from public.balance_snapshots where workspace_id=ws;
  update public.transactions set transfer_id=null, refund_of_id=null
    where workspace_id=ws and (transfer_id is not null or refund_of_id is not null);
  delete from public.transactions where workspace_id=ws;

  delete from public.bank_transaction_raw where workspace_id=ws;

  delete from public.bank_connection_accounts where workspace_id=ws;
  delete from public.bank_connections where workspace_id=ws;

  delete from public.source_transactions where workspace_id=ws;
  delete from public.import_control_events where workspace_id=ws;
  delete from public.import_staging where workspace_id=ws;
  delete from public.imports where workspace_id=ws;
  delete from public.data_sources where workspace_id=ws;

  delete from public.goal_reservation_events where workspace_id=ws;
  delete from public.goal_allocations where workspace_id=ws;
  delete from public.goal_events where workspace_id=ws;
  delete from public.goals where workspace_id=ws;
  delete from public.forecast_runs where workspace_id=ws;
  delete from public.scenario_overrides where workspace_id=ws;
  delete from public.scenario_events where workspace_id=ws;
  delete from public.scenarios where workspace_id=ws;
  delete from public.spending_plan_limits where workspace_id=ws;
  delete from public.spending_plans where workspace_id=ws;
  delete from public.financial_assumptions where workspace_id=ws;
  delete from public.planning_events where workspace_id=ws;
  delete from public.forecast_preference_events where workspace_id=ws;
  delete from public.forecast_preferences where workspace_id=ws;

  delete from public.expense_people where workspace_id=ws;
  delete from public.merchants where workspace_id=ws;
  delete from public.categories where workspace_id=ws;
  delete from public.accounts where workspace_id=ws;
  delete from public.workspaces where id=ws;
  insert into public.workspaces(owner_id) values(owner);
end;
$$;
