-- Money arrives: which Moneo account a bank account is, what each incoming payment means,
-- and own transfers that link in the background.

-- 1. A bank account points at its Moneo account by id, so renaming either changes nothing.
alter table public.bank_connection_accounts
  add column account_id uuid references public.accounts(id) on delete set null,
  add column asks_account_id uuid references public.accounts(id) on delete set null,
  add column asks_matches integer check (asks_matches > 0);
create index bank_connection_accounts_account on public.bank_connection_accounts(account_id) where account_id is not null;
update public.bank_connection_accounts b set account_id = (
  select a.id from public.accounts a where a.workspace_id = b.workspace_id and a.name = b.account_name and a.currency_code = b.currency_code order by a.created_at limit 1);

create function public.settle_bank_account(p_connection_id uuid, p_provider_account_uid text, p_account_id uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare bank public.bank_connection_accounts%rowtype; target uuid := p_account_id; wanted text; suffix integer := 1; own_iban text;
begin
  select * into bank from public.bank_connection_accounts where connection_id = p_connection_id and provider_account_uid = p_provider_account_uid
    and public.can_link_workspace(workspace_id) for update;
  if not found then raise exception 'Bank account not found' using errcode = 'P0002'; end if;
  if bank.account_id is not null then return bank.account_id; end if;
  if target is null then
    wanted := bank.account_name;
    while exists (select 1 from public.accounts where workspace_id = bank.workspace_id and name = wanted and currency_code = bank.currency_code) loop
      suffix := suffix + 1;
      wanted := left(bank.account_name, 95) || ' ' || suffix;
    end loop;
    insert into public.accounts(workspace_id, name, currency_code) values (bank.workspace_id, wanted, bank.currency_code) returning id into target;
  elsif not exists (select 1 from public.accounts where id = target and workspace_id = bank.workspace_id and currency_code = bank.currency_code and archived_at is null) then
    raise exception 'That account is not available' using errcode = '22023';
  end if;
  update public.bank_connection_accounts set account_id = target, asks_account_id = null, asks_matches = null
    where connection_id = p_connection_id and provider_account_uid = p_provider_account_uid;
  own_iban := upper(replace(bank.iban, ' ', ''));
  update public.own_account_identifiers set account_id = target where workspace_id = bank.workspace_id and iban = own_iban and account_id is null;
  perform public.know_own_iban(bank.workspace_id, own_iban);
  return target;
end $$;

-- An IBAN that turns out to be the owner's stops being a company or a friend.
create function public.know_own_iban(p_workspace_id uuid, p_iban text) returns void
language sql security definer set search_path = '' as $$
  update public.organize_identities i set kind = 'own_account', person_id = null, updated_at = now()
  from public.organize_identity_aliases a
  where p_iban is not null and a.workspace_id = p_workspace_id and a.alias_type = 'iban' and a.value = p_iban and i.id = a.identity_id and i.kind not in ('own_account', 'internal');
$$;
create function public.own_identifier_known() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.know_own_iban(new.workspace_id, new.iban);
  return null;
end $$;
create trigger own_account_identifiers_known after insert on public.own_account_identifiers for each row execute function public.own_identifier_known();

drop function public.record_bank_balance(uuid, text, text, bigint, timestamptz, text);
create function public.record_bank_balance(p_connection_id uuid, p_provider_account_uid text, p_amount_minor bigint, p_as_of timestamptz, p_balance_type text) returns void
language plpgsql security definer set search_path = '' as $$
declare bank public.bank_connection_accounts%rowtype; zone text;
begin
  if p_amount_minor is null or p_as_of is null or p_balance_type is null then raise exception 'Invalid bank balance' using errcode = '22023'; end if;
  select * into bank from public.bank_connection_accounts where connection_id = p_connection_id and provider_account_uid = p_provider_account_uid for update;
  if not found or bank.account_id is null then raise exception 'Bank account not found' using errcode = 'P0002'; end if;
  zone := public.workspace_time_zone(bank.workspace_id);
  -- The same amount again on the same day says nothing new.
  if exists (select 1 from public.balance_snapshots where account_id = bank.account_id and balance_type = p_balance_type and amount_minor = p_amount_minor and undone_at is null
    and (as_of at time zone zone)::date = (p_as_of at time zone zone)::date) then return; end if;
  insert into public.balance_snapshots(workspace_id, account_id, amount_minor, currency_code, as_of, provenance, boundary_kind, balance_type)
    values (bank.workspace_id, bank.account_id, p_amount_minor, bank.currency_code, p_as_of, 'bank:' || p_balance_type, 'date_only', p_balance_type);
end $$;

create or replace function public.mark_own_iban_transfer_label(p_workspace_id uuid, p_iban text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select coalesce(a.name, o.label) from public.own_account_identifiers o left join public.accounts a on a.id = o.account_id where o.workspace_id = p_workspace_id and o.iban = p_iban limit 1),
    (select coalesce(a.name, b.account_name) from public.bank_connection_accounts b left join public.accounts a on a.id = b.account_id where b.workspace_id = p_workspace_id and upper(replace(b.iban, ' ', '')) = p_iban limit 1));
