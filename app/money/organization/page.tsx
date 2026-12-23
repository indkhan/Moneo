import Link from 'next/link';
import {z} from 'zod';
import {jsonObject} from '@/lib/database';
import {requireWorkspace} from '@/lib/auth';
import {loadOrganizationSuggestions} from '@/lib/import/organization-loader';
import {MAX_ORGANIZATION_RULES,organizationDescriptionKey,organizationDisplayName} from '@/lib/import/organization';
import {loadLoanPayoutIds} from '@/lib/finance/iou';
import {formatMoney} from '@/lib/finance/format';
import {versionedRows} from '@/lib/finance/transaction-input';
import {SafeForm} from '@/components/safe-form';
import {displayFormat} from '@/lib/display-format';
import {Plus} from 'lucide-react';
import {control,fieldLabel,ghostButton,outlineButton,primaryButton,quietLink} from '@/components/form-styles';
import {CategoryTile} from '@/components/ui/category';
import {Drawer} from '@/components/ui/drawer';
import {Columns,Empty,Page,PageHeader,Section,listRow} from '@/components/ui/page';
import {addRuleSafely,dismissReviewSafely,toggleRuleSafely} from './actions';
import {OrganizationQueue,ApprovalForm,UndoReviewForm} from './review-form';

export const metadata = { title: "Rules" };

