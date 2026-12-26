import { Plus } from 'lucide-react';
import { requireWorkspace } from '@/lib/auth';
import { MAX_ORGANIZATION_RULES, organizationDescriptionKey, organizationDisplayName } from '@/lib/import/organization';
import { SafeForm } from '@/components/safe-form';
import { control, fieldLabel, ghostButton, primaryButton } from '@/components/form-styles';
import { CategoryTile } from '@/components/ui/category';
import { Drawer } from '@/components/ui/drawer';
import { Empty, Page, PageHeader, Section, listRow } from '@/components/ui/page';
import { addRuleSafely, toggleRuleSafely } from './actions';

export const metadata = { title: "Rules" };

export default async function OrganizationPage() {
  const { supabase, workspace } = await requireWorkspace();
  const [merchants, categories, rules, recent] = await Promise.all([
    supabase.from('merchants').select('id,name').eq('workspace_id', workspace.id).order('name').limit(501),
    supabase.from('categories').select('id,name').eq('workspace_id', workspace.id).order('name').limit(501),
    supabase.from('organization_rules').select('id,description_key,merchant_id,category_id,enabled,version').eq('workspace_id', workspace.id).order('description_key').limit(MAX_ORGANIZATION_RULES + 1),
    supabase.from('transactions').select('description').eq('workspace_id', workspace.id).neq('kind', 'transfer').order('posted_on', { ascending: false }).limit(500),
  ]);
  if (merchants.error || categories.error || rules.error) throw merchants.error ?? categories.error ?? rules.error;
  if (merchants.data.length > 500 || categories.data.length > 500 || rules.data.length > MAX_ORGANIZATION_RULES) throw new Error('Organization target coverage exceeded; use Transactions for manual correction');
  const merchantName = (id: string | null) => id ? merchants.data.find(row => row.id === id)?.name ?? 'a removed merchant' : null;
  const categoryName = (id: string | null) => id ? categories.data.find(row => row.id === id)?.name ?? 'a removed category' : null;
  const payees = [...new Set((recent.data ?? []).map(row => organizationDisplayName(organizationDescriptionKey(row.description))).filter(name => name.length >= 3 && !name.endsWith('…')))].sort();
  return <Page>
    <PageHeader path="/money/organization" actions={<Drawer trigger={<><Plus className="size-4" aria-hidden="true" />New rule</>} triggerClassName={primaryButton} title="New rule">
      <SafeForm action={addRuleSafely} className="grid gap-4">
        <label className={fieldLabel}>When the payee is<input name="payee" required minLength={3} maxLength={500} list="rule-payees" autoComplete="off" className={control} /></label>
        <datalist id="rule-payees">{payees.map(name => <option key={name} value={name} />)}</datalist>
        <label className={fieldLabel}>Put it in<select name="category" required defaultValue="" className={control}><option value="" disabled>Choose a category</option>{categories.data.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        <button className={primaryButton}>Add rule</button>
      </SafeForm></Drawer>} />
    <Section title="Rules">
      {rules.data.length ? <ul>{[...rules.data].sort((a, b) => Number(b.enabled) - Number(a.enabled)).map(rule => {
        const name = merchantName(rule.merchant_id) ?? organizationDisplayName(rule.description_key), category = categoryName(rule.category_id);
        return <li key={rule.id} className={`${listRow} group ${rule.enabled ? '' : 'opacity-60'}`}><CategoryTile name={category} />
          <span className="min-w-0 flex-1" title={rule.description_key}><span className="block truncate font-medium">{name}</span><span className="block truncate text-[13px] text-muted-foreground">{category ?? 'No category'}{rule.enabled ? '' : ' · off'}</span></span>
          <SafeForm action={toggleRuleSafely} className={rule.enabled ? 'lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100' : ''}><input type="hidden" name="key" value={rule.description_key} /><input type="hidden" name="merchant" value={rule.merchant_id ?? ''} /><input type="hidden" name="category" value={rule.category_id ?? ''} /><input type="hidden" name="version" value={rule.version} /><input type="hidden" name="enabled" value={String(!rule.enabled)} /><button aria-label={(rule.enabled ? 'Disable' : 'Enable') + ' rule for ' + name} className={ghostButton}>{rule.enabled ? 'Turn off' : 'Turn on'}</button></SafeForm></li>;
      })}</ul> : <Empty>No rules yet.</Empty>}
    </Section>
  </Page>;
}
