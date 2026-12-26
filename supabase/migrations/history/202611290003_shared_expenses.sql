create table public.expense_people (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  normalized_name text not null check (normalized_name = lower(btrim(name))),
  created_at timestamptz not null default now(),
  unique (workspace_id, normalized_name),
  unique (id, workspace_id)
);
create index expense_people_workspace on public.expense_people(workspace_id);

alter table public.transaction_splits add column person_id uuid;
alter table public.transaction_splits add constraint transaction_splits_person_id_fkey
  foreign key (person_id, workspace_id) references public.expense_people(id, workspace_id);
alter table public.transaction_splits add constraint transaction_splits_person_category_check
  check (person_id is null or category_id is null);
create unique index transaction_splits_one_person_line on public.transaction_splits(split_set_id, person_id) where person_id is not null;
create index transaction_splits_person on public.transaction_splits(person_id) where person_id is not null;

alter table public.organize_identities add column person_id uuid references public.expense_people(id) on delete set null;
create index organize_identities_person on public.organize_identities(person_id) where person_id is not null;

create table public.shared_payback_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  payment_id uuid not null unique references public.transactions(id),
  payment_version integer not null default 0 check (payment_version >= 0),
  person_id uuid references public.expense_people(id) on delete set null,
  candidate_person_ids uuid[] not null default '{}',
  suggested_share_ids uuid[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','confirmed','unrelated','needs_fix')),
  decided_request_id uuid,
  decision jsonb,
  decided_at timestamptz,
  actor_id uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status not in ('confirmed','unrelated') or decided_request_id is not null),
  check (cardinality(candidate_person_ids) <= 50),
  check (cardinality(suggested_share_ids) <= 50)
);
create unique index shared_payback_reviews_decided_request on public.shared_payback_reviews(workspace_id, decided_request_id) where decided_request_id is not null;
create index shared_payback_reviews_open on public.shared_payback_reviews(workspace_id, created_at) where status in ('pending','needs_fix');

create table public.shared_payback_allocations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  payment_id uuid not null references public.transactions(id),
  share_id uuid not null references public.transaction_splits(id),
  person_id uuid not null references public.expense_people(id),
  payer_person_id uuid references public.expense_people(id) on delete set null,
  amount_minor bigint not null check (amount_minor <> 0),
  currency_code text not null check (currency_code ~ '^[A-Z]{3}$'),
  request_id uuid not null,
  actor_id uuid not null references auth.users(id),
  correction_event_id uuid references public.correction_events(id) on delete set null,
  created_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id),
  undone_request_id uuid,
  unique (workspace_id, request_id, share_id)
);
create unique index shared_payback_allocations_undo_request on public.shared_payback_allocations(workspace_id, undone_request_id) where undone_request_id is not null;
create index shared_payback_allocations_payment on public.shared_payback_allocations(payment_id) where undone_at is null;
create index shared_payback_allocations_share on public.shared_payback_allocations(share_id) where undone_at is null;
create index shared_payback_allocations_person on public.shared_payback_allocations(person_id) where undone_at is null;

alter table public.expense_people enable row level security;
alter table public.shared_payback_reviews enable row level security;
alter table public.shared_payback_allocations enable row level security;
create policy expense_people_owner_select on public.expense_people for select to authenticated using (public.owns_workspace(workspace_id));
create policy shared_payback_reviews_owner_select on public.shared_payback_reviews for select to authenticated using (public.owns_workspace(workspace_id));
create policy shared_payback_allocations_owner_select on public.shared_payback_allocations for select to authenticated using (public.owns_workspace(workspace_id));
revoke all on public.expense_people, public.shared_payback_reviews, public.shared_payback_allocations from public, anon, authenticated;
grant select on public.expense_people, public.shared_payback_reviews, public.shared_payback_allocations to authenticated;
grant all on public.expense_people, public.shared_payback_reviews, public.shared_payback_allocations to service_role;

