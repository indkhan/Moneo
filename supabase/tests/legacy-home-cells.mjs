import assert from "node:assert/strict";

export const LEGACY_HOME_MIGRATION = "202611280003_home_grid_cells.sql";

const OWNER = "00000000-0000-4000-8000-00000000c001";
const OTHER_OWNER = "00000000-0000-4000-8000-00000000c009";
const WITH_LAYOUT = `(select id from public.workspaces where owner_id = '${OWNER}')`;
const WITHOUT_LAYOUT = `(select id from public.workspaces where owner_id = '${OTHER_OWNER}')`;
const ARTIFACT = "00000000-0000-4000-8000-00000000c004";
const ON_HOME = "00000000-0000-4000-8000-00000000c005";
const MISSING = "00000000-0000-4000-8000-00000000c006";
const DRAFT = "00000000-0000-4000-8000-00000000c007";
const GONE = "00000000-0000-4000-8000-00000000c008";
const card = id => `card:${id}`;

export async function seedLegacyHome(tx, isolated) {
  await tx.unsafe(isolated(`
    insert into auth.users(id, email) values ('${OWNER}', 'legacy-home@example.invalid'), ('${OTHER_OWNER}', 'legacy-home-empty@example.invalid');
    insert into public.workspaces(owner_id) select id from auth.users where id in ('${OWNER}', '${OTHER_OWNER}') on conflict (owner_id) do nothing;
    insert into public.artifacts(id, workspace_id, title) values ('${ARTIFACT}', ${WITH_LAYOUT}, 'Legacy');
    insert into public.artifact_cards(id, workspace_id, artifact_id, title, size, published_version, deleted_at) values
      ('${ON_HOME}', ${WITH_LAYOUT}, '${ARTIFACT}', 'On Home', 'L', null, null),
      ('${MISSING}', ${WITH_LAYOUT}, '${ARTIFACT}', 'Missing from items', 'S', null, null),
      ('${DRAFT}', ${WITH_LAYOUT}, '${ARTIFACT}', 'Draft', 'M', null, null),
      ('${GONE}', ${WITH_LAYOUT}, '${ARTIFACT}', 'Deleted', 'XL', null, now());
    insert into public.artifact_card_versions(workspace_id, card_id, version, title, kind, source, compiled, prompt)
      select ${WITH_LAYOUT}, id, 1, title, 'code', 'x', 'x', 'x' from public.artifact_cards where artifact_id = '${ARTIFACT}';
    update public.artifact_cards set published_version = 1 where id in ('${ON_HOME}', '${MISSING}', '${GONE}');
    insert into public.dashboard_layouts(workspace_id, items, sizes) values (${WITH_LAYOUT},
      array['overview', '${card(ON_HOME)}', 'accounts', 'goals', 'recent', '${card(GONE)}', 'tool:old'],
      '{"overview": "XL", "accounts": "XXL", "goals": 7, "budgets": "L"}'::jsonb);
  `));
}

export async function checkLegacyHome(tx, isolated) {
  const [layout] = await tx.unsafe(isolated(`select cells from public.dashboard_layouts where workspace_id = ${WITH_LAYOUT}`));
  assert.deepEqual(layout?.cells, {
    overview: { w: 12, h: 7 }, recent: { w: 6, h: 5 }, [card(ON_HOME)]: { w: 8, h: 5 }, [card(MISSING)]: { w: 4, h: 5 },
  }, "Backfill keeps saved order and widths, drops hidden widths, malformed sizes, drafts and deleted cards, and sizes cards from their letter");
  assert.equal((await tx.unsafe(isolated(`select 1 from public.dashboard_layouts where workspace_id = ${WITHOUT_LAYOUT}`))).length, 0, "A workspace without a layout row keeps reading defaults");
  const versions = await tx.unsafe(isolated(`select c.id, v.suggested_w, v.suggested_h, v.legacy_size from public.artifact_card_versions v join public.artifact_cards c on c.id = v.card_id where c.artifact_id = '${ARTIFACT}' order by c.id`));
  assert.deepEqual(versions.map(row => [row.id, row.suggested_w, row.suggested_h, row.legacy_size]),
    [[ON_HOME, 8, 5, "L"], [MISSING, 4, 5, "S"], [DRAFT, 6, 5, "M"], [GONE, 12, 5, "XL"]], "Existing versions are sized from their card's letter and keep it for the legacy adapter");
}
