-- 1. A payment left out of spending can be counted again, whatever was edited since.
create or replace function public.set_payment_meaning(p_transaction_id uuid, p_expected_version integer, p_meaning text) returns public.transactions
language plpgsql security definer set search_path = '' as $$
declare old_row public.transactions%rowtype; new_row public.transactions%rowtype; chosen text := nullif(p_meaning, 'spent');
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_meaning is null or p_meaning not in ('earned', 'back', 'neither', 'spent') then raise exception 'Choose what this payment is' using errcode = '22023'; end if;
  select * into old_row from public.transactions where id = p_transaction_id and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Transaction not found' using errcode = 'P0002'; end if;
  if old_row.version is distinct from p_expected_version then raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409'; end if;
  if old_row.kind <> 'ordinary' then raise exception 'Undo the link on this payment first' using errcode = '22023'; end if;
  if (old_row.amount_minor < 0) <> (p_meaning = 'spent') and p_meaning <> 'neither' then
    raise exception 'Money out is spending or left out; money in is earned, back or left out' using errcode = '22023';
  end if;
  update public.transactions set meaning = chosen, meaning_by = case when chosen is not null then 'owner' end, version = version + 1 where id = old_row.id returning * into new_row;
  insert into public.correction_events(workspace_id, transaction_id, actor_id, before, after) values (old_row.workspace_id, old_row.id, auth.uid(),
    jsonb_build_object('category_id', old_row.category_id, 'note', old_row.note, 'meaning', old_row.meaning, 'meaning_by', old_row.meaning_by, 'version', old_row.version),
    jsonb_build_object('category_id', new_row.category_id, 'note', new_row.note, 'meaning', new_row.meaning, 'meaning_by', new_row.meaning_by, 'version', new_row.version, 'operation', 'meaning'));
  return new_row;
end $$;

