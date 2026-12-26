create or replace function public.review_recurring_series(p_decision text,p_account_id uuid,p_label text,p_cadence text,p_currency_code text,p_evidence jsonb,p_run_anchor_id uuid,p_evidence_limited boolean default false)
returns public.recurring_series language plpgsql security definer set search_path='' as $$
declare a public.accounts%rowtype; t public.transactions%rowtype; s public.recurring_series%rowtype; obligation public.financial_assumptions%rowtype;
  ids uuid[]; item jsonb; identity text; anchor date; first_id uuid; n integer; previous integer:=-1; latest_index integer;
  count_evidence integer; low bigint; high bigint; latest_amount bigint; amount_sign integer; related uuid[]; normalized text; clean text:=btrim(p_label);
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  if p_decision is null or p_decision not in ('confirmed','dismissed') or p_cadence is null or p_cadence not in ('weekly','biweekly','monthly','quarterly','yearly')
    or clean is null or length(clean) not between 1 and 200 or p_currency_code is null or p_currency_code!~'^[A-Z]{3}$' or p_evidence_limited is null then raise exception 'Invalid recurring decision' using errcode='22023'; end if;
  select * into a from public.accounts where id=p_account_id and public.owns_workspace(workspace_id);
  if not found then raise exception 'Account not found' using errcode='P0002'; end if;
  if a.currency_code<>p_currency_code then raise exception 'Account currency changed' using errcode='22023'; end if;
  if p_evidence is null or jsonb_typeof(p_evidence)<>'array' then raise exception 'Invalid source evidence' using errcode='22023'; end if;
  count_evidence:=jsonb_array_length(p_evidence);
  if count_evidence not between 3 and 1000 or (p_evidence_limited and count_evidence<>1000) then raise exception 'Evidence must list 3 to 1000 sources' using errcode='22023'; end if;
  for item in select value from jsonb_array_elements(p_evidence) loop
    if jsonb_typeof(item)<>'object' or not(item ?& array['id','version','account_id','posted_on','description','amount_minor','currency_code','status','kind','review_reasons','merchant_id'])
      or item-array['id','version','account_id','posted_on','description','amount_minor','currency_code','status','kind','review_reasons','merchant_id']<>'{}'::jsonb
      or item->>'id'!~'^[0-9a-fA-F-]{36}$' or item->>'version'!~'^[0-9]+$' then raise exception 'Invalid source receipt' using errcode='22023'; end if;
  end loop;
  select array_agg((value->>'id')::uuid) into ids from jsonb_array_elements(p_evidence);
  if (select count(distinct id) from unnest(ids) id)<>count_evidence or p_run_anchor_id is null or not(p_run_anchor_id=any(ids)) then raise exception 'Duplicate sources or missing anchor' using errcode='22023'; end if;
  perform id from public.transactions where id=any(ids) and workspace_id=a.workspace_id and account_id=a.id order by id for update;
  select * into a from public.accounts where id=p_account_id and public.owns_workspace(workspace_id) for update;
  if not found or a.currency_code<>p_currency_code then raise exception 'Account changed' using errcode='PT409'; end if;
  if (select count(*) from public.transactions where id=any(ids) and workspace_id=a.workspace_id and account_id=a.id)<>count_evidence then raise exception 'Evidence not found' using errcode='P0002'; end if;
  for t in select * from public.transactions where id=any(ids) and workspace_id=a.workspace_id and account_id=a.id order by posted_on,id loop
    select value into item from jsonb_array_elements(p_evidence) where value->>'id'=t.id::text;
    if item is distinct from public.recurring_evidence_snapshot(t)||jsonb_build_object('version',t.version) then raise exception 'Source changed; reload before deciding' using errcode='PT409'; end if;
    if t.status<>'posted' or t.kind<>'ordinary' or cardinality(t.review_reasons)<>0 or t.currency_code<>p_currency_code or t.amount_minor=0 then raise exception 'Source not eligible' using errcode='22023'; end if;
    if t.merchant_id is not null and not exists(select 1 from public.merchants where id=t.merchant_id and workspace_id=a.workspace_id) then raise exception 'Merchant not owned' using errcode='P0002'; end if;
    if anchor is null then anchor:=t.posted_on; first_id:=t.id; identity:=public.recurring_merchant_identity(t); amount_sign:=sign(t.amount_minor); low:=t.amount_minor; high:=t.amount_minor; end if;
    if identity<>public.recurring_merchant_identity(t) or sign(t.amount_minor)<>amount_sign then raise exception 'Sources do not share merchant and direction' using errcode='22023'; end if;
    low:=least(low,t.amount_minor); high:=greatest(high,t.amount_minor); latest_amount:=t.amount_minor;
    n:=public.recurring_period_index(anchor,p_cadence,t.posted_on);
    if n is null or n<=previous or (previous>=0 and n-previous>3 and not(p_evidence_limited and previous=0)) then raise exception 'Sources do not support this calendar run' using errcode='22023'; end if;
    previous:=n; latest_index:=n;
  end loop;
  if first_id<>p_run_anchor_id or (high::numeric-low::numeric)*100>greatest(abs(low::numeric),abs(high::numeric))*15 then raise exception 'Anchor or amount band does not match evidence' using errcode='22023'; end if;
  normalized:=lower(regexp_replace(clean,'\s+',' ','g'));
  select array_agg(distinct r.id) into related from public.recurring_series r where r.workspace_id=a.workspace_id and r.account_id=a.id and r.currency_code=p_currency_code and
    (r.run_anchor_id=p_run_anchor_id or exists(select 1 from public.recurring_series_transactions e where e.series_id=r.id and e.transaction_id=any(ids)) or
      (r.run_anchor_id is null and r.normalized_label=normalized and r.cadence=p_cadence));
  if cardinality(related)>1 then
    if p_decision<>'dismissed' then raise exception 'Sources overlap several reviewed runs; review schedules in Plan' using errcode='22023'; end if;
  elsif cardinality(related)=1 then
    select * into s from public.recurring_series where id=related[1] for update;
    if s.cadence<>p_cadence then
      if p_decision<>'dismissed' then raise exception 'Sources already belong to another cadence' using errcode='22023'; end if;
      s:=null;
    else
      if s.assumption_id is not null then
        select * into obligation from public.financial_assumptions where id=s.assumption_id and workspace_id=a.workspace_id for update;
        if not found then raise exception 'Owned schedule not found' using errcode='P0002'; end if;
      end if;
      if obligation.source='user' then update public.recurring_series set status=p_decision where id=s.id returning * into s; return s; end if;
      if s.run_anchor_id is not null and s.run_anchor_id<>p_run_anchor_id and not s.evidence_invalidated then
        if p_decision<>'dismissed' then raise exception 'Original anchor outside this candidate; review existing schedule in Plan' using errcode='22023'; end if;
        s:=null;
        obligation:=null;
      end if;
    end if;
  end if;
  if s.id is null and p_decision='dismissed' then
    select * into s from public.recurring_series where workspace_id=a.workspace_id and account_id=a.id and normalized_label='run:'||p_run_anchor_id::text and cadence=p_cadence and currency_code=p_currency_code for update;
    if s.id is not null and s.assumption_id is not null then
      select * into obligation from public.financial_assumptions where id=s.assumption_id and workspace_id=a.workspace_id for update;
      if not found then raise exception 'Owned schedule not found' using errcode='P0002'; end if;
      if obligation.source='user' then update public.recurring_series set status=p_decision where id=s.id returning * into s; return s; end if;
    end if;
  end if;
  if p_decision='confirmed' and exists(select 1 from public.recurring_series r join public.financial_assumptions f on f.id=r.assumption_id and f.workspace_id=r.workspace_id
    where r.workspace_id=a.workspace_id and r.account_id=a.id and r.currency_code=p_currency_code and r.id is distinct from s.id and
      r.merchant_identity=identity and f.enabled and f.confirmed and f.removed_at is null and
      sign(r.amount_min_minor)=amount_sign and greatest(abs(r.amount_min_minor::numeric),abs(low::numeric))*15>=abs(r.amount_min_minor::numeric-low::numeric)*100) then
    raise exception 'An active schedule already covers this merchant and amount; review it in Plan before confirming another run' using errcode='22023';
  end if;
  if s.id is null then
    insert into public.recurring_series(workspace_id,account_id,label,normalized_label,cadence,currency_code,amount_min_minor,amount_max_minor,occurrences,confidence,status,run_anchor_id,merchant_identity)
    values(a.workspace_id,a.id,clean,'run:'||p_run_anchor_id::text,p_cadence,p_currency_code,low,high,count_evidence,null,p_decision,p_run_anchor_id,identity) returning * into s;
  else
    update public.recurring_series set label=clean,run_anchor_id=p_run_anchor_id,merchant_identity=identity,amount_min_minor=low,amount_max_minor=high,occurrences=count_evidence,confidence=null,status=p_decision,
      evidence_invalidated=false,evidence_baseline=null,assumption_restore=null,invalidated_assumption_version=null where id=s.id returning * into s;
  end if;
  if p_decision='confirmed' then
    if obligation.id is null then
      insert into public.financial_assumptions(workspace_id,account_id,kind,name,amount_minor,currency_code,cadence,starts_on,schedule_anchor_on,recurring_evidence_eligible,source,confidence,confirmed,enabled)
      values(a.workspace_id,a.id,case when latest_amount>0 then 'income' else 'expense' end,clean,latest_amount,p_currency_code,p_cadence,public.recurring_scheduled_date(anchor,p_cadence,latest_index),anchor,true,'recurring_confirmed',null,true,true) returning * into obligation;
      update public.recurring_series set assumption_id=obligation.id where id=s.id returning * into s;
    else
      update public.financial_assumptions set amount_minor=latest_amount,cadence=p_cadence,starts_on=public.recurring_scheduled_date(anchor,p_cadence,latest_index),schedule_anchor_on=anchor,
        confirmed=true,enabled=true,confidence=null,recurring_evidence_eligible=true where id=obligation.id;
    end if;
  elsif obligation.id is not null then update public.financial_assumptions set enabled=false where id=obligation.id; end if;
  delete from public.recurring_series_transactions where series_id=s.id and workspace_id=a.workspace_id;
  insert into public.recurring_series_transactions(series_id,transaction_id,workspace_id) select s.id,id,a.workspace_id from unnest(ids) id;
  return s;
end;
$$;
