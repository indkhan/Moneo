create function public.exchange_rates_for(p_workspace_id uuid, p_currency text, p_from date, p_to date)
returns table (id uuid, from_currency text, to_currency text, rate_text text, rate_date date, source text)
language sql stable security invoker set search_path = '' as $$
  with recursive pairs as (
    (select r.from_currency, r.to_currency from public.fx_rates r where r.workspace_id = p_workspace_id order by r.from_currency, r.to_currency limit 1)
    union all
    select following.from_currency, following.to_currency from pairs cross join lateral (
      select r.from_currency, r.to_currency from public.fx_rates r
      where r.workspace_id = p_workspace_id and (r.from_currency, r.to_currency) > (pairs.from_currency, pairs.to_currency)
      order by r.from_currency, r.to_currency limit 1) following
  ), wanted as (
    select pairs.from_currency, pairs.to_currency, before_period.rate_date as first_on, after_period.rate_date as last_on from pairs
    left join lateral (select r.rate_date from public.fx_rates r where r.workspace_id = p_workspace_id and r.from_currency = pairs.from_currency
      and r.to_currency = pairs.to_currency and r.rate_date <= p_from order by r.rate_date desc limit 1) before_period on true
    left join lateral (select r.rate_date from public.fx_rates r where r.workspace_id = p_workspace_id and r.from_currency = pairs.from_currency
      and r.to_currency = pairs.to_currency and r.rate_date > p_to order by r.rate_date limit 1) after_period on before_period.rate_date is null
    where p_currency in (pairs.from_currency, pairs.to_currency) or 'EUR' in (pairs.from_currency, pairs.to_currency)
  )
  select r.id, r.from_currency, r.to_currency, r.rate_text, r.rate_date, r.source from wanted
  join public.fx_rates r on r.workspace_id = p_workspace_id and r.from_currency = wanted.from_currency and r.to_currency = wanted.to_currency
    and r.rate_date >= coalesce(wanted.first_on, '-infinity'::date) and r.rate_date <= greatest(p_to, coalesce(wanted.last_on, p_to))
  order by r.from_currency, r.to_currency, r.rate_date
$$;

create function public.currencies_in_use(p_workspace_id uuid)
returns table (currency_code text, last_official_on date)
language sql stable security invoker set search_path = '' as $$
  with used as (
    select display_currency as code from public.workspaces where id = p_workspace_id
    union select currency_code from public.accounts where workspace_id = p_workspace_id
    union select currency_code from public.transactions where workspace_id = p_workspace_id
    union select currency_code from public.wealth_items where workspace_id = p_workspace_id and removed_at is null
    union select currency_code from public.financial_assumptions where workspace_id = p_workspace_id and removed_at is null
    union select currency_code from public.spending_plans where workspace_id = p_workspace_id
    union select currency_code from public.goals where workspace_id = p_workspace_id
    union select currency_code from public.forecast_preferences where workspace_id = p_workspace_id
  )
  select used.code, (select max(r.rate_date) from public.fx_rates r where r.workspace_id = p_workspace_id
    and r.from_currency = 'EUR' and r.to_currency = used.code and r.source = 'European Central Bank')
  from used where used.code is not null order by used.code
$$;

revoke all on function public.exchange_rates_for(uuid, text, date, date), public.currencies_in_use(uuid) from public;
grant execute on function public.exchange_rates_for(uuid, text, date, date), public.currencies_in_use(uuid) to authenticated, service_role;

alter table public.workspace_settings add column exchange_rates text not null default 'daily',
  add constraint workspace_settings_exchange_rates_check check (exchange_rates in ('daily','manual'));