create function public.shared_refund_cumulative(p_original_id uuid, p_until_id uuid, p_posted_only boolean, p_magnitudes bigint[], p_exclude_id uuid default null)
returns bigint[] language plpgsql stable set search_path='' as $$
declare
  v_count integer := coalesce(cardinality(p_magnitudes),0);
  v_cumulative bigint[];
  v_bases bigint[];
  v_remainders numeric[];
  v_ordered integer[];
  v_total numeric := 0;
  v_refund public.transactions%rowtype;
  v_until public.transactions%rowtype;
  v_amount bigint;
  v_cents bigint;
  v_i integer;
  v_idx integer;
begin
  if v_count = 0 then return '{}'::bigint[]; end if;
  v_cumulative := array_fill(0::bigint, ARRAY[v_count]);
  for v_i in 1..v_count loop
    v_total := v_total + p_magnitudes[v_i];
  end loop;
  if v_total = 0 then return v_cumulative; end if;
  if p_until_id is not null then
    select * into v_until from public.transactions where id = p_until_id;
    if not found then return v_cumulative; end if;
  end if;
  for v_refund in
    select * from public.transactions t
    where t.refund_of_id = p_original_id and t.id is distinct from p_exclude_id
      and (not p_posted_only or t.status = 'posted')
      and (p_until_id is null or (t.posted_on, t.id) <= (v_until.posted_on, v_until.id))
    order by t.posted_on, t.id
  loop
    v_amount := abs(v_refund.amount_minor);
    if v_amount = 0 then continue; end if;
    v_bases := array_fill(0::bigint, ARRAY[v_count]);
    v_remainders := array_fill(0::numeric, ARRAY[v_count]);
    v_cents := v_amount;
    for v_i in 1..v_count loop
      v_remainders[v_i] := (v_amount::numeric * p_magnitudes[v_i]::numeric) % v_total;
      v_bases[v_i] := floor(v_amount::numeric * p_magnitudes[v_i]::numeric / v_total)::bigint;
      if v_cumulative[v_i] + v_bases[v_i] > p_magnitudes[v_i] then
        v_bases[v_i] := p_magnitudes[v_i] - v_cumulative[v_i];
      end if;
      v_cents := v_cents - v_bases[v_i];
    end loop;
    select array_agg(entries.ordinality order by entries.value desc, entries.ordinality) into v_ordered
      from unnest(v_remainders) with ordinality as entries(value, ordinality);
    while v_cents > 0 loop
      for v_idx in select entries.value from unnest(v_ordered) as entries(value) loop
        exit when v_cents = 0;
        if v_cumulative[v_idx] + v_bases[v_idx] < p_magnitudes[v_idx] then
          v_bases[v_idx] := v_bases[v_idx] + 1;
          v_cents := v_cents - 1;
        end if;
      end loop;
      if v_cents > 0 and not exists(select 1 from unnest(v_ordered) as entries(value) where v_cumulative[value] + v_bases[value] < p_magnitudes[value]) then
        exit;
      end if;
    end loop;
    for v_i in 1..v_count loop
      v_cumulative[v_i] := v_cumulative[v_i] + v_bases[v_i];
    end loop;
  end loop;
  return v_cumulative;
end;
$$;

create function public.shared_refund_allocations(p_refund_id uuid)
returns table(share_id uuid, person_id uuid, category_id uuid, note text, amount_minor bigint)
language plpgsql stable set search_path='' as $$
declare
  v_refund public.transactions%rowtype;
  v_line_ids uuid[];
  v_magnitudes bigint[];
  v_persons uuid[];
  v_categories uuid[];
  v_notes text[];
  v_incl bigint[];
  v_before bigint[];
  v_i integer;
  v_portion bigint;
