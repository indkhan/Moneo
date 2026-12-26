import { z } from "zod";
import type { Db } from "@/lib/database";
import { versionedRows } from "@/lib/finance/transaction-input";
import { absMinor } from "@/lib/finance/minor";

const rowSchema = z.object({id: z.uuid(), version: z.number().int().min(0).max(2147483647), description: z.string().min(1).max(1000),
  merchantId: z.uuid().nullable(), categoryId: z.uuid().nullable(), kind: z.enum(['ordinary', 'refund', 'transfer']),
  reviewReasons: z.array(z.string().max(200)).max(20), userCorrected: z.boolean()}).strict();
export const MAX_ORGANIZATION_RULES = 2000;
export const organizationRuleSchema = z.object({id: z.uuid(), version: z.number().int().min(1), descriptionKey: z.string().min(3).max(1000),
  merchantId: z.uuid().nullable(), categoryId: z.uuid().nullable(), approvedBy: z.uuid(), enabled: z.boolean()}).strict();
const organizationKindSchema = rowSchema.shape.kind;
export type OrganizationRow = z.infer<typeof rowSchema>;
export type OrganizationRule = z.infer<typeof organizationRuleSchema>;
export type OrganizationProposal = {transactionId: string; version: number; descriptionKey: string; merchantId: string | null; categoryId: string | null;
  merchantName: string | null; basis: 'approved-rule' | 'consistent-history' | 'review-required'; financialReviewRequired: boolean; evidence: {id: string; version: number}[];
  rule?: {id: string; version: number}};
