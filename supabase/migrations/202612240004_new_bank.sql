-- What came in with a bank or a file, told from the ledger itself, and a way back from every answer the owner gives about it.
alter table public.imports add column origin text not null default 'file' check (origin in ('file', 'bank'));
update public.imports set origin = 'bank' where filename ~ ' bank sync \d{4}-\d{2}-\d{2}\.csv$';

create or replace view public.transaction_category_ledger with (security_invoker=true) as
select p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, p.amount_minor, p.currency_code, p.status, p.kind, categories.category_id, p.category_id as source_category_id,
  p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, p.meaning
from public.transactions p
join (select distinct parent_transaction_id, category_id from public.effective_transactions where person_id is null) categories on categories.parent_transaction_id = p.id;

create function public.arrival_counts(p_accounts uuid[], p_today date) returns jsonb
language sql stable set search_path = '' as $$
  with mine as (
    select t.* from public.transactions t where t.account_id = any (p_accounts) and t.status = 'posted'),
  month as (
    select (date_trunc('month', least(max(posted_on) + 7, p_today)::timestamp) - interval '1 month')::date as first from mine),
  moves as (
    select distinct least(a.id, b.id) as key, least(a.account_id, b.account_id) as one, greatest(a.account_id, b.account_id) as other, abs(a.amount_minor) as amount, a.currency_code
    from mine a join public.transactions b on b.transfer_id = a.id and b.workspace_id = a.workspace_id and b.kind = 'transfer' where a.kind = 'transfer' and a.currency_code = b.currency_code),
  origins as (
    select m.id from mine m join public.transaction_sources l on l.transaction_id = m.id join public.source_transactions s on s.id = l.source_transaction_id join public.imports i on i.id = s.import_id and i.status <> 'undone'
    group by m.id having count(distinct i.origin) = 2),
  back as (
    select * from mine where amount_minor > 0 and (kind = 'refund' or (kind = 'ordinary' and meaning = 'back')))
  select jsonb_build_object(
    'accounts', (select coalesce(jsonb_object_agg(account_id, jsonb_build_object('payments', n, 'since', since)), '{}') from (select account_id, count(*) n, min(posted_on) since from mine group by 1) x),
    'moves', (select coalesce(jsonb_agg(jsonb_build_object('one', one, 'other', other, 'count', n, 'currency', currency_code, 'minor', total::text) order by n desc), '[]') from (select one, other, currency_code, count(*) n, sum(amount) total from moves group by 1, 2, 3) x),
    'moved_elsewhere', (select count(*) from mine where kind = 'transfer' and transfer_id is null),
    'in_both', (select count(*) from origins),
    'back', (select coalesce(jsonb_agg(jsonb_build_object('count', n, 'currency', currency_code, 'minor', total::text) order by n desc), '[]') from (select currency_code, count(*) n, sum(amount_minor) total from back group by 1) x),
    'to_sort', (select count(*) from mine where kind <> 'transfer' and coalesce(meaning, 'earned') not in ('neither', 'unsure')),
    'sorted', (select count(*) from mine where kind <> 'transfer' and coalesce(meaning, 'earned') not in ('neither', 'unsure') and category_id is not null),
    'month', (select first from month),
    'flow', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency_code, 'earned', earned::text, 'spent', spent::text)), '[]') from (
      select e.currency_code, coalesce(sum(e.amount_minor) filter (where e.kind = 'ordinary' and e.amount_minor > 0), 0) earned, -coalesce(sum(e.amount_minor) filter (where e.kind = 'refund' or (e.kind = 'ordinary' and e.amount_minor < 0)), 0) spent
      from public.effective_transactions e, month where e.account_id = any (p_accounts) and e.status = 'posted' and e.counts_on >= month.first and e.counts_on < month.first + interval '1 month' group by 1) x),
    'regular', (select count(*) from public.financial_assumptions f where f.account_id = any (p_accounts) and f.source = 'recurring_confirmed' and f.confirmed and f.enabled and f.removed_at is null));
$$;

create function public.unsettle_bank_account(p_connection_id uuid, p_provider_account_uid text, p_asks uuid, p_matches integer) returns void
language plpgsql security definer set search_path = '' as $$
declare bank public.bank_connection_accounts%rowtype; since timestamptz;
begin
  select * into bank from public.bank_connection_accounts where connection_id = p_connection_id and provider_account_uid = p_provider_account_uid and public.owns_workspace(workspace_id) for update;
  if not found or bank.account_id is null then raise exception 'Bank account not found' using errcode = 'P0002'; end if;
  select created_at into since from public.bank_connections where id = p_connection_id;
  if not exists (select 1 from public.accounts where id = p_asks and workspace_id = bank.workspace_id) then raise exception 'That account is not available' using errcode = '22023'; end if;
  if exists (select 1 from public.imports where workspace_id = bank.workspace_id and origin = 'bank' and status <> 'undone' and created_at >= since and bank.account_id::text in (select value from jsonb_each_text(route_accounts))) then
    raise exception 'Undo what this bank brought in first' using errcode = 'PT409'; end if;
  update public.bank_connection_accounts set account_id = null, last_booked_on = null, asks_account_id = p_asks, asks_matches = p_matches where connection_id = p_connection_id and provider_account_uid = p_provider_account_uid;
  update public.own_account_identifiers set account_id = null where workspace_id = bank.workspace_id and account_id = bank.account_id and iban = upper(replace(bank.iban, ' ', ''));
  update public.balance_snapshots set undone_at = now(), undone_by = auth.uid(), version = version + 1 where workspace_id = bank.workspace_id and account_id = bank.account_id and provenance like 'bank:%' and created_at >= since and undone_at is null;
  if bank.account_id <> p_asks and not exists (select 1 from public.transactions where account_id = bank.account_id) and not exists (select 1 from public.balance_snapshots where account_id = bank.account_id and provenance not like 'bank:%') then
    delete from public.balance_snapshots where account_id = bank.account_id;
    begin delete from public.accounts where id = bank.account_id; exception when foreign_key_violation then null; end;
  end if;
end $$;

create function public.automatic_series(s public.recurring_series) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agent_proposals p where p.workspace_id = s.workspace_id and p.kind = 'recurring_edit' and p.status = 'accepted' and p.result->>'auto' = 'true' and p.payload->'series'->>'runAnchorId' = s.run_anchor_id::text);
$$;

CREATE OR REPLACE FUNCTION public.undo_automatic_marks(p_import_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ids uuid[]; link public.transaction_links%rowtype; prior jsonb; series public.recurring_series%rowtype;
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
  for series in select * from public.recurring_series s where public.automatic_series(s) and exists (select 1 from public.recurring_series_transactions e where e.series_id = s.id and e.transaction_id = any (ids)) for update loop
    delete from public.agent_proposals where workspace_id = series.workspace_id and result->>'auto' = 'true' and payload->'series'->>'runAnchorId' = series.run_anchor_id::text;
    delete from public.recurring_series where id = series.id;
    delete from public.financial_assumptions where id = series.assumption_id and workspace_id = series.workspace_id;
  end loop;
end $function$;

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

    select count(*)::integer into recurring from public.recurring_series_transactions e join public.recurring_series s on s.id = e.series_id
    where e.transaction_id = any (txn_ids) and not public.automatic_series(s);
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

revoke all on function public.arrival_counts(uuid[], date), public.unsettle_bank_account(uuid, text, uuid, integer), public.automatic_series(public.recurring_series), public.undo_automatic_marks(uuid) from public, anon, authenticated;
grant execute on function public.arrival_counts(uuid[], date), public.unsettle_bank_account(uuid, text, uuid, integer) to authenticated;
