-- An account number says whose account it is, and a shared name does not.
CREATE OR REPLACE FUNCTION public.resolve_organize_identities(p_workspace uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item jsonb; alias jsonb; found_identity uuid; tx public.transactions%rowtype; resolved integer:=0; created integer:=0; numbered boolean;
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
    numbered := exists(select 1 from jsonb_array_elements(item->'aliases') a where a->>'type'='iban');
    for alias in select value from jsonb_array_elements(item->'aliases') loop
      select a.identity_id into found_identity from public.organize_identity_aliases a join public.organize_identities i on i.id=a.identity_id
        where a.workspace_id=p_workspace and a.alias_type=alias->>'type' and a.value=alias->>'value'
          and (not numbered or a.alias_type in ('iban','creditor_id') or (i.kind='own_account')=(item->>'kind'='own_account'));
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

-- What a payee was before its number turned out to be the owner's, for when that is taken back.
alter table public.organize_identities add column before_own jsonb;

create or replace function public.know_own_iban(p_workspace_id uuid, p_iban text) returns void
language sql security definer set search_path = '' as $$
  update public.organize_identities i set kind = 'own_account', person_id = null, before_own = jsonb_build_object('kind', i.kind, 'person_id', i.person_id), updated_at = now()
  from public.organize_identity_aliases a
  where p_iban is not null and a.workspace_id = p_workspace_id and a.alias_type = 'iban' and a.value = p_iban and i.id = a.identity_id and i.kind not in ('own_account', 'internal');
$$;

create function public.own_identifier_forgotten() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.organize_identities i set kind = i.before_own->>'kind', before_own = null, updated_at = now(),
    person_id = (select p.id from public.expense_people p where p.workspace_id = i.workspace_id and p.id = (i.before_own->>'person_id')::uuid)
  from public.organize_identity_aliases a
  where a.workspace_id = old.workspace_id and a.alias_type = 'iban' and a.value = old.iban and i.id = a.identity_id and i.kind = 'own_account' and i.before_own is not null
    and not exists (select 1 from public.bank_connection_accounts b where b.workspace_id = old.workspace_id and upper(replace(b.iban, ' ', '')) = old.iban);
  return null;
end $$;
create trigger own_account_identifiers_forgotten after delete on public.own_account_identifiers for each row execute function public.own_identifier_forgotten();
revoke all on function public.own_identifier_forgotten() from public, anon, authenticated;

-- Payments that a shared name had put under an own account are looked at again.
create temporary table own_numbers on commit drop as
  select workspace_id, iban from public.own_account_identifiers
  union select workspace_id, upper(replace(iban, ' ', '')) from public.bank_connection_accounts where iban is not null;
delete from public.organize_identity_aliases a using public.organize_identities i
  where i.id = a.identity_id and i.kind = 'own_account' and a.alias_type = 'iban'
    and not exists (select 1 from own_numbers o where o.workspace_id = a.workspace_id and o.iban = a.value)
    and not exists (select 1 from public.bank_transaction_raw r where r.workspace_id = a.workspace_id and r.own_account and r.counterparty_iban = a.value);
update public.transactions t set identity_id = null
  from public.organize_identities i, public.transaction_sources ts, public.source_transactions s, public.bank_transaction_raw r
  where i.id = t.identity_id and i.kind = 'own_account' and ts.transaction_id = t.id and s.id = ts.source_transaction_id and r.import_id = s.import_id and r.row_number = s.row_number
    and r.counterparty_iban is not null and not r.own_account and not exists (select 1 from own_numbers o where o.workspace_id = t.workspace_id and o.iban = r.counterparty_iban);