begin
  select * into v_refund from public.transactions where id = p_refund_id;
  if not found or v_refund.refund_of_id is null then return; end if;
  select array_agg(s.id order by s.ordinal), array_agg(abs(s.amount_minor) order by s.ordinal),
    array_agg(s.person_id order by s.ordinal), array_agg(s.category_id order by s.ordinal),
    array_agg(s.note order by s.ordinal)
    into v_line_ids, v_magnitudes, v_persons, v_categories, v_notes
    from public.transaction_splits s
    join public.transaction_split_sets sets on sets.id = s.split_set_id and sets.transaction_id = v_refund.refund_of_id
      and sets.workspace_id = s.workspace_id and sets.undone_at is null
    where s.parent_transaction_id = v_refund.refund_of_id and s.workspace_id = v_refund.workspace_id;
  if v_line_ids is null then return; end if;
  v_incl := public.shared_refund_cumulative(v_refund.refund_of_id, v_refund.id, false, v_magnitudes, null);
  v_before := public.shared_refund_cumulative(v_refund.refund_of_id, v_refund.id, false, v_magnitudes, v_refund.id);
  for v_i in 1..cardinality(v_line_ids) loop
    v_portion := v_incl[v_i] - v_before[v_i];
    if v_portion > 0 then
      share_id := v_line_ids[v_i];
      person_id := v_persons[v_i];
      category_id := case when v_persons[v_i] is not null then null else coalesce(v_categories[v_i], v_refund.category_id) end;
      note := v_notes[v_i];
      amount_minor := v_portion * case when v_refund.amount_minor < 0 then -1::bigint else 1::bigint end;
      return next;
    end if;
  end loop;
end;
$$;

create function public.shared_share_open_minor(p_share_id uuid, p_exclude_refund_id uuid default null)
returns bigint language plpgsql stable set search_path='' as $$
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
  select coalesce(sum(a.amount_minor),0) into v_allocated
    from public.shared_payback_allocations a where a.share_id = p_share_id and a.undone_at is null;
  if v_line_ids is null then return abs(v_amount) - v_allocated; end if;
  v_position := array_position(v_line_ids, p_share_id);
  v_cumulative := public.shared_refund_cumulative(v_parent_id, null, true, v_magnitudes, p_exclude_refund_id);
  return abs(v_amount) - v_cumulative[v_position] - v_allocated;
end;
$$;
revoke all on function public.shared_refund_cumulative(uuid,uuid,boolean,bigint[],uuid), public.shared_refund_allocations(uuid), public.shared_share_open_minor(uuid,uuid) from public, anon;
grant execute on function public.shared_refund_cumulative(uuid,uuid,boolean,bigint[],uuid), public.shared_refund_allocations(uuid), public.shared_share_open_minor(uuid,uuid) to authenticated, service_role;

create view public.shared_expense_shares with (security_invoker=true) as
select s.id, s.workspace_id, s.person_id, ep.name as person_name, s.parent_transaction_id as transaction_id,
  p.version as transaction_version, p.description, p.posted_on, p.currency_code,
  abs(s.amount_minor) as original_minor, public.shared_share_open_minor(s.id) as open_minor
from public.transaction_splits s
join public.transaction_split_sets sets on sets.id = s.split_set_id and sets.transaction_id = s.parent_transaction_id
  and sets.workspace_id = s.workspace_id and sets.undone_at is null
join public.transactions p on p.id = s.parent_transaction_id and p.workspace_id = s.workspace_id
join public.expense_people ep on ep.id = s.person_id and ep.workspace_id = s.workspace_id
where s.person_id is not null;
grant select on public.shared_expense_shares to authenticated, service_role;

create view public.shared_payback_review_rows with (security_invoker=true) as
select r.payment_id, r.workspace_id, p.version as payment_version, r.person_id, r.candidate_person_ids, r.suggested_share_ids,
  p.description, p.posted_on, p.currency_code, p.amount_minor,
  (abs(p.amount_minor)
    - coalesce((select sum(abs(a.amount_minor)) from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null),0)
    - coalesce((select sum(i.applied_minor) from public.iou_repayments i where i.transaction_id = p.id and i.undone_at is null),0)) as remaining_minor,
  r.status, r.created_at, r.updated_at
from public.shared_payback_reviews r
join public.transactions p on p.id = r.payment_id and p.workspace_id = r.workspace_id;
grant select on public.shared_payback_review_rows to authenticated, service_role;

create view public.shared_payback_allocation_rows with (security_invoker=true) as
select a.id, a.workspace_id, a.payment_id, p.version as payment_version, a.share_id, a.amount_minor, a.currency_code,
  p.description, p.posted_on, a.person_id, a.payer_person_id, a.created_at
from public.shared_payback_allocations a
join public.transactions p on p.id = a.payment_id and p.workspace_id = a.workspace_id
where a.undone_at is null;
grant select on public.shared_payback_allocation_rows to authenticated, service_role;

