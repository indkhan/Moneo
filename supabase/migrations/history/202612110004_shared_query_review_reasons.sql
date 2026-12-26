create or replace view moneo_query.effective_transactions as
select e.id, e.parent_transaction_id, e.account_id, e.posted_on, e.description, e.amount_minor, e.currency_code, e.status, e.kind,
  e.category_id, e.merchant_id, e.note, e.transfer_id, e.refund_of_id, e.tags, e.event_name, e.person_id, e.review_reasons
from public.effective_transactions e where e.workspace_id = moneo_query.workspace_for('transactions');
grant select on moneo_query.effective_transactions to moneo_reader;

create or replace view moneo_query.transactions as
  select t.id, t.account_id, t.posted_on, t.posted_at, t.description, t.amount_minor, t.currency_code, t.status, t.kind,
    t.category_id, t.merchant_id, t.tags, t.event_name, t.note, t.transfer_id, t.refund_of_id, t.created_at,
    case when exists(select 1 from public.shared_payback_reviews r where r.payment_id = t.id and r.status in ('pending','needs_fix'))
      then case when 'shared_payback' = any(t.review_reasons) then t.review_reasons else array_append(t.review_reasons, 'shared_payback') end
      else t.review_reasons end as review_reasons
  from public.transactions t where t.workspace_id = moneo_query.workspace_for('transactions');
grant select on moneo_query.transactions to moneo_reader;
