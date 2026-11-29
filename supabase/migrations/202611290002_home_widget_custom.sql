alter table public.dashboard_layouts add column custom jsonb not null default '{}'::jsonb,
  add constraint dashboard_layouts_custom_check check (jsonb_typeof(custom) = 'object');

create or replace function public.unpublish_home_card(p_card_id uuid, p_expected_layout_version integer default null)
returns integer language plpgsql set search_path='' as $$
declare
  card public.artifact_cards%rowtype;
  layout public.dashboard_layouts%rowtype;
  key text := 'card:' || p_card_id::text;
  has_layout boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into card from public.artifact_cards where id = p_card_id for update;
  if not found then raise exception 'Card not found' using errcode='P0002'; end if;
  select * into layout from public.dashboard_layouts where workspace_id = card.workspace_id for update;
  has_layout := found;
  if has_layout and p_expected_layout_version is not null and layout.version <> p_expected_layout_version then
    raise exception 'Home changed in another tab; reload' using errcode='PT409';
  end if;
  update public.artifact_cards set published_version = null, updated_at = now() where id = card.id;
  if not has_layout or not (key = any(layout.items) or layout.cells ? key or layout.custom ? key) then return coalesce(layout.version, 0); end if;
  update public.dashboard_layouts set items = array_remove(layout.items, key), cells = layout.cells - key, custom = layout.custom - key, version = layout.version + 1, updated_at = now()
  where workspace_id = layout.workspace_id;
  return layout.version + 1;
end;
$$;