-- 2. Undoing an import also takes back the accounts it made, unless anything else uses them by now.
create function public.forget_unused_account(p_account_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare used boolean; reference record;
begin
  perform id from public.accounts where id = p_account_id for update;
  used := exists (select 1 from public.money_metadata_events where entity_id = p_account_id)
    or exists (select 1 from public.imports i join public.accounts a on a.workspace_id = i.workspace_id where a.id = p_account_id and i.status <> 'undone'
      and p_account_id::text in (select value from jsonb_each_text(i.route_accounts)));
  for reference in select c.conrelid::regclass as source, a.attname as name from pg_catalog.pg_constraint c
    join lateral unnest(c.conkey, c.confkey) as pair(own, theirs) on true
    join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = pair.own
    join pg_catalog.pg_attribute t on t.attrelid = c.confrelid and t.attnum = pair.theirs and t.attname = 'id'
    where c.contype = 'f' and c.confrelid = 'public.accounts'::regclass
      and c.conrelid not in ('public.data_sources'::regclass, 'public.own_account_identifiers'::regclass) loop
    exit when used;
    execute format('select exists (select 1 from %s where %I = $1)', reference.source, reference.name) into used using p_account_id;
  end loop;
  if used then return; end if;
  update public.imports set source_id = null where source_id in (select id from public.data_sources where account_id = p_account_id);
  delete from public.data_sources where account_id = p_account_id;
  delete from public.own_account_identifiers i using public.accounts a where a.id = p_account_id and i.account_id = a.id and i.created_at >= a.created_at;
  update public.own_account_identifiers set account_id = null where account_id = p_account_id;
  delete from public.accounts where id = p_account_id;
end $$;
revoke all on function public.forget_unused_account(uuid) from public, anon, authenticated, service_role;

alter function public.undo_import(uuid, integer, integer) rename to undo_import_before_accounts;
revoke all on function public.undo_import_before_accounts(uuid, integer, integer) from public, anon, authenticated, service_role;
create function public.undo_import(p_import_id uuid, p_expected_transactions integer, p_expected_balances integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb := public.undo_import_before_accounts(p_import_id, p_expected_transactions, p_expected_balances);
begin
  perform public.forget_unused_account(a.id) from public.imports i join public.accounts a on a.workspace_id = i.workspace_id and a.created_at >= i.created_at
    where i.id = p_import_id and a.id::text in (select value from jsonb_each_text(i.route_accounts));
  return result;
end $$;
revoke all on function public.undo_import(uuid, integer, integer) from public, anon;
grant execute on function public.undo_import(uuid, integer, integer) to authenticated;

-- 3. An account renamed before the upgrade is still the one its bank filled.
update public.bank_connection_accounts b set account_id = (
  select t.account_id from public.imports i
    join public.source_transactions s on s.import_id = i.id
    join public.transaction_sources l on l.source_transaction_id = s.id
    join public.transactions t on t.id = l.transaction_id
    join public.accounts a on a.id = t.account_id and a.currency_code = b.currency_code and a.archived_at is null
  where i.workspace_id = b.workspace_id and i.origin = 'bank' and i.status = 'completed' and starts_with(i.filename, b.account_name || ' bank sync ')
  order by i.created_at desc limit 1)
where b.account_id is null and b.asks_account_id is null and b.last_booked_on is not null;

-- 4. A card answered by mistake can be opened again: a dismissed one, and cash added from a withdrawal.
create function public.reopen_proposal(p_proposal_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare card public.agent_proposals%rowtype; entry public.manual_transaction_entries%rowtype; cash public.transactions%rowtype;
  counted public.balance_snapshots%rowtype; latest public.balance_snapshots%rowtype; marked uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into card from public.agent_proposals where id = p_proposal_id and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Card not found' using errcode = 'P0002'; end if;
  if card.status = 'rejected' then
    if starts_with(card.conflict_key, 'recurring_new:') then
      update public.recurring_series set status = 'pending' where workspace_id = card.workspace_id and status = 'dismissed'
        and account_id::text = card.payload #>> '{series,accountId}' and run_anchor_id::text = card.payload #>> '{series,runAnchorId}' and cadence = card.payload #>> '{series,cadence}';
    end if;
  elsif card.status = 'accepted' and card.kind = 'cash_withdrawal' and card.result ? 'snapshotId' then
    select * into entry from public.manual_transaction_entries where workspace_id = card.workspace_id and request_id = card.id and undone_at is null for update;
    if not found then raise exception 'This was already undone' using errcode = '22023'; end if;
    select * into counted from public.balance_snapshots where id = (card.result->>'snapshotId')::uuid and workspace_id = card.workspace_id and undone_at is null;
    if found then
      select * into latest from public.balance_snapshots where account_id = counted.account_id order by created_at desc, id desc limit 1;
      perform public.undo_manual_balance(counted.id, counted.version, latest.id, latest.version);
    end if;
    select * into cash from public.transactions where id = entry.transaction_id and workspace_id = card.workspace_id for update;
    if not found then raise exception 'This cash was changed since; undo that first' using errcode = 'PT409'; end if;
    select id into marked from public.correction_events where transaction_id = cash.id and not undone and after->>'operation' = 'own_account_transfer';
    if marked is not null then cash := public.undo_own_account_transfer(marked, cash.version); end if;
    if cash.transfer_id is not null or cash.refund_of_id is not null or exists (select 1 from public.transactions where cash.id in (transfer_id, refund_of_id))
      or exists (select 1 from public.transaction_sources where transaction_id = cash.id) or exists (select 1 from public.correction_events where transaction_id = cash.id and not undone)
      or exists (select 1 from public.recurring_series_transactions where transaction_id = cash.id) then
      raise exception 'This cash was changed since; undo that first' using errcode = 'PT409';
    end if;
    update public.manual_transaction_entries set undone_at = now(), undone_by = auth.uid(), version = version + 1, request_id = gen_random_uuid() where id = entry.id;
    delete from public.correction_events where transaction_id = cash.id;
    delete from public.transactions where id = cash.id;
    if (card.result->>'createdAccount')::boolean then
      delete from public.balance_snapshots where id = counted.id;
      perform public.forget_unused_account(cash.account_id);
    end if;
  else raise exception 'This card cannot be undone' using errcode = '22023';
  end if;
  update public.agent_proposals set status = 'proposed', result = '{}', decided_at = null where id = card.id;
end $$;
revoke all on function public.reopen_proposal(uuid) from public, anon;
grant execute on function public.reopen_proposal(uuid) to authenticated;

create or replace function public.guard_split_transaction() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.transaction_split_sets where transaction_id = old.id and undone_at is null) and
    (new.amount_minor,new.currency_code,new.account_id,new.posted_on,new.posted_at,new.status,new.kind,new.category_id,new.transfer_id,new.refund_of_id,new.review_reasons)
    is distinct from (old.amount_minor,old.currency_code,old.account_id,old.posted_on,old.posted_at,old.status,old.kind,old.category_id,old.transfer_id,old.refund_of_id,old.review_reasons)
    then raise exception 'A split payment cannot change. Undo its split first' using errcode='22023'; end if;
  if new.refund_of_id is not null and exists(select 1 from public.transaction_split_sets where transaction_id = new.refund_of_id and undone_at is null)
    and not exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = new.refund_of_id and sp.person_id is not null)
    then raise exception 'The purchase is split. Undo its split before you link a refund' using errcode='22023'; end if;
  return new;
end;
$$;
