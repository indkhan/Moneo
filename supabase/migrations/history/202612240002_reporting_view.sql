-- Every total reads this view: kind says earned, spent, back or neither, counts_on says for which day.
create or replace view public.effective_transactions with (security_invoker=true) as
select s.id, p.id as parent_transaction_id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, s.amount_minor, p.currency_code, p.status,
  case when s.person_id is not null then 'transfer' else public.reporting_kind(p.kind, s.amount_minor, p.meaning) end as kind, s.category_id, p.merchant_id, s.note,
  case when s.person_id is not null then null else p.transfer_id end, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, s.person_id,
  case when p.refund_of_id is null then p.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = p.refund_of_id), p.posted_on) end as counts_on, p.meaning as meaning
from public.transactions p
join public.transaction_splits s on s.parent_transaction_id = p.id and s.workspace_id = p.workspace_id
join public.transaction_split_sets sets on sets.id = s.split_set_id and sets.transaction_id = p.id and sets.workspace_id = p.workspace_id and sets.undone_at is null
union all
select p.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, p.amount_minor, p.currency_code, p.status, public.reporting_kind(p.kind, p.amount_minor, p.meaning) as kind,
  case when p.refund_of_id is null then p.category_id else coalesce((select o.category_id from public.transactions o where o.id = p.refund_of_id), p.category_id) end as category_id, p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, null,
  case when p.refund_of_id is null then p.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = p.refund_of_id), p.posted_on) end, p.meaning
from public.transactions p
where not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = p.id and sets.undone_at is null)
  and not exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = p.refund_of_id and sp.person_id is not null)
  and not exists(select 1 from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null)
  and not exists(select 1 from public.shared_payback_reviews r where r.payment_id = p.id and r.status in ('pending','needs_fix'))
  and not (p.kind = 'ordinary' and p.transfer_id is null and p.refund_of_id is null and exists(select 1 from public.iou_repayments i where i.transaction_id = p.id and i.undone_at is null))
union all
select md5(r.id::text || ':' || a.share_id::text)::uuid, r.id, r.workspace_id, r.account_id, r.posted_on, r.posted_at, r.description, a.amount_minor, r.currency_code, r.status,
  case when a.person_id is not null then 'transfer' else 'refund' end, a.category_id, r.merchant_id, a.note, null, r.refund_of_id, r.version, r.created_at, r.tags, r.event_name, r.review_reasons, a.person_id,
  case when r.refund_of_id is null then r.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = r.refund_of_id), r.posted_on) end, r.meaning
from public.transactions r
join lateral public.shared_refund_allocations(r.id) a on true
where r.refund_of_id is not null
  and not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = r.id and sets.undone_at is null)
  and exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = r.refund_of_id and sp.person_id is not null)
union all
select a.id, a.payment_id, a.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, a.amount_minor, p.currency_code, p.status, 'transfer', null, p.merchant_id, '', null, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name,
  case when r.status = 'needs_fix' then case when 'shared_payback' = any(p.review_reasons) then p.review_reasons else array_append(p.review_reasons, 'shared_payback') end else p.review_reasons end, a.person_id,
  case when p.refund_of_id is null then p.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = p.refund_of_id), p.posted_on) end, p.meaning
from public.shared_payback_allocations a
join public.transactions p on p.id = a.payment_id and p.workspace_id = a.workspace_id
left join public.shared_payback_reviews r on r.payment_id = p.id and r.workspace_id = p.workspace_id
where a.undone_at is null
union all
select i.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, sign(i.transaction_amount_minor)::bigint * i.applied_minor, p.currency_code, p.status, 'transfer', p.category_id, p.merchant_id, p.note, null, null, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, null,
  case when p.refund_of_id is null then p.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = p.refund_of_id), p.posted_on) end, p.meaning
from public.iou_repayments i
join public.transactions p on p.id = i.transaction_id and p.workspace_id = i.workspace_id
where i.undone_at is null and p.kind = 'ordinary' and p.transfer_id is null and p.refund_of_id is null
  and not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = p.id and sets.undone_at is null)
union all
select p.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, (p.amount_minor - u.used)::bigint, p.currency_code, p.status, public.reporting_kind(p.kind, p.amount_minor, p.meaning) as kind,
  case when p.refund_of_id is null then p.category_id else coalesce((select o.category_id from public.transactions o where o.id = p.refund_of_id), p.category_id) end as category_id, p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name,
  case when r.status = 'needs_fix' or (r.status = 'confirmed' and p.category_id is null)
    then case when 'shared_payback' = any(p.review_reasons) then p.review_reasons else array_append(p.review_reasons, 'shared_payback') end
    else p.review_reasons end, null,
  case when p.refund_of_id is null then p.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = p.refund_of_id), p.posted_on) end, p.meaning
from public.transactions p
join lateral (select coalesce((select sum(a.amount_minor) from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null),0)
  + coalesce((select sum(sign(i.transaction_amount_minor) * i.applied_minor) from public.iou_repayments i where i.transaction_id = p.id and i.undone_at is null and p.kind = 'ordinary' and p.transfer_id is null and p.refund_of_id is null),0) as used) u on true
