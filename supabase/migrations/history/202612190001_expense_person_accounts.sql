create function public.set_expense_person_account(p_person uuid, p_iban text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_person public.expense_people;
  v_identity public.organize_identities;
  v_owner_name text;
begin
  select * into v_person from public.expense_people where id = p_person and public.owns_workspace(workspace_id) for update;
  if not found then raise exception 'Person not found' using errcode='P0002'; end if;
  if p_iban is null then
    update public.organize_identities i set person_id = null, updated_at = now()
      where i.workspace_id = v_person.workspace_id and i.person_id = v_person.id
        and exists(select 1 from public.organize_identity_aliases a where a.identity_id = i.id and a.alias_type = 'iban');
    return;
  end if;
  if p_iban !~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,30}$' then raise exception 'Check the IBAN' using errcode='22023'; end if;
  if exists(select 1 from public.own_account_identifiers where workspace_id = v_person.workspace_id and iban = p_iban)
    or exists(select 1 from public.bank_connection_accounts where workspace_id = v_person.workspace_id and upper(replace(iban,' ','')) = p_iban)
    then raise exception 'That IBAN is one of your own accounts' using errcode='22023'; end if;
  select i.* into v_identity from public.organize_identity_aliases a join public.organize_identities i on i.id = a.identity_id
    where a.workspace_id = v_person.workspace_id and a.alias_type = 'iban' and a.value = p_iban for update of i;
  if not found then
    insert into public.organize_identities(workspace_id,kind,display_name,person_id,created_by)
      values(v_person.workspace_id,'person',v_person.name,v_person.id,'owner') returning * into v_identity;
    insert into public.organize_identity_aliases(workspace_id,identity_id,alias_type,value)
      values(v_person.workspace_id,v_identity.id,'iban',p_iban);
    return;
  end if;
  if v_identity.kind in ('own_account','internal') then raise exception 'That IBAN is one of your own accounts' using errcode='22023'; end if;
  if v_identity.person_id is distinct from v_person.id and v_identity.person_id is not null then
    select name into v_owner_name from public.expense_people where id = v_identity.person_id;
    raise exception 'That IBAN already belongs to %', v_owner_name using errcode='22023';
  end if;
  update public.organize_identities set person_id = v_person.id, updated_at = now() where id = v_identity.id;
end $$;

revoke all on function public.set_expense_person_account(uuid,text) from public, anon;
grant execute on function public.set_expense_person_account(uuid,text) to authenticated;