$$;

-- 2. The background worker links transfers again, and a leg marked before its other bank was connected gets its other side.
alter table public.transaction_links add column automatic boolean not null default false;
CREATE OR REPLACE FUNCTION public.link_transactions(p_operation text, p_primary_id uuid, p_expected_version integer, p_other_id uuid, p_other_version integer, p_fx_rate_id uuid, p_fees jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.transactions%rowtype; b public.transactions%rowtype; rate public.fx_rates%rowtype; prior public.transaction_links%rowtype; fee jsonb; normalized jsonb:='[]'; fee_id uuid; fee_amount bigint; fee_category uuid; principal_a numeric; principal_b numeric; equivalent numeric; refunded numeric; evidence jsonb; input jsonb; before_rows jsonb; after_rows jsonb; link uuid:=gen_random_uuid(); changes public.transactions%rowtype; reference numeric; moved numeric; actor uuid;
begin
  if auth.uid() is null and (select auth.jwt()->>'role') is distinct from 'service_role' then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_operation is null or p_operation not in ('transfer','refund') or p_primary_id is null or p_other_id is null or p_primary_id=p_other_id or p_request_id is null
    or p_expected_version is null or p_expected_version<0 or p_other_version is null or p_other_version<0 or p_fees is null or jsonb_typeof(p_fees)<>'array' or jsonb_array_length(p_fees)>2
    then raise exception 'Invalid verified link input' using errcode='22023'; end if;
  perform 1 from public.transactions where id in(p_primary_id,p_other_id) and public.can_link_workspace(workspace_id) order by id for update;
  select * into a from public.transactions where id=p_primary_id and public.can_link_workspace(workspace_id);
  if not found then raise exception 'Transaction not found' using errcode='P0002'; end if;
  actor:=public.link_actor(a.workspace_id);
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
    or (p_operation='refund' and (a.kind not in ('ordinary','refund') or b.kind<>'ordinary'))
    or (p_operation='transfer' and (a.kind not in ('ordinary','transfer') or b.kind not in ('ordinary','transfer')))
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
    if a.account_id=b.account_id or sign(a.amount_minor)=sign(b.amount_minor) or a.amount_minor=0 or b.amount_minor=0
      or exists(select 1 from public.transactions where refund_of_id in(a.id,b.id) or transfer_id in(a.id,b.id)) then raise exception 'Opposite unlinked account postings required' using errcode='22023'; end if;
    principal_a:=abs(a.amount_minor::numeric); principal_b:=abs(b.amount_minor::numeric);
    for fee in select value from jsonb_array_elements(normalized) loop
      if fee->>'treatment'='included' then
        if fee->>'transaction_id'=a.id::text then principal_a:=principal_a+sign(a.amount_minor)*(fee->>'fee_minor')::numeric;
        else principal_b:=principal_b+sign(b.amount_minor)*(fee->>'fee_minor')::numeric; end if;
      end if;
    end loop;
    if p_fx_rate_id is null and a.currency_code<>b.currency_code and principal_a>0 and principal_b>0 then
      evidence:=jsonb_build_object('source','amounts','from_currency',a.currency_code,'to_currency',b.currency_code,'from_minor',principal_a::text,'to_minor',principal_b::text);
      reference:=public.rate_in_force(a.workspace_id,a.currency_code,b.currency_code,greatest(a.posted_on,b.posted_on));
      moved:=principal_b*power(10::numeric,public.currency_minor_digits(a.currency_code))/(principal_a*power(10::numeric,public.currency_minor_digits(b.currency_code)));
      if reference is not null and moved/reference not between 0.85 and 1.15 then raise exception 'These amounts are too far apart for that day''s exchange rate' using errcode='22023'; end if;
    elsif principal_a<=0 or principal_b<=0 or public.link_fx_minor(principal_a,a.currency_code,b.currency_code,rate)<>principal_b then raise exception 'Transfer principals do not match exact dated evidence' using errcode='22023'; end if;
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
  insert into public.transaction_links(id,workspace_id,primary_transaction_id,counterpart_transaction_id,operation,request_id,input,before_rows,after_rows,fx_evidence,original_equivalent_minor,actor_id,automatic)
    values(link,a.workspace_id,a.id,b.id,p_operation,p_request_id,input,before_rows,after_rows,evidence,equivalent::bigint,actor,auth.uid() is null);
  for fee in select value from jsonb_array_elements(normalized) loop
    insert into public.transaction_link_fees(workspace_id,link_id,transaction_id,fee_minor,treatment,category_id,note) values(a.workspace_id,link,(fee->>'transaction_id')::uuid,(fee->>'fee_minor')::bigint,fee->>'treatment',(fee->>'category_id')::uuid,fee->>'note');
  end loop;
  for changes in select * from public.transactions where id=a.id or (p_operation='transfer' and id=b.id) loop
    insert into public.correction_events(workspace_id,transaction_id,actor_id,before,after) values(a.workspace_id,changes.id,actor,
      case when changes.id=a.id then public.link_money_snapshot(a) else public.link_money_snapshot(b) end,public.link_money_snapshot(changes)||jsonb_build_object('operation','verified_link','link_id',link));
  end loop;
  perform set_config('moneo.link_edit','off',true);
  return jsonb_build_object('linkId',link,'undone',false);
end;
$function$;

grant execute on function public.link_transactions(text,uuid,integer,uuid,integer,uuid,jsonb,uuid) to service_role;

-- 3. Undoing an import takes back what Moneo linked by itself; only the owner's own changes hold it.
create function public.automatically_linked(p_transaction_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.transaction_links l where l.automatic and l.undone_at is null
    and (l.primary_transaction_id = p_transaction_id or (l.operation = 'transfer' and l.counterpart_transaction_id = p_transaction_id)));
$$;
create function public.rederived_event(e public.correction_events) returns boolean
language sql stable security definer set search_path = '' as $$
  select e.after->>'operation' = 'own_account_transfer'
    or exists (select 1 from public.transaction_links l where l.automatic and l.id::text = e.after->>'link_id');
$$;
create function public.undo_automatic_marks(p_import_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare ids uuid[]; link public.transaction_links%rowtype; prior jsonb;
begin
  select coalesce(array_agg(ts.transaction_id), '{}') into ids from public.transaction_sources ts
    join public.source_transactions st on st.id = ts.source_transaction_id
    where st.import_id = p_import_id and st.status in ('new', 'accepted') and public.owns_workspace(st.workspace_id);
  perform set_config('moneo.link_edit', 'on', true);
  for link in select * from public.transaction_links l where l.automatic and (l.primary_transaction_id = any (ids) or l.counterpart_transaction_id = any (ids)) for update loop
    if link.undone_at is null then
      for prior in select value from jsonb_array_elements(link.before_rows) loop
        update public.transactions set kind = prior->>'kind', transfer_id = (prior->>'transfer_id')::uuid, refund_of_id = (prior->>'refund_of_id')::uuid,
          review_reasons = array(select jsonb_array_elements_text(prior->'review_reasons')), version = version + 1 where id = (prior->>'id')::uuid;
      end loop;
      update public.correction_events set undone = true where after->>'link_id' = link.id::text;
    end if;
    delete from public.correction_events where after->>'link_id' = link.id::text and transaction_id = any (ids);
    delete from public.transaction_link_fees where link_id = link.id;
    delete from public.transaction_links where id = link.id;
  end loop;
  delete from public.correction_events where transaction_id = any (ids) and after->>'operation' = 'own_account_transfer';
  perform set_config('moneo.link_edit', 'off', true);
end $$;
CREATE OR REPLACE FUNCTION public.preview_import_undo(p_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  import_row public.imports%rowtype;
  txn_ids uuid[] := '{}';
  deletable_txn integer := 0;
  deletable_bal integer := 0;
  blockers text[] := '{}';
  corrected integer := 0;
  recurring integer := 0;
  linked integer := 0;
  referenced integer := 0;
  shared integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select * into import_row from public.imports
  where id = p_import_id and public.owns_workspace(workspace_id);
  if not found then
    raise exception 'Import not found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(ts.transaction_id), '{}'::uuid[]) into txn_ids
  from public.transaction_sources ts
  join public.source_transactions st on st.id = ts.source_transaction_id
  where st.import_id = p_import_id
    and st.workspace_id = import_row.workspace_id
    and st.status in ('new', 'accepted');
  deletable_txn := coalesce(array_length(txn_ids, 1), 0);

  select count(*)::integer into deletable_bal from public.balance_snapshots
  where workspace_id = import_row.workspace_id
    and provenance like 'import:' || p_import_id::text || ':%';

  if import_row.status = 'undone' then
    blockers := blockers || 'Import is already undone';
  elsif import_row.status in ('queued', 'running', 'pending') then
    blockers := blockers || 'Import is still processing';
  elsif import_row.status <> 'completed' then
    blockers := blockers || 'Only completed imports can be undone';
  end if;

  if import_row.review_rows > 0 then
    blockers := blockers || format('%s rows still need review; resolve or reject them first', import_row.review_rows);
  end if;

  if deletable_txn > 0 then
    select count(*)::integer into corrected from public.correction_events e
    where e.transaction_id = any (txn_ids) and not public.rederived_event(e);
    if corrected > 0 then
      blockers := blockers || format('%s transactions have corrections and cannot be undone safely', corrected);
    end if;

    select count(*)::integer into recurring from public.recurring_series_transactions
    where transaction_id = any (txn_ids);
    if recurring > 0 then
      blockers := blockers || format('%s transactions are used as recurring evidence', recurring);
    end if;

    select count(*)::integer into linked from public.transactions
    where id = any (txn_ids) and (transfer_id is not null or refund_of_id is not null) and not public.automatically_linked(id);
    if linked > 0 then
      blockers := blockers || format('%s transactions are linked as transfers or refunds', linked);
    end if;

    select count(*)::integer into referenced from public.transactions
    where (refund_of_id = any (txn_ids) or transfer_id = any (txn_ids)) and not public.automatically_linked(id);
    if referenced > 0 then
      blockers := blockers || format('%s other transactions reference these transactions', referenced);
    end if;

    select count(*)::integer into shared from (
      select ts.transaction_id from public.transaction_sources ts
      join public.source_transactions st on st.id = ts.source_transaction_id
      left join public.imports i on i.id = st.import_id
      where ts.transaction_id = any (txn_ids) and i.status is distinct from 'undone'
      group by ts.transaction_id having count(*) > 1
    ) s;
    if shared > 0 then
      blockers := blockers || format('%s transactions are also referenced by another import', shared);
    end if;
  end if;

  if exists(select 1 from public.pending_hold_resolutions where undone_at is null and (pending_transaction_id=any(txn_ids) or posted_transaction_id=any(txn_ids))) then
    blockers:=array_append(blockers,'Undo pending hold resolutions before undoing this import');
  end if;
  return jsonb_build_object(
    'import_id', import_row.id,
    'filename', import_row.filename,
    'status', import_row.status,
    'total_rows', import_row.total_rows,
    'new_rows', import_row.new_rows,
    'matched_rows', import_row.matched_rows,
    'review_rows', import_row.review_rows,
    'rejected_rows', import_row.rejected_rows,
    'deletable_transactions', deletable_txn,
    'deletable_balances', deletable_bal,
    'blockers', to_jsonb(blockers),
    'safe', (array_length(blockers, 1) is null)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.undo_import(p_import_id uuid, p_expected_transactions integer, p_expected_balances integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare imported public.imports%rowtype; locked_ids uuid[]; current_ids uuid[];
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into imported from public.imports where id=p_import_id and public.owns_workspace(workspace_id);
  if not found then raise exception 'Import not found' using errcode='P0002'; end if;
  select coalesce(array_agg(distinct l.transaction_id order by l.transaction_id),'{}'::uuid[]) into locked_ids
    from public.transaction_sources l join public.source_transactions s on s.id=l.source_transaction_id
    where s.import_id=p_import_id and s.workspace_id=imported.workspace_id;
  perform t.id from public.transactions t where t.id=any(locked_ids) and t.workspace_id=imported.workspace_id order by t.id for update;
  select * into imported from public.imports where id=p_import_id and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Import not found' using errcode='P0002'; end if;
  select coalesce(array_agg(distinct l.transaction_id order by l.transaction_id),'{}'::uuid[]) into current_ids
    from public.transaction_sources l join public.source_transactions s on s.id=l.source_transaction_id
    where s.import_id=p_import_id and s.workspace_id=imported.workspace_id;
  if current_ids is distinct from locked_ids then raise exception 'Import changed; refresh the preview and confirm again' using errcode='PT409'; end if;
  perform public.undo_automatic_marks(p_import_id);
  return public.undo_import_before_control(p_import_id,p_expected_transactions,p_expected_balances);
end;
$function$;

-- 4. What an incoming payment means. Null keeps the kind: money in is earned, money out is spent.
alter table public.transactions
  add column meaning text check (meaning in ('earned', 'back', 'neither', 'unsure')),
  add column meaning_by text check (meaning_by in ('system', 'ai', 'owner')),
  add constraint transactions_meaning_by check ((meaning is null) = (meaning_by is null));
create index transactions_unsure on public.transactions(workspace_id) where meaning = 'unsure';
alter table public.organize_memory add column incoming text check (incoming in ('earned', 'back', 'neither'));

create function public.link_money_snapshot_fields() returns text[] language sql immutable set search_path = '' as $$ select array['meaning', 'meaning_by', 'identity_id'] $$;
create or replace function public.link_money_snapshot(p public.transactions) returns jsonb
language sql immutable set search_path = '' as $$
  select (to_jsonb(p) - public.link_money_snapshot_fields()) || jsonb_build_object('amount_minor', p.amount_minor::text)
$$;

-- Moneo's own reading: worked out again from the evidence whenever that changes, rather than undone. AI fills in what the evidence leaves open; the owner's word stays.
create function public.derive_payment_meanings(p_workspace_id uuid, p_items jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  if not public.can_link_workspace(p_workspace_id) then raise exception 'Workspace not found' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 1000 then raise exception 'Invalid meanings' using errcode = '22023'; end if;
  update public.transactions t set meaning = item.meaning, meaning_by = case when item.meaning is null then null else coalesce(item.by, 'system') end
    from jsonb_to_recordset(p_items) as item(id uuid, meaning text, by text)
    where t.id = item.id and t.workspace_id = p_workspace_id and t.meaning_by is distinct from 'owner'
      and (t.meaning_by is distinct from 'ai' or item.meaning is distinct from 'unsure') and (t.meaning, t.meaning_by) is distinct from (item.meaning, case when item.meaning is null then null else coalesce(item.by, 'system') end);
  get diagnostics changed = row_count;
  return changed;
end $$;

create function public.set_payment_meaning(p_transaction_id uuid, p_expected_version integer, p_meaning text) returns public.transactions
language plpgsql security definer set search_path = '' as $$
declare old_row public.transactions%rowtype; new_row public.transactions%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_meaning is null or p_meaning not in ('earned', 'back', 'neither') then raise exception 'Choose what this payment is' using errcode = '22023'; end if;
  select * into old_row from public.transactions where id = p_transaction_id and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Transaction not found' using errcode = 'P0002'; end if;
  if old_row.version is distinct from p_expected_version then raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409'; end if;
  if old_row.kind <> 'ordinary' then raise exception 'Undo the link on this payment first' using errcode = '22023'; end if;
  if old_row.amount_minor < 0 and p_meaning <> 'neither' then raise exception 'Money out can only be left out of spending' using errcode = '22023'; end if;
  update public.transactions set meaning = p_meaning, meaning_by = 'owner', version = version + 1 where id = old_row.id returning * into new_row;
  insert into public.correction_events(workspace_id, transaction_id, actor_id, before, after) values (old_row.workspace_id, old_row.id, auth.uid(),
    jsonb_build_object('category_id', old_row.category_id, 'note', old_row.note, 'meaning', old_row.meaning, 'meaning_by', old_row.meaning_by, 'version', old_row.version),
    jsonb_build_object('category_id', new_row.category_id, 'note', new_row.note, 'meaning', new_row.meaning, 'meaning_by', new_row.meaning_by, 'version', new_row.version, 'operation', 'meaning'));
  return new_row;
end $$;

-- "Money from Anna is always …": one answer for every payment from her, with one undo.
create table public.payee_answers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  identity_id uuid not null references public.organize_identities(id) on delete cascade,
  incoming text not null check (incoming in ('earned', 'back', 'neither')),
  before text check (before in ('earned', 'back', 'neither')),
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index payee_answers_workspace on public.payee_answers(workspace_id, created_at desc);
create index payee_answers_identity on public.payee_answers(identity_id);
alter table public.payee_answers enable row level security;
create policy payee_answers_owned on public.payee_answers for select to authenticated using (public.owns_workspace(workspace_id));
grant select on public.payee_answers to authenticated;
grant all on public.payee_answers to service_role;

create function public.answer_payee(p_identity uuid, p_incoming text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare ident public.organize_identities%rowtype; prior text; answer uuid;
begin
  select * into ident from public.organize_identities where id = p_identity and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Payee not found' using errcode = 'P0002'; end if;
  select incoming into prior from public.organize_memory where workspace_id = ident.workspace_id and identity_id = ident.id;
  insert into public.organize_memory(workspace_id, identity_id, incoming, source, confirmed_at) values (ident.workspace_id, ident.id, p_incoming, 'owner', now())
    on conflict (workspace_id, identity_id) do update set incoming = excluded.incoming, source = 'owner', confirmed_at = now(), updated_at = now();
  insert into public.payee_answers(workspace_id, identity_id, incoming, before) values (ident.workspace_id, ident.id, p_incoming, prior) returning id into answer;
  return answer;
end $$;

create function public.undo_payee_answer(p_answer uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare answer public.payee_answers%rowtype;
begin
  select * into answer from public.payee_answers where id = p_answer and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Answer not found' using errcode = 'P0002'; end if;
  if answer.undone_at is not null then return; end if;
  if exists (select 1 from public.payee_answers where identity_id = answer.identity_id and undone_at is null and created_at > answer.created_at) then
    raise exception 'Undo your newer answer first' using errcode = 'PT409'; end if;
  update public.payee_answers set undone_at = now() where id = answer.id;
  update public.organize_memory set incoming = answer.before, updated_at = now() where workspace_id = answer.workspace_id and identity_id = answer.identity_id;
  delete from public.organize_memory where workspace_id = answer.workspace_id and identity_id = answer.identity_id
    and incoming is null and category_id is null and merchant_id is null and purpose is null and suppressed = '[]'::jsonb;
end $$;

CREATE OR REPLACE FUNCTION public.undo_transaction_correction(p_event_id uuid, p_expected_version integer)
 RETURNS public.transactions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  event_row public.correction_events%rowtype;
  old_row public.transactions%rowtype;
  new_row public.transactions%rowtype;
  actor uuid := auth.uid();
  transfer_related boolean;
  removed_link uuid;
  restored_link uuid;
  counterpart public.transactions%rowtype;
  repaired public.transactions%rowtype;
  inbound_refunds integer;
begin
  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select * into event_row from public.correction_events
  where id = p_event_id and public.owns_workspace(workspace_id);
  if not found then
    raise exception 'Correction not found' using errcode = 'P0002';
  end if;

  select * into old_row from public.transactions
  where id = event_row.transaction_id and workspace_id = event_row.workspace_id
  for update;
  if old_row.version is distinct from p_expected_version then
    raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409';
  end if;

  select * into event_row from public.correction_events
  where id = p_event_id and not undone and not exists (
    select 1 from public.correction_events newer
    where newer.transaction_id = correction_events.transaction_id
      and not newer.undone
      and (newer.after->>'version')::integer > (correction_events.after->>'version')::integer
  );
  if not found then
    raise exception 'Only the latest correction can be undone' using errcode = 'PT409';
  end if;
  if old_row.category_id is distinct from (event_row.after->>'category_id')::uuid
     or old_row.note is distinct from event_row.after->>'note' then
    raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409';
  end if;
  if (event_row.after ? 'kind') and old_row.kind is distinct from (event_row.after->>'kind') then
    raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409';
  end if;
  if (event_row.after ? 'transfer_id')
     and old_row.transfer_id is distinct from (event_row.after->>'transfer_id')::uuid then
    raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409';
  end if;
  if (event_row.after ? 'refund_of_id')
     and old_row.refund_of_id is distinct from (event_row.after->>'refund_of_id')::uuid then
    raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409';
  end if;

  update public.transactions
  set category_id = (event_row.before->>'category_id')::uuid,
      note = event_row.before->>'note',
      kind = case when event_row.before ? 'kind' then (event_row.before->>'kind') else kind end,
      transfer_id = case when event_row.before ? 'transfer_id'
        then (event_row.before->>'transfer_id')::uuid else transfer_id end,
      refund_of_id = case when event_row.before ? 'refund_of_id'
        then (event_row.before->>'refund_of_id')::uuid else refund_of_id end,
      meaning = case when event_row.before ? 'meaning' then event_row.before->>'meaning' else meaning end,
      meaning_by = case when event_row.before ? 'meaning_by' then event_row.before->>'meaning_by' else meaning_by end,
      version = version + 1
  where id = old_row.id
  returning * into new_row;
  update public.correction_events set undone = true where id = p_event_id;

  transfer_related := (event_row.before ? 'transfer_id') or (event_row.after ? 'transfer_id')
    or (event_row.before->>'kind' = 'transfer') or (event_row.after->>'kind' = 'transfer');
  if not transfer_related then
    return new_row;
  end if;

  removed_link := case when event_row.after ? 'transfer_id'
    then (event_row.after->>'transfer_id')::uuid else null end;
  restored_link := new_row.transfer_id;

  -- Undoing a mark/clear removed a link: clear the stale back-pointer.
  if removed_link is not null and removed_link is distinct from restored_link then
    select * into counterpart from public.transactions
    where id = removed_link and workspace_id = new_row.workspace_id for update;
    if counterpart.id is not null and counterpart.transfer_id = new_row.id then
      update public.transactions set kind = 'ordinary', transfer_id = null, version = version + 1
      where id = counterpart.id returning * into repaired;
      insert into public.correction_events (workspace_id, transaction_id, actor_id, before, after)
      values (counterpart.workspace_id, counterpart.id, actor,
        jsonb_build_object('category_id', counterpart.category_id, 'note', counterpart.note,
          'kind', counterpart.kind, 'transfer_id', counterpart.transfer_id,
          'refund_of_id', counterpart.refund_of_id, 'version', counterpart.version),
        jsonb_build_object('category_id', repaired.category_id, 'note', repaired.note,
          'kind', repaired.kind, 'transfer_id', repaired.transfer_id,
          'refund_of_id', repaired.refund_of_id, 'version', repaired.version));
    end if;
  end if;

  -- Undoing a clear restored a link: restore the back-pointer when possible.
  if restored_link is not null then
    select * into counterpart from public.transactions
    where id = restored_link and workspace_id = new_row.workspace_id for update;
    if counterpart.id is null then
      raise exception 'Transfer counterpart is gone; clear and re-link manually' using errcode = 'P0002';
    end if;
    if counterpart.transfer_id is distinct from new_row.id then
      if counterpart.transfer_id is not null
         or counterpart.kind <> 'ordinary'
         or counterpart.refund_of_id is not null
         or new_row.refund_of_id is not null
         or counterpart.workspace_id <> new_row.workspace_id
         or counterpart.account_id = new_row.account_id
         or counterpart.currency_code <> new_row.currency_code
         or counterpart.amount_minor <> -new_row.amount_minor then
        -- Roll the primary restore back instead of leaving a one-sided link.
        raise exception 'Counterpart changed; clear and re-link manually' using errcode = 'PT409';
      end if;
      select count(*) into inbound_refunds from public.transactions
      where refund_of_id in (new_row.id, counterpart.id)
        and workspace_id = new_row.workspace_id;
      if inbound_refunds > 0 then
        raise exception 'Counterpart changed; clear and re-link manually' using errcode = 'PT409';
      end if;
      update public.transactions set kind = 'transfer', transfer_id = new_row.id, version = version + 1
      where id = counterpart.id returning * into repaired;
      insert into public.correction_events (workspace_id, transaction_id, actor_id, before, after)
      values (counterpart.workspace_id, counterpart.id, actor,
        jsonb_build_object('category_id', counterpart.category_id, 'note', counterpart.note,
          'kind', counterpart.kind, 'transfer_id', counterpart.transfer_id,
          'refund_of_id', counterpart.refund_of_id, 'version', counterpart.version),
        jsonb_build_object('category_id', repaired.category_id, 'note', repaired.note,
          'kind', repaired.kind, 'transfer_id', repaired.transfer_id,
          'refund_of_id', repaired.refund_of_id, 'version', repaired.version));
    end if;
  end if;

  return new_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_organize_identities(p_workspace uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item jsonb; alias jsonb; found_identity uuid; tx public.transactions%rowtype; resolved integer:=0; created integer:=0;
begin
  if p_workspace is null or not exists(select 1 from public.workspaces where id=p_workspace) then raise exception 'Workspace not found' using errcode='P0002'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 500 then raise exception 'Invalid identities' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item)<>'object' or item-array['transaction_id','kind','display_name','aliases']<>'{}'::jsonb
      or jsonb_typeof(item->'transaction_id') is distinct from 'string'
      or coalesce(item->>'kind','') not in ('merchant','person','processor','own_account','internal')
      or jsonb_typeof(item->'display_name') is distinct from 'string' or char_length(btrim(item->>'display_name')) not between 1 and 200
      or jsonb_typeof(item->'aliases') is distinct from 'array' or jsonb_array_length(item->'aliases') not between 1 and 10
      or exists(select 1 from jsonb_array_elements(item->'aliases') a where jsonb_typeof(a)<>'object' or a-array['type','value']<>'{}'::jsonb
        or coalesce(a->>'type','') not in ('creditor_id','iban','card_merchant','counterparty_name','description_key')
        or jsonb_typeof(a->'value') is distinct from 'string' or char_length(a->>'value') not between 1 and 1000)
      then raise exception 'Invalid identity item' using errcode='22023'; end if;
  end loop;
  -- One resolver at a time per workspace, so two syncs never make two identities for one alias.
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||':organize-identity',0));
  for item in select value from jsonb_array_elements(p_items) loop
    select * into tx from public.transactions where id=(item->>'transaction_id')::uuid and workspace_id=p_workspace;
    if not found then continue; end if;
    if tx.identity_id is not null then
      insert into public.organize_identity_aliases(workspace_id,identity_id,alias_type,value)
        select p_workspace,tx.identity_id,a->>'type',a->>'value' from jsonb_array_elements(item->'aliases') a
        where a->>'type' in ('iban','creditor_id') and exists(select 1 from public.organize_identities i where i.id=tx.identity_id and i.kind=item->>'kind') on conflict do nothing;
      continue;
    end if;
    found_identity := null;
    for alias in select value from jsonb_array_elements(item->'aliases') loop
      select identity_id into found_identity from public.organize_identity_aliases where workspace_id=p_workspace and alias_type=alias->>'type' and value=alias->>'value';
      exit when found_identity is not null;
    end loop;
    if found_identity is null then
      insert into public.organize_identities(workspace_id,kind,display_name) values(p_workspace,item->>'kind',btrim(item->>'display_name')) returning id into found_identity;
      created := created+1;
    end if;
    insert into public.organize_identity_aliases(workspace_id,identity_id,alias_type,value)
      select p_workspace,found_identity,a->>'type',a->>'value' from jsonb_array_elements(item->'aliases') a on conflict do nothing;
    update public.transactions set identity_id=found_identity where id=tx.id;
    resolved := resolved+1;
  end loop;
  return jsonb_build_object('resolved',resolved,'created',created);
end;
$function$;

-- 5. How a payment counts.
create function public.reporting_kind(p_kind text, p_amount bigint, p_meaning text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case when p_kind <> 'ordinary' then p_kind when p_meaning in ('neither', 'unsure') then 'transfer' when p_meaning = 'back' and p_amount > 0 then 'refund' else p_kind end
$$;

revoke all on function public.record_bank_balance(uuid, text, bigint, timestamptz, text), public.know_own_iban(uuid, text), public.own_identifier_known(), public.undo_automatic_marks(uuid),
  public.automatically_linked(uuid), public.rederived_event(public.correction_events) from public, anon, authenticated;
grant execute on function public.record_bank_balance(uuid, text, bigint, timestamptz, text) to service_role;
revoke all on function public.settle_bank_account(uuid, text, uuid), public.derive_payment_meanings(uuid, jsonb), public.set_payment_meaning(uuid, integer, text), public.answer_payee(uuid, text),
  public.undo_payee_answer(uuid) from public, anon;
grant execute on function public.settle_bank_account(uuid, text, uuid), public.derive_payment_meanings(uuid, jsonb) to authenticated, service_role;
grant execute on function public.set_payment_meaning(uuid, integer, text), public.answer_payee(uuid, text), public.undo_payee_answer(uuid) to authenticated;
