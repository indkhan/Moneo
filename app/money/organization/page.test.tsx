import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { requireWorkspace } from '@/lib/auth';
import Page from './page';

vi.mock('@/lib/auth', () => ({ requireWorkspace: vi.fn() }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const calls: unknown[][] = [];

function client() {
  const from = (table: string) => {
    const q = {
      select: () => q,
      eq: (...args: unknown[]) => { calls.push([table, ...args]); return q; },
      neq: () => q,
      order: () => q,
      limit: () => q,
      then: (resolve: (v: unknown) => unknown) => resolve({
        data: table === 'categories' ? [{ id: id(20), name: 'Groceries' }]
          : table === 'organization_rules' ? [{ id: id(30), description_key: 'northstar market', merchant_id: null, category_id: id(20), enabled: true, version: 1 }]
          : [],
        error: null,
      }),
    };
    return q;
  };
  return { from };
}

beforeEach(() => { vi.resetAllMocks(); calls.length = 0; });

it('renders workspace-scoped rules', async () => {
  vi.mocked(requireWorkspace).mockResolvedValue({ supabase: client(), workspace: { id: id(10), locale: 'en-US', timezone: 'UTC' } } as never);
  const html = renderToStaticMarkup(await Page());
  expect(html).toContain('Northstar Market');
  expect(html).toContain('Groceries');
  for (const table of ['categories', 'merchants', 'organization_rules', 'transactions']) expect(calls).toContainEqual([table, 'workspace_id', id(10)]);
});