left join public.shared_payback_reviews r on r.payment_id = p.id and r.workspace_id = p.workspace_id
where (exists(select 1 from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null) or (p.kind = 'ordinary' and p.transfer_id is null and p.refund_of_id is null and exists(select 1 from public.iou_repayments i where i.transaction_id = p.id and i.undone_at is null)))
  and p.amount_minor - u.used <> 0
  and not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = p.id and sets.undone_at is null)
union all
select p.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, p.amount_minor, p.currency_code, p.status, public.reporting_kind(p.kind, p.amount_minor, p.meaning) as kind,
  case when p.refund_of_id is null then p.category_id else coalesce((select o.category_id from public.transactions o where o.id = p.refund_of_id), p.category_id) end as category_id, p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name,
  case when 'shared_payback' = any(p.review_reasons) then p.review_reasons else array_append(p.review_reasons, 'shared_payback') end, null,
  case when p.refund_of_id is null then p.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = p.refund_of_id), p.posted_on) end, p.meaning
from public.transactions p
join public.shared_payback_reviews r on r.payment_id = p.id and r.workspace_id = p.workspace_id and r.status in ('pending','needs_fix')
where not exists(select 1 from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null)
  and not (p.kind = 'ordinary' and p.transfer_id is null and p.refund_of_id is null and exists(select 1 from public.iou_repayments i where i.transaction_id = p.id and i.undone_at is null))
  and not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = p.id and sets.undone_at is null)
  and not exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = p.refund_of_id and sp.person_id is not null)
union all
select f.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, -f.fee_minor, p.currency_code, p.status, 'ordinary', f.category_id, p.merchant_id, f.note, null, null, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, null,
  case when p.refund_of_id is null then p.posted_on else coalesce((select o.posted_on from public.transactions o where o.id = p.refund_of_id), p.posted_on) end, null::text
from public.transaction_link_fees f
join public.transaction_links l on l.id = f.link_id and l.workspace_id = f.workspace_id and l.undone_at is null
join public.transactions p on p.id = f.transaction_id and p.workspace_id = f.workspace_id;

-- An own transfer is named after the account as it is called today.
CREATE OR REPLACE FUNCTION public.mark_own_iban_transfer(p_transaction_id uuid, p_expected_version integer, p_iban text)
 RETURNS public.transactions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid;
  old_row public.transactions%rowtype;
  new_row public.transactions%rowtype;
  own_label text;
begin
  if auth.uid() is null and (select auth.jwt()->>'role') is distinct from 'service_role' then raise exception 'Authentication required' using errcode = '28000'; end if;
  select * into old_row from public.transactions
  where id = p_transaction_id and public.can_link_workspace(workspace_id) for update;
  if not found then raise exception 'Transaction not found' using errcode = 'P0002'; end if;
  actor := public.link_actor(old_row.workspace_id);
  own_label := public.mark_own_iban_transfer_label(old_row.workspace_id, p_iban);
  if own_label is null then raise exception 'Own account not found' using errcode = 'P0002'; end if;
  if old_row.version is distinct from p_expected_version then
    raise exception 'Transaction changed; refresh and retry' using errcode = 'PT409';
  end if;
  if old_row.status <> 'posted' or old_row.kind <> 'ordinary' or old_row.transfer_id is not null or old_row.refund_of_id is not null
    or old_row.amount_minor = 0 or not (old_row.review_reasons <@ array['source_transfer']::text[])
    or exists (select 1 from public.transactions where refund_of_id = old_row.id or transfer_id = old_row.id)
    or exists (select 1 from public.transaction_split_sets where transaction_id = old_row.id and undone_at is null)
    or exists (select 1 from public.transaction_links where undone_at is null and (primary_transaction_id = old_row.id or counterpart_transaction_id = old_row.id))
  then raise exception 'Only posted, unlinked, unsplit transactions can be marked' using errcode = '22023'; end if;

  update public.transactions set kind = 'transfer', review_reasons = '{}', version = version + 1
  where id = old_row.id returning * into new_row;
  insert into public.correction_events (workspace_id, transaction_id, actor_id, before, after)
  values (old_row.workspace_id, old_row.id, actor,
    jsonb_build_object('category_id', old_row.category_id, 'note', old_row.note, 'kind', old_row.kind,
      'transfer_id', old_row.transfer_id, 'refund_of_id', old_row.refund_of_id,
      'review_reasons', to_jsonb(old_row.review_reasons), 'version', old_row.version),
    jsonb_build_object('category_id', new_row.category_id, 'note', new_row.note, 'kind', new_row.kind,
      'transfer_id', new_row.transfer_id, 'refund_of_id', new_row.refund_of_id,
      'review_reasons', to_jsonb(new_row.review_reasons), 'version', new_row.version,
      'operation', 'own_account_transfer', 'identifier_id', null, 'own_account', own_label));
  return new_row;
end;
$function$;

create or replace view moneo_query.effective_transactions as
select e.id, e.parent_transaction_id, e.account_id, e.posted_on, e.description, e.amount_minor, e.currency_code, e.status, e.kind,
  e.category_id, e.merchant_id, e.note, e.transfer_id, e.refund_of_id, e.tags, e.event_name, e.person_id, e.review_reasons, e.counts_on, e.meaning
from public.effective_transactions e where e.workspace_id = moneo_query.workspace_for('transactions');