export function organizationDescriptionKey(description: string) {
  const words = description.normalize('NFKC')
    .replace(/\b[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\s+[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/gu, ' ')
    .toLocaleLowerCase('en')
    .replace(/(?:end-to-end-ref|kundenreferenz|mandatsref|gläubiger-id|sepa-basislastschrift|\d{4}-\d{2}-\d{2}t\d).*$/su, ' ')
    .replace(/\b(?:ref(?:erence)?|invoice|order|receipt|terminal)\b\s*[:#-]?\s*[a-z0-9-]*\d[a-z0-9-]*\b/gu, ' ')
    .replace(/^\s*(?:(?:card payment|pos purchase|card purchase)\s+)+/u, '')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const named = words.filter(word => word.length > 1 && !/\d/u.test(word));
  return [...new Set(named.length ? named : words.filter(word => /\p{L}/u.test(word)))].join(' ');
}
export function organizationDisplayName(key: string) {
  const words = key.split(' ').filter(Boolean);
  const name = words.slice(0, 5).map(word => word[0].toLocaleUpperCase('de') + word.slice(1)).join(' ');
  return words.length > 5 ? name + '…' : name;
}
export function organizationProposals(rows: OrganizationRow[], history: OrganizationRow[], rules: OrganizationRule[]): OrganizationProposal[] {
  z.array(rowSchema).max(50).refine(values => new Set(values.map(row => row.id)).size === values.length).parse(rows);
  z.array(rowSchema).max(2000).refine(values => new Set(values.map(row => row.id)).size === values.length).parse(history);
  z.array(organizationRuleSchema).max(MAX_ORGANIZATION_RULES).refine(values => new Set(values.filter(rule => rule.enabled).map(rule => rule.descriptionKey)).size === values.filter(rule => rule.enabled).length).parse(rules);
  const approved = new Map(rules.filter(rule => rule.enabled).map(rule => [rule.descriptionKey, rule]));
  const grouped = new Map<string, OrganizationRow[]>();
  for (const row of history) {
    const key = organizationDescriptionKey(row.description);
    if (key.length < 3 || row.kind !== 'ordinary' || row.reviewReasons.length) continue;
    const entries = grouped.get(key) ?? []; entries.push(row); grouped.set(key, entries);
  }
  const proposals: OrganizationProposal[] = [];
  for (const row of rows) {
    if (row.userCorrected || (row.merchantId && row.categoryId)) continue;
    const descriptionKey = organizationDescriptionKey(row.description), rule = approved.get(descriptionKey);
    const evidence = (grouped.get(descriptionKey) ?? []).filter(value => value.id !== row.id).sort((a, b) => a.id.localeCompare(b.id));
    const merchants = new Set(evidence.map(value => value.merchantId));
    const categories = new Set(evidence.map(value => value.categoryId));
    const merchantId = evidence.length >= 3 && merchants.size === 1 ? evidence[0].merchantId : null;
    const categoryId = evidence.length >= 3 && categories.size === 1 ? evidence[0].categoryId : null;
    proposals.push({transactionId: row.id, version: row.version, descriptionKey,
      merchantId: row.merchantId ?? rule?.merchantId ?? merchantId, categoryId: row.categoryId ?? rule?.categoryId ?? categoryId,
      merchantName: row.merchantId || rule?.merchantId || merchantId || descriptionKey.length < 3 || row.reviewReasons.length || row.kind === 'transfer' ? null : Array.from(descriptionKey).slice(0, 100).join(''),
      basis: rule ? 'approved-rule' : merchantId && categoryId ? 'consistent-history' : 'review-required',
      financialReviewRequired: row.reviewReasons.length > 0 || row.kind === 'transfer',
      evidence: evidence.map(value => ({id: value.id, version: value.version})), ...(rule ? {rule: {id: rule.id, version: rule.version}} : {})});
  }
  return proposals.sort((a, b) => Number(b.financialReviewRequired) - Number(a.financialReviewRequired) || a.transactionId.localeCompare(b.transactionId));
}

const columns='id,version,description,merchant_id,category_id,kind,review_reasons,posted_on,amount_minor::text,currency_code,status,organized_by';
export async function loadOrganizationSuggestions(db:Db,workspaceId:string,selection:unknown) {
 z.uuid().parse(workspaceId);const selected=versionedRows.parse(selection),ids=selected.map(row=>row.id);
 const [current,history,corrections,rules]=await Promise.all([
  db.from('transactions').select(columns).eq('workspace_id',workspaceId).neq('status','voided').in('id',ids),
  db.from('transactions').select(columns).eq('workspace_id',workspaceId).eq('status','posted').order('posted_on',{ascending:false}).order('id',{ascending:false}).limit(2000),
  db.from('correction_events').select('transaction_id,origin').eq('workspace_id',workspaceId).eq('undone',false).in('transaction_id',ids),
  db.from('organization_rules').select('id,version,description_key,merchant_id,category_id,approved_by,enabled').eq('workspace_id',workspaceId).order('description_key').limit(MAX_ORGANIZATION_RULES),
 ]);
 if(current.error||history.error||corrections.error||rules.error)throw current.error??history.error??corrections.error??rules.error;
 const byId=new Map(current.data.map(row=>[row.id,row]));
 if(byId.size!==selected.length||current.data.length!==byId.size||selected.some(row=>byId.get(row.id)?.version!==row.version))throw new Error('The selected history changed; reload suggestions');
 const corrected=new Set(corrections.data.filter(event=>event.origin!=='ai').map(event=>event.transaction_id));
 const toRow=(row:typeof current.data[number]):OrganizationRow=>({id:row.id,version:row.version,description:row.description,
  merchantId:row.merchant_id,categoryId:row.category_id,kind:organizationKindSchema.parse(row.kind),reviewReasons:row.review_reasons,userCorrected:corrected.has(row.id)});
 const approved=rules.data.map(rule=>organizationRuleSchema.parse({id:rule.id,version:rule.version,descriptionKey:rule.description_key,
  merchantId:rule.merchant_id,categoryId:rule.category_id,approvedBy:rule.approved_by,enabled:rule.enabled}));
 return {rows:selected.map(row=>byId.get(row.id)!),proposals:organizationProposals(current.data.map(toRow),history.data.filter(row=>row.organized_by!=='ai').map(toRow),approved),historyLimit:2000,historyCount:history.data.length};
}

export type UncategorizedGroup = { key: string; label: string; count: number; rows: { id: string; version: number }[]; suggested: string | null;
  recent: { id: string; date: string; amountMinor: string; currency: string }[] };
export type UncategorizedRow = { id: string; version: number; description: string; posted_on: string; amount_minor: string; currency_code: string; merchants: { name: string } | { name: string }[] | null };
export function groupUncategorized(rows: UncategorizedRow[], picked: Map<string, string>): UncategorizedGroup[] {
  const groups = new Map<string, UncategorizedGroup>();
  for (const row of rows) {
    const key = organizationDescriptionKey(row.description) || row.description;
    const merchant = [row.merchants].flat()[0]?.name;
    const group: UncategorizedGroup = groups.get(key) ?? { key, label: merchant ?? organizationDisplayName(key), count: 0, rows: [], suggested: null, recent: [] };
    group.count++;
    group.rows.push({ id: row.id, version: row.version });
    if (group.recent.length < 8) group.recent.push({ id: row.id, date: row.posted_on, amountMinor: row.amount_minor, currency: row.currency_code });
    group.suggested ??= picked.get(row.id) ?? null;
    groups.set(key, group);
  }
  const money = new Map([...Map.groupBy(rows, row => organizationDescriptionKey(row.description) || row.description)].map(([key, items]) => [key, items.reduce((sum, row) => sum + absMinor(BigInt(row.amount_minor)), 0n)]));
  const all = [...groups.values()].sort((a, b) => Number((money.get(b.key) ?? 0n) - (money.get(a.key) ?? 0n)) || b.count - a.count);
  const named = Map.groupBy(all, group => group.label);
  for (const group of all) if (named.get(group.label)!.length > 1) group.label = organizationDisplayName(group.key);
  return all;
}
