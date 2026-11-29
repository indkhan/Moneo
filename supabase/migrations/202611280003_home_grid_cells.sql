alter table public.dashboard_layouts add column cells jsonb not null default '{}'::jsonb,
  add constraint dashboard_layouts_cells_check check (jsonb_typeof(cells) = 'object');

alter table public.artifact_card_versions add column suggested_w smallint, add column suggested_h smallint, add column legacy_size text,
  add constraint artifact_card_versions_suggested_w_check check (suggested_w between 1 and 12),
  add constraint artifact_card_versions_suggested_h_check check (suggested_h between 1 and 12),
  add constraint artifact_card_versions_suggested_check check ((suggested_w is null) = (suggested_h is null)),
  add constraint artifact_card_versions_legacy_size_check check (legacy_size in ('S','M','L','XL'));

create function public.card_size_cells(p_size text) returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('w', case p_size when 'S' then 4 when 'M' then 6 when 'L' then 8 when 'XL' then 12 end, 'h', 5)
  where p_size in ('S','M','L','XL')
$$;

create function public.legacy_home_cells(p_workspace_id uuid) returns jsonb language sql stable set search_path='' as $$
  with layout as (select items, sizes from public.dashboard_layouts where workspace_id = p_workspace_id),
  builtin(key, w, h) as (values ('overview',8,7),('insights',8,6),('upcoming',4,7),('spending',8,6),('budgets',4,6),('accounts',4,6),
    ('agents',12,4),('history',12,4),('recent',6,5),('planning',4,5),('goals',4,4)),
  shown as (
    select b.key, case when layout.sizes ? b.key then public.card_size_cells(layout.sizes->>b.key) || jsonb_build_object('h', b.h)
      else jsonb_build_object('w', b.w, 'h', b.h) end as cells
    from layout cross join unnest(layout.items) as item(key) join builtin b on b.key = item.key
    union all
    select 'card:' || c.id::text, public.card_size_cells(c.size)
    from layout cross join public.artifact_cards c join public.artifacts a on a.id = c.artifact_id and a.workspace_id = c.workspace_id
    where c.workspace_id = p_workspace_id and c.deleted_at is null and a.deleted_at is null
      and (c.published_version is not null or 'card:' || c.id::text = any(layout.items))
  )
  select case when exists (select 1 from layout) then coalesce((select jsonb_object_agg(key, cells) from shown where cells ? 'w' and jsonb_typeof(cells->'w') = 'number'), '{}'::jsonb) end
$$;

update public.dashboard_layouts set cells = public.legacy_home_cells(workspace_id);
update public.artifact_card_versions v set suggested_w = (public.card_size_cells(c.size)->>'w')::smallint, suggested_h = 5, legacy_size = c.size
from public.artifact_cards c where c.id = v.card_id and c.workspace_id = v.workspace_id;

create function public.card_suggested_cells(p_card public.artifact_cards, p_version integer) returns jsonb language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object('w', v.suggested_w, 'h', v.suggested_h) from public.artifact_card_versions v
    where v.card_id = p_card.id and v.workspace_id = p_card.workspace_id and v.version = p_version and v.suggested_w is not null), public.card_size_cells(p_card.size))
$$;

create function public.publish_home_card(p_card_id uuid, p_target_version integer, p_expected_published integer default null, p_expected_layout_version integer default null)
returns integer language plpgsql set search_path='' as $$
declare
  card public.artifact_cards%rowtype;
  target public.artifact_card_versions%rowtype;
  layout public.dashboard_layouts%rowtype;
  key text := 'card:' || p_card_id::text;
  next_items text[];
  next_cells jsonb;
  suggested jsonb;
  at integer;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='28000'; end if;
  select * into card from public.artifact_cards where id = p_card_id and deleted_at is null for update;
  if not found then raise exception 'Card not found' using errcode='P0002'; end if;
  select * into target from public.artifact_card_versions where card_id = card.id and workspace_id = card.workspace_id and version = p_target_version;
  if not found then raise exception 'That card version is not available' using errcode='P0002'; end if;
  if card.published_version is distinct from p_expected_published and card.published_version is distinct from p_target_version then
    raise exception 'Home changed in another tab; reload before publishing' using errcode='PT409';
  end if;
  select * into layout from public.dashboard_layouts where workspace_id = card.workspace_id for update;
  if not found then raise exception 'Home layout not found' using errcode='P0002'; end if;
  if p_expected_layout_version is not null and layout.version <> p_expected_layout_version then
    raise exception 'Home changed in another tab; reload' using errcode='PT409';
  end if;
  next_items := layout.items;
  if not key = any(next_items) then
    if cardinality(next_items) >= 50 then raise exception 'Home is full; hide a widget on Home first' using errcode='PT409'; end if;
    at := coalesce(array_position(next_items, 'overview'), 0);
    next_items := next_items[1:at] || key || next_items[at + 1:];
  end if;
  suggested := public.card_suggested_cells(card, p_target_version);
  next_cells := layout.cells;
  if card.published_version is null or not next_cells ? key
    or (card.published_version <> p_target_version and suggested is distinct from public.card_suggested_cells(card, card.published_version)) then
    next_cells := next_cells || jsonb_build_object(key, suggested);
  end if;
  update public.artifact_cards set published_version = p_target_version, title = target.title, updated_at = now() where id = card.id;
  if next_items is distinct from layout.items or next_cells is distinct from layout.cells then
    update public.dashboard_layouts set items = next_items, cells = next_cells, version = layout.version + 1, updated_at = now()
    where workspace_id = layout.workspace_id;
    return layout.version + 1;
  end if;
  return layout.version;
end;
$$;

create function public.unpublish_home_card(p_card_id uuid, p_expected_layout_version integer default null)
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
  if not has_layout or not (key = any(layout.items) or layout.cells ? key) then return coalesce(layout.version, 0); end if;
  update public.dashboard_layouts set items = array_remove(layout.items, key), cells = layout.cells - key, version = layout.version + 1, updated_at = now()
  where workspace_id = layout.workspace_id;
  return layout.version + 1;
end;
$$;

revoke all on function public.card_size_cells(text), public.legacy_home_cells(uuid), public.card_suggested_cells(public.artifact_cards, integer),
  public.publish_home_card(uuid, integer, integer, integer), public.unpublish_home_card(uuid, integer) from public, anon;
revoke all on function public.legacy_home_cells(uuid) from authenticated;
grant execute on function public.card_size_cells(text), public.card_suggested_cells(public.artifact_cards, integer),
  public.publish_home_card(uuid, integer, integer, integer), public.unpublish_home_card(uuid, integer) to authenticated;