create or replace function public.save_workspace_preferences(p_workspace_id uuid,p_display_currency text,p_preferences jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare preferences public.workspace_settings%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if not public.owns_workspace(p_workspace_id) then raise exception 'Workspace not found' using errcode='P0002'; end if;
  if p_display_currency is null or p_display_currency !~ '^[A-Z]{3}$' or p_preferences is null or jsonb_typeof(p_preferences)<>'object'
    or not(p_preferences ?& array['timezone','locale','theme','voice','ai_models','ai_data_scopes','muted_insight_types','summary_cadence','summary_time'])
    or p_preferences-array['timezone','locale','theme','voice','ai_models','ai_data_scopes','muted_insight_types','summary_cadence','summary_time','artifact_scalable_data','log_retention','exchange_rates']<>'{}'::jsonb then
    raise exception 'Invalid workspace preferences' using errcode='22023';
  end if;
  if exists(select 1 from unnest(array['timezone','locale','theme','voice','summary_cadence','summary_time']) key where jsonb_typeof(p_preferences->key) is distinct from 'string')
    or jsonb_typeof(p_preferences->'ai_models') is distinct from 'object'
    or exists(select 1 from jsonb_each(p_preferences->'ai_models') model where model.key not in ('default','chat','review','agents','imports','organize','artifacts','titles','voice_call') or jsonb_typeof(model.value)<>'string' or length(model.value#>>'{}') not between 1 and 200)
    or jsonb_typeof(p_preferences->'ai_data_scopes') is distinct from 'array'
    or jsonb_typeof(p_preferences->'muted_insight_types') is distinct from 'array'
    or coalesce(p_preferences->>'artifact_scalable_data','snapshot') not in ('snapshot','live')
    or coalesce(p_preferences->>'log_retention','14') not in ('7','14','30','90','forever')
    or coalesce(p_preferences->>'exchange_rates','daily') not in ('daily','manual') then
    raise exception 'Invalid preference field types' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(p_preferences->'ai_data_scopes') value where jsonb_typeof(value)<>'string')
    or exists(select 1 from jsonb_array_elements(p_preferences->'muted_insight_types') value where jsonb_typeof(value)<>'string')
    or not exists(select 1 from pg_catalog.pg_timezone_names where name=p_preferences->>'timezone') then
    raise exception 'Invalid timezone or preference list' using errcode='22023';
  end if;
  preferences:=jsonb_populate_record(null::public.workspace_settings,p_preferences);
  update public.workspaces set display_currency=p_display_currency where id=p_workspace_id;
  insert into public.workspace_settings(workspace_id,timezone,locale,theme,voice,ai_models,ai_data_scopes,muted_insight_types,summary_cadence,summary_time,artifact_scalable_data,log_retention,exchange_rates,updated_at)
    values(p_workspace_id,preferences.timezone,preferences.locale,preferences.theme,preferences.voice,preferences.ai_models,preferences.ai_data_scopes,preferences.muted_insight_types,preferences.summary_cadence,preferences.summary_time,coalesce(preferences.artifact_scalable_data,'snapshot'),coalesce(preferences.log_retention,'14'),coalesce(preferences.exchange_rates,'daily'),now())
    on conflict(workspace_id) do update set timezone=excluded.timezone,locale=excluded.locale,theme=excluded.theme,voice=excluded.voice,ai_models=excluded.ai_models,
      ai_data_scopes=excluded.ai_data_scopes,muted_insight_types=excluded.muted_insight_types,summary_cadence=excluded.summary_cadence,summary_time=excluded.summary_time,
      artifact_scalable_data=excluded.artifact_scalable_data,log_retention=excluded.log_retention,exchange_rates=excluded.exchange_rates,updated_at=excluded.updated_at;
end;
$$;

create function public.rate_in_force(p_workspace_id uuid, p_from text, p_to text, p_on date)
returns numeric language sql stable security definer set search_path = '' as $$
  with leg as (
    select side.code, coalesce((select r.rate_text::numeric from public.fx_rates r where r.workspace_id = p_workspace_id
      and r.from_currency = 'EUR' and r.to_currency = side.code and r.rate_date <= p_on order by r.rate_date desc limit 1), case when side.code = 'EUR' then 1 end) as per_euro
    from (values (p_from), (p_to)) side(code)
  )
  select (select per_euro from leg where code = p_to) / (select per_euro from leg where code = p_from)
$$;
revoke all on function public.rate_in_force(uuid, text, text, date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.link_transactions(p_operation text, p_primary_id uuid, p_expected_version integer, p_other_id uuid, p_other_version integer, p_fx_rate_id uuid, p_fees jsonb, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.transactions%rowtype; b public.transactions%rowtype; rate public.fx_rates%rowtype; prior public.transaction_links%rowtype; fee jsonb; normalized jsonb:='[]'; fee_id uuid; fee_amount bigint; fee_category uuid; principal_a numeric; principal_b numeric; equivalent numeric; refunded numeric; evidence jsonb; input jsonb; before_rows jsonb; after_rows jsonb; link uuid:=gen_random_uuid(); changes public.transactions%rowtype; reference numeric; moved numeric;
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
$function$;

CREATE OR REPLACE FUNCTION public.reserve_goal_funds(p_goal_id uuid, p_account_id uuid, p_amount_minor text, p_expected_version integer, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare account public.accounts%rowtype; goal public.goals%rowtype; allocation public.goal_allocations%rowtype; prior public.goal_reservation_events%rowtype;
  amount bigint; old_amount bigint:=0; old_version integer:=0; evidence jsonb; timezone text; others numeric; event_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_amount_minor is null or p_amount_minor !~ '^[0-9]{1,19}$' or p_expected_version is null or p_expected_version<0 or p_request_id is null then raise exception 'Invalid reservation' using errcode='22023'; end if;
  begin amount:=p_amount_minor::bigint; exception when numeric_value_out_of_range then raise exception 'Reservation amount out of range' using errcode='22023'; end;
  select * into account from public.accounts where id=p_account_id and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Account not found' using errcode='P0002'; end if;
  select * into goal from public.goals where id=p_goal_id and workspace_id=account.workspace_id for share;
  if not found then raise exception 'Goal not found' using errcode='P0002'; end if;
  select * into prior from public.goal_reservation_events where workspace_id=account.workspace_id and request_id=p_request_id;
  if found then
    if prior.after->>'goal_id' is distinct from p_goal_id::text or prior.after->>'account_id' is distinct from p_account_id::text or prior.after->>'amount_minor' is distinct from amount::text or (prior.before->>'version')::integer is distinct from p_expected_version then raise exception 'Request reused for another reservation' using errcode='22023'; end if;
    return jsonb_build_object('eventId',prior.id,'allocationId',prior.allocation_id,'version',prior.after->'version','undone',prior.undone_at is not null);
  end if;
  select * into allocation from public.goal_allocations where goal_id=p_goal_id and account_id=p_account_id for update;
  if found then old_amount:=allocation.amount_minor; old_version:=allocation.version; end if;
  if old_version is distinct from p_expected_version then raise exception 'Reservation changed; refresh before saving' using errcode='PT409'; end if;
  -- Releasing reservations needs no new funding evidence, including after the account/goal changes.
  if amount>old_amount then
    if account.type not in ('checking','savings','cash','wallet') or goal.status<>'active' then raise exception 'Reserve only liquid cash for an active goal' using errcode='22023'; end if;
    select public.workspace_time_zone(account.workspace_id) into timezone;
    evidence:=public.reservation_balance_evidence(account.id,clock_timestamp(),timezone);
    if evidence->>'status'<>'current' then raise exception 'A current unambiguous dated balance is required before reserving cash' using errcode='22023'; end if;
    select coalesce(sum(amount_minor),0) into others from public.goal_allocations where account_id=account.id and workspace_id=account.workspace_id and goal_id<>goal.id;
    if amount>(evidence->>'amount_minor')::numeric-(evidence->>'pending_hold_minor')::numeric-others then raise exception 'Reservation exceeds current unreserved cash after pending holds' using errcode='22003'; end if;
  end if;
  insert into public.goal_allocations(workspace_id,goal_id,account_id,amount_minor,version) values(account.workspace_id,goal.id,account.id,amount,old_version+1)
    on conflict(goal_id,account_id) do update set amount_minor=excluded.amount_minor,version=excluded.version returning * into allocation;
  insert into public.goal_reservation_events(workspace_id,allocation_id,actor_id,before,after,request_id)
    values(account.workspace_id,allocation.id,auth.uid(),jsonb_build_object('amount_minor',old_amount::text,'version',old_version),
      jsonb_build_object('goal_id',goal.id,'account_id',account.id,'amount_minor',amount::text,'version',allocation.version),p_request_id) returning id into event_id;
  return jsonb_build_object('eventId',event_id,'allocationId',allocation.id,'version',allocation.version,'undone',false);
end;
$function$;
