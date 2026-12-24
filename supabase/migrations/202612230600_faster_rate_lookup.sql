create or replace function public.exchange_rates_for(p_workspace_id uuid, p_currency text, p_from date, p_to date)
returns table (id uuid, from_currency text, to_currency text, rate_text text, rate_date date, source text)
language sql stable security invoker set search_path = '' as $$
  with recursive pairs as (
    (select r.from_currency, r.to_currency from public.fx_rates r where r.workspace_id = p_workspace_id order by r.from_currency, r.to_currency limit 1)
    union all
    select following.from_currency, following.to_currency from pairs cross join lateral (
      select r.from_currency, r.to_currency from public.fx_rates r
      where r.workspace_id = p_workspace_id and (r.from_currency, r.to_currency) > (pairs.from_currency, pairs.to_currency)
      order by r.from_currency, r.to_currency limit 1) following
  ), wanted as materialized (
    select pairs.from_currency, pairs.to_currency, before_period.rate_date as first_on, after_period.rate_date as last_on from pairs
    left join lateral (select r.rate_date from public.fx_rates r where r.workspace_id = p_workspace_id and r.from_currency = pairs.from_currency
      and r.to_currency = pairs.to_currency and r.rate_date <= p_from order by r.rate_date desc limit 1) before_period on true
    left join lateral (select r.rate_date from public.fx_rates r where r.workspace_id = p_workspace_id and r.from_currency = pairs.from_currency
      and r.to_currency = pairs.to_currency and r.rate_date > p_to order by r.rate_date limit 1) after_period on before_period.rate_date is null
    where p_currency in (pairs.from_currency, pairs.to_currency) or 'EUR' in (pairs.from_currency, pairs.to_currency)
  )
  select found.id, wanted.from_currency, wanted.to_currency, found.rate_text, found.rate_date, found.source from wanted
  cross join lateral (select r.id, r.rate_text, r.rate_date, r.source from public.fx_rates r where r.workspace_id = p_workspace_id
    and r.from_currency = wanted.from_currency and r.to_currency = wanted.to_currency
    and r.rate_date >= coalesce(wanted.first_on, '-infinity'::date) and r.rate_date <= greatest(p_to, coalesce(wanted.last_on, p_to)) offset 0) found
  order by wanted.from_currency, wanted.to_currency, found.rate_date
$$;

drop index public.fx_rates_workspace_pair_date_idx;
