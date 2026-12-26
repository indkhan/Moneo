create table public.customizations (
  workspace_id uuid primary key references public.workspace_settings(workspace_id) on delete cascade,
  document jsonb not null check (jsonb_typeof(document) = 'object' and octet_length(document::text) <= 100000),
  version integer not null default 1 check (version > 0),
  updated_at timestamptz not null default now()
);

create table public.customization_versions (
  workspace_id uuid not null references public.customizations(workspace_id) on delete cascade,
  version integer not null check (version > 0),
  document jsonb not null check (jsonb_typeof(document) = 'object' and octet_length(document::text) <= 100000),
  summary text not null check (char_length(summary) between 1 and 300),
  source text not null check (source in ('owner', 'ai')),
  name text check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now(),
  primary key (workspace_id, version)
);

alter table public.customizations enable row level security;
alter table public.customization_versions enable row level security;
create policy own_customizations on public.customizations for all to authenticated
  using (public.owns_workspace(workspace_id)) with check (public.owns_workspace(workspace_id));
create policy own_customization_versions on public.customization_versions for all to authenticated
  using (public.owns_workspace(workspace_id)) with check (public.owns_workspace(workspace_id));
revoke all on public.customizations, public.customization_versions from public, anon;
grant select, insert, update on public.customizations to authenticated;
grant select, insert, update, delete on public.customization_versions to authenticated;

create function public.save_customization(p_expected_version integer, p_document jsonb, p_summary text, p_source text)
returns integer language plpgsql set search_path = '' as $$
declare
  ws uuid;
  saved integer;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  select id into ws from public.workspaces where owner_id = auth.uid();
  if ws is null then raise exception 'Workspace unavailable' using errcode = 'P0002'; end if;
  if p_expected_version = 0 then
    insert into public.customizations (workspace_id, document) values (ws, p_document)
      on conflict (workspace_id) do nothing returning version into saved;
  else
    update public.customizations set document = p_document, version = version + 1, updated_at = now()
      where workspace_id = ws and version = p_expected_version returning version into saved;
  end if;
  if saved is null then raise exception 'The app was customized somewhere else' using errcode = 'PT409'; end if;
  insert into public.customization_versions (workspace_id, version, document, summary, source)
    values (ws, saved, p_document, p_summary, p_source);
  delete from public.customization_versions
    where workspace_id = ws and name is null and version <= saved - 60;
  return saved;
end;
$$;
revoke all on function public.save_customization(integer, jsonb, text, text) from public, anon;
grant execute on function public.save_customization(integer, jsonb, text, text) to authenticated;

-- Choosing a theme in Settings wins over one the owner asked for earlier.
create function public.settings_theme_wins() returns trigger language plpgsql set search_path = '' as $$
begin
  update public.customizations set document = document #- '{look,appearance}', version = version + 1, updated_at = now()
    where workspace_id = new.workspace_id and document #> '{look,appearance}' is not null;
  return new;
end;
$$;
revoke all on function public.settings_theme_wins() from public, anon;
create trigger settings_theme_wins after update of theme on public.workspace_settings
  for each row when (old.theme is distinct from new.theme) execute function public.settings_theme_wins();
