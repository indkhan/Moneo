alter table public.imports add column attention_dismissed_at timestamptz;
alter table public.background_jobs add column attention_dismissed_at timestamptz;
alter table public.chat_requests add column attention_dismissed_at timestamptz;

create function public.dismiss_attention_item(p_kind text, p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare updated integer := 0;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if p_kind is null or p_id is null or p_kind not in ('import', 'analysis', 'chat') then
    raise exception 'Invalid attention item' using errcode = '22023';
  end if;
  if p_kind = 'import' then
    update public.imports set attention_dismissed_at = now()
      where id = p_id and public.owns_workspace(workspace_id) and status = 'failed' and attention_dismissed_at is null;
    get diagnostics updated = row_count;
  elsif p_kind = 'analysis' then
    update public.background_jobs set attention_dismissed_at = now()
      where id = p_id and public.owns_workspace(workspace_id) and kind = 'financial_review' and status = 'failed' and attention_dismissed_at is null;
    get diagnostics updated = row_count;
  else
    update public.chat_requests set attention_dismissed_at = now()
      where id = p_id and public.owns_workspace(workspace_id) and status = 'failed' and attention_dismissed_at is null;
    get diagnostics updated = row_count;
  end if;
  return updated > 0;
end;
$$;
revoke all on function public.dismiss_attention_item(text, uuid) from public, anon;
grant execute on function public.dismiss_attention_item(text, uuid) to authenticated;
