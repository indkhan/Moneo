import { beforeEach, expect, it, vi } from 'vitest';
import { requireWorkspace } from '@/lib/auth';
import { toggleRule } from './actions';

const rpc = vi.fn();
vi.mock('@/lib/auth', () => ({ requireWorkspace: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error('REDIRECT ' + url); } }));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function form(values: Record<string, string>) { const result = new FormData(); for (const [key, value] of Object.entries(values)) result.set(key, value); return result; }

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireWorkspace).mockResolvedValue({ supabase: { rpc }, workspace: { id: id(10) } } as never);
  rpc.mockResolvedValue({ data: null, error: null });
});

it('uses owned version guards for rule toggles', async () => {
  await expect(toggleRule(form({ key: 'northstar market', merchant: id(21), category: id(20), version: '2', enabled: 'false' }))).rejects.toThrow('REDIRECT /money/organization');
  expect(rpc).toHaveBeenLastCalledWith('save_organization_rule', { p_workspace: id(10), p_key: 'northstar market', p_merchant: id(21), p_category: id(20), p_enabled: false, p_expected_version: 2 });
});