create or replace view public.effective_transactions with (security_invoker=true) as
select s.id, p.id as parent_transaction_id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, s.amount_minor, p.currency_code, p.status,
  case when s.person_id is not null then 'transfer' else p.kind end, s.category_id, p.merchant_id, s.note,
  case when s.person_id is not null then null else p.transfer_id end, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, s.person_id
from public.transactions p
join public.transaction_splits s on s.parent_transaction_id = p.id and s.workspace_id = p.workspace_id
join public.transaction_split_sets sets on sets.id = s.split_set_id and sets.transaction_id = p.id and sets.workspace_id = p.workspace_id and sets.undone_at is null
union all
select p.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, p.amount_minor, p.currency_code, p.status, p.kind, p.category_id, p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, null
from public.transactions p
where not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = p.id and sets.undone_at is null)
  and not exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = p.refund_of_id and sp.person_id is not null)
  and not exists(select 1 from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null)
  and not exists(select 1 from public.shared_payback_reviews r where r.payment_id = p.id and r.status in ('pending','needs_fix'))
union all
select md5(r.id::text || ':' || a.share_id::text)::uuid, r.id, r.workspace_id, r.account_id, r.posted_on, r.posted_at, r.description, a.amount_minor, r.currency_code, r.status,
  case when a.person_id is not null then 'transfer' else 'refund' end, a.category_id, r.merchant_id, a.note, null, r.refund_of_id, r.version, r.created_at, r.tags, r.event_name, r.review_reasons, a.person_id
from public.transactions r
join lateral public.shared_refund_allocations(r.id) a on true
where r.refund_of_id is not null
  and not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = r.id and sets.undone_at is null)
  and exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = r.refund_of_id and sp.person_id is not null)
union all
select a.id, a.payment_id, a.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, a.amount_minor, p.currency_code, p.status, 'transfer', null, p.merchant_id, '', null, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name,
  case when r.status = 'needs_fix' then case when 'shared_payback' = any(p.review_reasons) then p.review_reasons else array_append(p.review_reasons, 'shared_payback') end else p.review_reasons end, a.person_id
from public.shared_payback_allocations a
join public.transactions p on p.id = a.payment_id and p.workspace_id = a.workspace_id
left join public.shared_payback_reviews r on r.payment_id = p.id and r.workspace_id = p.workspace_id
where a.undone_at is null
union all
select p.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, (p.amount_minor - u.used)::bigint, p.currency_code, p.status, p.kind, p.category_id, p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name,
  case when r.status = 'needs_fix' or (r.status = 'confirmed' and p.category_id is null)
    then case when 'shared_payback' = any(p.review_reasons) then p.review_reasons else array_append(p.review_reasons, 'shared_payback') end
    else p.review_reasons end, null
from public.transactions p
join lateral (select coalesce(sum(a.amount_minor),0) as used from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null) u on true
left join public.shared_payback_reviews r on r.payment_id = p.id and r.workspace_id = p.workspace_id
where (u.used <> 0 or exists(select 1 from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null))
  and p.amount_minor - u.used <> 0
  and not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = p.id and sets.undone_at is null)
union all
select p.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, p.amount_minor, p.currency_code, p.status, p.kind, p.category_id, p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name,
  case when 'shared_payback' = any(p.review_reasons) then p.review_reasons else array_append(p.review_reasons, 'shared_payback') end, null
from public.transactions p
join public.shared_payback_reviews r on r.payment_id = p.id and r.workspace_id = p.workspace_id and r.status in ('pending','needs_fix')
where not exists(select 1 from public.shared_payback_allocations a where a.payment_id = p.id and a.undone_at is null)
  and not exists(select 1 from public.transaction_split_sets sets where sets.transaction_id = p.id and sets.undone_at is null)
  and not exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = p.refund_of_id and sp.person_id is not null)
union all
select f.id, p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, -f.fee_minor, p.currency_code, p.status, 'ordinary', f.category_id, p.merchant_id, f.note, null, null, p.version, p.created_at, p.tags, p.event_name, p.review_reasons, null
from public.transaction_link_fees f
join public.transaction_links l on l.id = f.link_id and l.workspace_id = f.workspace_id and l.undone_at is null
join public.transactions p on p.id = f.transaction_id and p.workspace_id = f.workspace_id;
grant select on public.effective_transactions to authenticated, service_role;