const snapshotSchema=z.object({id:z.uuid(),version:z.number().int().nonnegative(),description:z.string(),posted_on:z.iso.date(),amount_minor:z.string().regex(/^-?\d+$/),currency_code:z.string().regex(/^[A-Z]{3}$/),merchant_id:z.uuid().nullable(),category_id:z.uuid().nullable()}).passthrough();
export default async function OrganizationPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
 const {supabase,workspace}=await requireWorkspace();const params=await searchParams;
 const requestedReview=z.uuid().safeParse(params.review);
 const reviewId=requestedReview.success?requestedReview.data:null;
 let invalidLink=params.review!==undefined&&!requestedReview.success;
 const requestedImport=z.uuid().safeParse(params.import);
 const importId=requestedImport.success?requestedImport.data:null;
 if(params.import!==undefined&&!requestedImport.success)invalidLink=true;
 let cursor:{date:string;id:string}|null=null;
 if(params.cursor){const parts=String(params.cursor).split(':');const date=z.iso.date().safeParse(parts[0]),id=z.uuid().safeParse(parts[1]);if(parts.length===2&&date.success&&id.success)cursor={date:date.data,id:id.data};else invalidLink=true;}
 let query=supabase.from('transactions').select(importId?'id,version,posted_on,transaction_sources!inner(source_transactions!inner(import_id))':'id,version,posted_on',{count:'exact'}).eq('workspace_id',workspace.id).neq('status','voided').neq('kind','transfer').is('category_id',null);
 if(cursor)query=query.or(`posted_on.lt.${cursor.date},and(posted_on.eq.${cursor.date},id.lt.${cursor.id})`);
 if(importId)query=query.eq('transaction_sources.source_transactions.import_id',importId);
 const loans=await loadLoanPayoutIds(supabase,workspace.id);
 if(loans.size)query=query.not('id','in',`(${[...loans].join(',')})`);
 const [queue,merchants,categories,rules,reviews,selectedReview,recent]=await Promise.all([
  query.order('posted_on',{ascending:false}).order('id',{ascending:false}).limit(51),
  supabase.from('merchants').select('id,name').eq('workspace_id',workspace.id).order('name').limit(501),
  supabase.from('categories').select('id,name').eq('workspace_id',workspace.id).order('name').limit(501),
  supabase.from('organization_rules').select('id,description_key,merchant_id,category_id,enabled,version').eq('workspace_id',workspace.id).order('description_key').limit(MAX_ORGANIZATION_RULES+1),
  supabase.from('organization_reviews').select('id,status,created_at,patch,merchant_name,snapshots').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(10),
  reviewId?supabase.from('organization_reviews').select('*').eq('workspace_id',workspace.id).eq('id',reviewId).maybeSingle():{data:null,error:null},
  supabase.from('transactions').select('description').eq('workspace_id',workspace.id).neq('kind','transfer').order('posted_on',{ascending:false}).limit(500),
 ]);
 if(queue.error||merchants.error||categories.error||rules.error||reviews.error||selectedReview.error)throw queue.error??merchants.error??categories.error??rules.error??reviews.error??selectedReview.error;
 const queueRows=z.array(z.object({id:z.uuid(),version:z.number().int().nonnegative(),posted_on:z.iso.date()})).parse(queue.data);
 if(merchants.data.length>500||categories.data.length>500||rules.data.length>MAX_ORGANIZATION_RULES)throw new Error('Organization target coverage exceeded; use Transactions for manual correction');
 const queueTotal=queue.count??queueRows.length;
 const selected=queueRows.slice(0,50).map(({id,version})=>({id,version}));
 const suggestions=selected.length?await loadOrganizationSuggestions(supabase,workspace.id,selected):null;
 const items=(suggestions?.proposals??[]).map(proposal=>({proposal,row:suggestions!.rows.find(row=>row.id===proposal.transactionId)!}));
 const review=selectedReview.data;
 const snapshots=review?z.array(snapshotSchema).max(50).parse(review.snapshots):[];
 const [batch,currentRows]=await Promise.all([
  review?.batch_id?supabase.from('transaction_batches').select('undone').eq('workspace_id',workspace.id).eq('id',review.batch_id).maybeSingle():{data:null,error:null},
  review?.batch_id?supabase.from('transactions').select('id,version').eq('workspace_id',workspace.id).in('id',snapshots.map(row=>row.id)):{data:[],error:null},
 ]);
 if(batch.error||currentRows.error)throw batch.error??currentRows.error;
 const merchantName=(id:unknown)=>id?merchants.data.find(row=>row.id===id)?.name??'a removed merchant':null;
 const categoryName=(id:unknown)=>id?categories.data.find(row=>row.id===id)?.name??'a removed category':null;
 const reviewStatus:Record<string,string>={pending:'Not applied',applied:'Applied',dismissed:'Dismissed'};
 const totals:Record<string,string>={};for(const row of snapshots)totals[row.currency_code]=(BigInt(totals[row.currency_code]??'0')+BigInt(row.amount_minor)).toString();
 const last=queueRows[49],next=queueRows.length>50&&last?new URLSearchParams({...importId?{import:importId}:{},cursor:last.posted_on+':'+last.id}).toString():null;
 const patch=review?jsonObject.parse(review.patch):{};
 const patchMerchant=review?(review.merchant_name??(Object.hasOwn(patch,'merchant_id')?merchantName(patch.merchant_id)??'no merchant':undefined)):undefined;
 const patchCategory=review&&Object.hasOwn(patch,'category_id')?categoryName(patch.category_id)??'uncategorized':undefined;
 const payees=[...new Set((recent.data??[]).map(row=>organizationDisplayName(organizationDescriptionKey(row.description))).filter(name=>name.length>=3&&!name.endsWith('…')))].sort();
 const format=displayFormat(workspace.locale,workspace.timezone);
 const batchPayees=(snapshots:unknown)=>{const rows=z.array(z.object({description:z.string()})).max(50).parse(snapshots),names=[...new Set(rows.map(row=>organizationDisplayName(organizationDescriptionKey(row.description))||row.description))];return names.length>1?`${names[0]} +${names.length-1}`:names[0]??'';};
 const batchLabel=(row:{patch:unknown;merchant_name:string|null})=>{const changes=jsonObject.parse(row.patch);return [Object.hasOwn(changes,'category_id')?categoryName(changes.category_id)??'No category':null,row.merchant_name??(Object.hasOwn(changes,'merchant_id')?merchantName(changes.merchant_id)??'No merchant':null)].filter(Boolean).join(' · ');};
 const ruleItem=(rule:typeof rules.data[number])=>{
  const name=merchantName(rule.merchant_id)??organizationDisplayName(rule.description_key),category=categoryName(rule.category_id);
  return <li key={rule.id} className={`${listRow} group ${rule.enabled?'':'opacity-60'}`}><CategoryTile name={category} />
   <span className="min-w-0 flex-1" title={rule.description_key}><span className="block truncate font-medium">{name}</span><span className="block truncate text-[13px] text-muted-foreground">{category??'No category'}{rule.enabled?'':' · off'}</span></span>
   <SafeForm action={toggleRuleSafely} className={rule.enabled?'lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100':''}><input type="hidden" name="key" value={rule.description_key} /><input type="hidden" name="merchant" value={rule.merchant_id??''} /><input type="hidden" name="category" value={rule.category_id??''} /><input type="hidden" name="version" value={rule.version} /><input type="hidden" name="enabled" value={String(!rule.enabled)} /><button aria-label={(rule.enabled?'Disable':'Enable')+' rule for '+name} className={ghostButton}>{rule.enabled?'Turn off':'Turn on'}</button></SafeForm></li>;
 };
 return <Page>
  <PageHeader path="/money/organization" actions={<Drawer trigger={<><Plus className="size-4" aria-hidden="true" />New rule</>} triggerClassName={primaryButton} title="New rule">
   <SafeForm action={addRuleSafely} className="grid gap-4">
    <label className={fieldLabel}>When the payee is<input name="payee" required minLength={3} maxLength={500} list="rule-payees" autoComplete="off" className={control} /></label>
    <datalist id="rule-payees">{payees.map(name=><option key={name} value={name} />)}</datalist>
    <label className={fieldLabel}>Put it in<select name="category" required defaultValue="" className={control}><option value="" disabled>Choose a category</option>{categories.data.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    <button className={primaryButton}>Add rule</button>
   </SafeForm></Drawer>} />
  {invalidLink&&<p role="alert" className="mb-5 text-sm text-warning">That link is out of date.</p>}
  {reviewId&&!review&&<p role="alert" className="mb-5 text-sm text-warning">This batch is no longer available.</p>}
  <div className="grid grid-cols-1 gap-10">
  {review&&<section aria-label="Organization impact preview" className="rounded-2xl bg-muted/60 p-5">
   <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
    <div className="min-w-0 flex-1"><h2 className="text-[15px] font-semibold tracking-[-0.015em]">{[patchCategory,patchMerchant].filter(Boolean).join(' · ')}</h2>
     <p className="text-sm text-muted-foreground">{batch.data?.undone?'Undone':reviewStatus[review.status]??review.status} · {snapshots.length} {snapshots.length===1?'entry':'entries'} · {Object.entries(totals).map(([currency,minor])=>formatMoney(minor,currency,workspace.locale)).join('; ')}</p></div>
    {review.status==='pending'&&<SafeForm action={dismissReviewSafely}><input type="hidden" name="reviewId" value={review.id} /><button className={ghostButton}>Dismiss</button></SafeForm>}
    {review.status==='pending'&&<ApprovalForm reviewId={review.id} canSaveRule={Boolean(review.rule_key)} />}
    {review.batch_id&&!batch.data?.undone&&currentRows.data.length===snapshots.length&&<UndoReviewForm reviewId={review.id} rows={versionedRows.parse(currentRows.data)} />}
   </div>
   {review.batch_id&&!batch.data?.undone&&currentRows.data.length!==snapshots.length&&<p className="mt-2 text-sm text-muted-foreground">Can’t be undone: {snapshots.length-currentRows.data.length} of these entries no longer exist.</p>}
   <details className="mt-3 text-sm"><summary className={`cursor-pointer ${quietLink}`}>What changed</summary>
   <ul className="mt-2">{snapshots.map(row=>{
    const beforeMerchant=merchantName(row.merchant_id)??'none';
    const beforeCategory=categoryName(row.category_id)??'none';
    return <li key={row.id} className={listRow}><span className="min-w-0 flex-1"><Link className="block truncate font-medium hover:underline" href={'/money/transactions?transaction='+row.id}>{row.description}</Link>
     <span className="block text-[13px] text-muted-foreground">{`Merchant: ${beforeMerchant} → ${patchMerchant??beforeMerchant}`} · {`Category: ${beforeCategory} → ${patchCategory??beforeCategory}`}</span></span><span className="text-[13px] text-muted-foreground max-sm:hidden">{format.date(row.posted_on)}</span><span className="w-24 text-right font-medium tabular-nums">{formatMoney(row.amount_minor,row.currency_code,workspace.locale)}</span></li>;
   })}</ul></details>
  </section>}
  {(queueRows.length>0||cursor||importId)&&<Section title={queueRows.length?`${queueTotal} to sort`:'Everything is sorted'} action={importId&&<Link className={`${quietLink} pr-2`} href="/money/organization">All imports</Link>}>
   {!items.length&&queueRows.length>0&&<Empty action={<Link className={outlineButton} href="/money/transactions?category=none">Open them</Link>}>No suggestions for these yet.</Empty>}
   {items.length>0&&<OrganizationQueue key={items.map(item=>item.row.id+':'+item.row.version).join(',')} items={items} merchants={merchants.data} categories={categories.data} requestId={crypto.randomUUID()} locale={workspace.locale} dates={Object.fromEntries(items.map(({row})=>[row.posted_on,format.date(row.posted_on)]))} />}
   {(cursor||next)&&<div className="mt-3 flex gap-2">{cursor&&<Link className={outlineButton} href={'/money/organization'+(importId?'?import='+importId:'')}>Newest entries</Link>}{next&&<Link className={outlineButton} href={'/money/organization?'+next}>Older entries</Link>}</div>}
  </Section>}
  <Columns>
   <Section title="Rules">
    {rules.data.length?<ul>{[...rules.data].sort((a,b)=>Number(b.enabled)-Number(a.enabled)).map(ruleItem)}</ul>:<Empty>No rules yet.</Empty>}
   </Section>
   {reviews.data.length>0&&<Section title="Past batches">
    <ul>{reviews.data.map(row=><li key={row.id}><Link className={listRow} href={'/money/organization?review='+row.id}><span className="min-w-0 flex-1"><span className="block truncate font-medium">{batchPayees(row.snapshots)}</span><span className="block truncate text-[13px] text-muted-foreground">{batchLabel(row)}</span></span>{row.status!=='applied'&&<span className="text-[13px] text-muted-foreground">{reviewStatus[row.status]??row.status}</span>}<span className="text-[13px] text-muted-foreground">{format.date(row.created_at)}</span></Link></li>)}</ul>
   </Section>}
  </Columns>
  </div>
 </Page>;
}
