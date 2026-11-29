create or replace function public.card_suggested_cells(p_card public.artifact_cards, p_version integer) returns jsonb language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object('w', v.suggested_w, 'h', v.suggested_h) from public.artifact_card_versions v
    where v.card_id = p_card.id and v.workspace_id = p_card.workspace_id and v.version = p_version and v.suggested_w is not null), jsonb_build_object('w', 6, 'h', 5))
$$;

drop function public.legacy_home_cells(uuid);
drop function public.card_size_cells(text);

alter table public.dashboard_layouts drop constraint dashboard_layouts_sizes_check, drop column sizes;
alter table public.artifact_cards drop column size;