create or replace view moneo_query.effective_transactions as
select e.id, e.parent_transaction_id, e.account_id, e.posted_on, e.description, e.amount_minor, e.currency_code, e.status, e.kind,
  e.category_id, e.merchant_id, e.note, e.transfer_id, e.refund_of_id, e.tags, e.event_name, e.person_id
from public.effective_transactions e where e.workspace_id = moneo_query.workspace_for('transactions');
grant select on moneo_query.effective_transactions to moneo_reader;

create or replace view public.transaction_category_ledger with (security_invoker=true) as
select p.id, p.workspace_id, p.account_id, p.posted_on, p.posted_at, p.description, p.amount_minor, p.currency_code, p.status, p.kind,
  categories.category_id, p.category_id as source_category_id, p.merchant_id, p.note, p.transfer_id, p.refund_of_id, p.version, p.created_at, p.tags, p.event_name, p.review_reasons
from public.transactions p
join (select distinct parent_transaction_id, category_id from public.effective_transactions where person_id is null) categories
  on categories.parent_transaction_id = p.id;
grant select on public.transaction_category_ledger to authenticated, service_role;

create or replace function public.guard_split_transaction() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.transaction_split_sets where transaction_id = old.id and undone_at is null) and
    (new.amount_minor,new.currency_code,new.account_id,new.posted_on,new.posted_at,new.status,new.kind,new.category_id,new.transfer_id,new.refund_of_id,new.review_reasons)
    is distinct from (old.amount_minor,old.currency_code,old.account_id,old.posted_on,old.posted_at,old.status,old.kind,old.category_id,old.transfer_id,old.refund_of_id,old.review_reasons)
    then raise exception 'Undo splits before changing source classification, category or links' using errcode='22023'; end if;
  if new.refund_of_id is not null and exists(select 1 from public.transaction_split_sets where transaction_id = new.refund_of_id and undone_at is null)
    and not exists(select 1 from public.transaction_splits sp join public.transaction_split_sets ss on ss.id = sp.split_set_id and ss.undone_at is null where sp.parent_transaction_id = new.refund_of_id and sp.person_id is not null)
    then raise exception 'Undo original transaction splits before linking a refund' using errcode='22023'; end if;
  return new;
end;
$$;

create function public.guard_shared_payback_allocation() returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_share public.transaction_splits%rowtype;
  v_parent public.transactions%rowtype;
  v_payment public.transactions%rowtype;
begin
  if tg_op = 'UPDATE' then
    if (new.workspace_id,new.payment_id,new.share_id,new.person_id,new.payer_person_id,new.amount_minor,new.currency_code,new.request_id)
      is distinct from (old.workspace_id,old.payment_id,old.share_id,old.person_id,old.payer_person_id,old.amount_minor,old.currency_code,old.request_id)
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
    or new.currency_code is distinct from v_payment.currency_code or new.currency_code is distinct from v_parent.currency_code
    or sign(new.amount_minor) <> sign(v_payment.amount_minor)
    or not exists(select 1 from public.expense_people where id = new.person_id and workspace_id = new.workspace_id)
    or (new.payer_person_id is not null and not exists(select 1 from public.expense_people where id = new.payer_person_id and workspace_id = new.workspace_id))
    then raise exception 'Payback allocation does not match its payment and share' using errcode='22023'; end if;
  return new;
end;
$$;
revoke all on function public.guard_shared_payback_allocation() from public, anon, authenticated;
create trigger shared_payback_allocations_guard before insert or update on public.shared_payback_allocations
  for each row execute function public.guard_shared_payback_allocation();

create function public.guard_shared_payment() returns trigger language plpgsql security definer set search_path='' as $$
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
      select coalesce(sum(a.amount_minor) filter (where a.amount_minor > 0),0),
             coalesce(-sum(a.amount_minor) filter (where a.amount_minor < 0),0)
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
$$;
revoke all on function public.guard_shared_payment() from public, anon, authenticated;
create trigger transactions_shared_guard before update on public.transactions
  for each row execute function public.guard_shared_payment();
