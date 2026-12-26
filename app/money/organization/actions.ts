'use server';
import { z } from 'zod';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireWorkspace } from '@/lib/auth';
import { organizationDescriptionKey } from '@/lib/import/organization';
import { safely, type SafeState } from '@/lib/safe-action';

export async function toggleRuleSafely(_state: SafeState, form: FormData) { return safely(form, toggleRule); }
export async function addRuleSafely(_state: SafeState, form: FormData) { return safely(form, addRule); }

async function addRule(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const key = organizationDescriptionKey(z.string().trim().min(3).max(500).parse(form.get('payee')));
  if (key.length < 3) throw new Error('Type at least three letters of the payee’s name');
  const category = z.uuid('Choose a category').parse(form.get('category'));
  const existing = await supabase.from('organization_rules').select('version,merchant_id').eq('workspace_id', workspace.id).eq('description_key', key).maybeSingle();
  if (existing.error) throw existing.error;
  const { error } = await supabase.rpc('save_organization_rule', { p_workspace: workspace.id, p_key: key, p_merchant: existing.data?.merchant_id ?? null, p_category: category, p_enabled: true, p_expected_version: existing.data?.version ?? 0 });
  if (error) throw new Error(error.message);
  revalidatePath('/money/organization');
}

export async function toggleRule(form: FormData) {
  const { supabase, workspace } = await requireWorkspace();
  const { error } = await supabase.rpc('save_organization_rule', {
    p_workspace: workspace.id,
    p_key: z.string().trim().min(3).max(1000).parse(form.get('key')),
    p_merchant: form.get('merchant') ? z.uuid().parse(form.get('merchant')) : null,
    p_category: form.get('category') ? z.uuid().parse(form.get('category')) : null,
    p_enabled: z.enum(['true', 'false']).parse(form.get('enabled')) === 'true',
    p_expected_version: z.coerce.number().int().min(1).max(2147483647).parse(form.get('version')),
  });
  if (error) throw new Error(error.message);
  revalidatePath('/money/organization');
  redirect('/money/organization');
}
