'use client';
import { useActionState,useRef,useState} from 'react';
import {Sparkles} from 'lucide-react';
import {createReview,applyReview,undoReview} from './actions';
import {formatMoney} from '@/lib/finance/format';
import {CategoryTile} from '@/components/ui/category';
import {control,fieldLabel,ghostButton,outlineButton,primaryButton} from '@/components/form-styles';
import {listRow} from '@/components/ui/page';
import type {OrganizationProposal} from '@/lib/import/organization';

type Row={id:string;version:number;description:string;posted_on:string;amount_minor:string;currency_code:string};
type Target={id:string;name:string};
type Item={row:Row;proposal:OrganizationProposal};
function choice(targets:Target[],name:string):[string,string]{
 const trimmed=name.trim();if(!trimmed)return ['keep',''];
 const found=targets.find(target=>target.name.toLowerCase()===trimmed.toLowerCase());
 return found?[found.id,'']:['new',trimmed];
}
export function groupedByDescription<T extends { row: { description: string; posted_on: string } }>(items: T[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) { const key = item.row.description.trim().toLocaleLowerCase("en"); groups.set(key, [...(groups.get(key) ?? []), item]); }
  return [...groups.values()].map(group => [...group].sort((a, b) => b.row.posted_on.localeCompare(a.row.posted_on)));
}

export function OrganizationQueue({items,merchants,categories,requestId,locale,dates={}}:{items:Item[];merchants:Target[];categories:Target[];requestId:string;locale:string;dates?:Record<string,string>}) {
 const [state,action,pending]=useActionState(createReview,{});
 const [selected,setSelected]=useState<string[]>([]);
 const [merchant,setMerchant]=useState('');
 const [category,setCategory]=useState('');
 const [assistance,setAssistance]=useState('');
 const [providerBusy,setProviderBusy]=useState(false);
 const draftRevision=useRef(0);
 const nameOf=(targets:Target[],id:string|null)=>id?targets.find(target=>target.id===id)?.name??'':'';
 const suggestion=(proposal:Pick<OrganizationProposal,'merchantId'|'merchantName'|'categoryId'>)=>[proposal.merchantName??nameOf(merchants,proposal.merchantId),nameOf(categories,proposal.categoryId)];
 const fill=(proposal:Pick<OrganizationProposal,'merchantId'|'merchantName'|'categoryId'>)=>{const [m,c]=suggestion(proposal);setMerchant(m);setCategory(c);};
 const rows=items.filter(item=>selected.includes(item.row.id)).map(({row:{id,version}})=>({id,version}));
 const [merchantValue,merchantName]=choice(merchants,merchant);
 const [categoryValue,categoryName]=choice(categories,category);
 const toggle=(ids:string[],on:boolean)=>{draftRevision.current++;setSelected(on?[...new Set([...selected,...ids])]:selected.filter(id=>!ids.includes(id)));};
 function applySuggestion(proposal:OrganizationProposal){
  const key=JSON.stringify(suggestion(proposal));draftRevision.current++;
  setSelected([...new Set([...selected,...items.filter(item=>JSON.stringify(suggestion(item.proposal))===key).map(item=>item.row.id)])]);
  if(items.some(item=>selected.includes(item.row.id)&&JSON.stringify(suggestion(item.proposal))!==key))setAssistance('Added to your selection. Their suggestions differ, so choose the category and merchant yourself.');
  else{setAssistance('');fill(proposal);}
 }
 async function requestSuggestions(){
  const requestedRevision=draftRevision.current;
  setProviderBusy(true);setAssistance('');
  try{
   const response=await fetch('/api/money/organization/suggestions',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(25000),body:JSON.stringify({rows,useProvider:true})});
   const body=await response.json() as {proposals?:OrganizationProposal[];providerStatus?:string;notice?:string};
   if(draftRevision.current!==requestedRevision){setAssistance('Your draft changed while AI was thinking. Ask again if you want.');return;}
   if(!response.ok||body.providerStatus!=='available'){setAssistance(body.notice??'AI suggestions are unavailable right now.');return;}
   const candidates=(body.proposals??[]).filter(candidate=>selected.includes(candidate.transactionId)&&candidate.basis==='provider-suggestion');
   const choices=new Set(candidates.map(candidate=>JSON.stringify([candidate.merchantId,candidate.merchantName,candidate.categoryId])));
   if(candidates.length&&candidates.length===selected.length&&choices.size===1){fill(candidates[0]);setAssistance('Filled in by AI. Check it, then apply.');}
   else setAssistance(candidates.length?'AI suggestions differ across the selection. Select fewer entries.':'No AI suggestions were returned.');
  }catch{setAssistance('AI suggestions are unavailable right now.');}
  finally{setProviderBusy(false);}
 }
 const chosen=items.filter(item=>selected.includes(item.row.id));
 const keys=new Set(chosen.map(item=>item.proposal.descriptionKey));
 const ruleKey=keys.size===1&&[...keys][0].length>=3?[...keys][0]:null;
 const similarCount=(proposal:OrganizationProposal)=>{const key=JSON.stringify(suggestion(proposal));return items.filter(item=>JSON.stringify(suggestion(item.proposal))===key).length;};
 const noTarget=merchantValue==='keep'&&categoryValue==='keep';
 const created=[categoryName&&`category “${categoryName}”`,merchantName&&`merchant “${merchantName}”`].filter(Boolean).join(' and ');
 return <form action={action}>
  <input type="hidden" name="rows" value={JSON.stringify(rows)} />
  <input type="hidden" name="requestId" value={requestId} />
  <input type="hidden" name="merchant" value={merchantValue} /><input type="hidden" name="merchantName" value={merchantName} />
  <input type="hidden" name="category" value={categoryValue} /><input type="hidden" name="categoryName" value={categoryName} />
  {items.length>1&&<label className="flex min-h-9 items-center gap-3 text-[13px] text-muted-foreground"><input ref={node=>{if(node)node.indeterminate=selected.length>0&&selected.length<items.length;}} type="checkbox" checked={selected.length===items.length} onChange={event=>toggle(items.map(item=>item.row.id),event.target.checked)} />Select all</label>}
  <ul>{groupedByDescription(items).map(group=>{const [{row,proposal}]=group,ids=group.map(item=>item.row.id),hint=suggestion(proposal).filter(Boolean).join(' · '),on=ids.every(id=>selected.includes(id));
   return <li key={row.id}>
    <div className={`${listRow} ${on?'bg-muted':''}`}>
     <input type="checkbox" aria-label={group.length>1?`${row.description}: all ${group.length}`:'Select '+row.description+', '+row.posted_on+', '+formatMoney(row.amount_minor,row.currency_code,locale)} checked={on} onChange={event=>toggle(ids,event.target.checked)} />
     <CategoryTile name={nameOf(categories,proposal.categoryId)||null} />
     <span className="min-w-0 flex-1"><a className="block truncate font-medium hover:underline" title={row.description} href={'/money/transactions?transaction='+row.id}>{row.description}</a>
      <span className="block truncate text-[13px] text-muted-foreground">{group.length>1?`${group.length} payments`:dates[row.posted_on]??row.posted_on}{group.some(item=>item.proposal.financialReviewRequired)&&<span className="text-warning"> · amount needs a check</span>}</span></span>
     {hint&&<button type="button" aria-label={`Select ${similarCount(proposal)} like this: ${hint}`} onClick={()=>applySuggestion(proposal)} className={`${outlineButton} max-w-48 max-sm:max-w-32`}><span className="truncate">{hint}</span></button>}
     <span className="w-22 shrink-0 text-right font-medium tabular-nums">{group.length>1?'':formatMoney(row.amount_minor,row.currency_code,locale)}</span>
    </div>
    {group.length>1&&<details className="pl-13 text-[13px]"><summary className="cursor-pointer text-muted-foreground">Each one</summary><ul className="py-1">{group.map(item=><li key={item.row.id} className="flex min-h-9 items-center gap-3"><input type="checkbox" aria-label={'Select '+item.row.description+', '+item.row.posted_on+', '+formatMoney(item.row.amount_minor,item.row.currency_code,locale)} checked={selected.includes(item.row.id)} onChange={event=>toggle([item.row.id],event.target.checked)} /><a className="flex-1 hover:underline" href={'/money/transactions?transaction='+item.row.id}>{dates[item.row.posted_on]??item.row.posted_on}</a><span className="tabular-nums">{formatMoney(item.row.amount_minor,item.row.currency_code,locale)}</span></li>)}</ul></details>}
   </li>;})}</ul>
  <div id="organize-controls" className={`sticky bottom-shelf mb-4 z-10 mt-3 flex-wrap items-end gap-3 rounded-2xl border border-border bg-card p-3 shadow-[0_12px_48px_-12px_rgb(0_0_0/0.25)] max-lg:bottom-[calc(5rem+env(safe-area-inset-bottom))] ${selected.length?'flex':'hidden'}`}>
   <label className={`${fieldLabel} min-w-36 flex-1`}>Category<input name="categorySearch" list="organize-categories" value={category} onChange={event=>{draftRevision.current++;setCategory(event.target.value);}} maxLength={100} placeholder="Keep" className={control} /></label>
   <label className={`${fieldLabel} min-w-36 flex-1`}>Merchant<input name="merchantSearch" list="organize-merchants" value={merchant} onChange={event=>{draftRevision.current++;setMerchant(event.target.value);}} maxLength={100} placeholder="Keep" className={control} /></label>
   <datalist id="organize-categories">{categories.map(target=><option key={target.id} value={target.name} />)}</datalist>
   <datalist id="organize-merchants">{merchants.map(target=><option key={target.id} value={target.name} />)}</datalist>
   <button type="button" aria-label="Suggest with AI" disabled={providerBusy||pending||!rows.length} onClick={requestSuggestions} className={ghostButton}><Sparkles className="size-4" aria-hidden="true" />{providerBusy?'Thinking…':'Suggest'}</button>
   <button disabled={pending||providerBusy||!rows.length||noTarget} className={primaryButton}>{pending?'Applying…':rows.length?`Apply to ${rows.length}`:'Apply'}</button>
   {ruleKey&&<label className="flex basis-full items-center gap-2 text-sm"><input type="checkbox" name="saveRule" value="true" />Always do this for “{ruleKey}”</label>}
   {created&&<p className="basis-full text-[13px] text-muted-foreground">Adds new {created}</p>}
   {assistance&&<p role="status" className="basis-full text-sm">{assistance}</p>}
   {state.error&&<p role="alert" className="basis-full text-sm text-danger">{state.error}{state.reviewId&&<> <a className="underline" href={'/money/organization?review='+state.reviewId}>Open the saved batch</a></>}</p>}
   <p role="status" className="sr-only">{selected.length} selected</p>
  </div>
 </form>;
}
export function ApprovalForm({reviewId,canSaveRule}:{reviewId:string;canSaveRule:boolean}) {
 const [state,action,pending]=useActionState(applyReview,{});
 return <form action={action} className="flex flex-wrap items-center gap-3">
  <input type="hidden" name="reviewId" value={reviewId} />
  <input type="hidden" name="confirmed" value="true" />
  {canSaveRule&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" name="saveRule" value="true" />Always do this</label>}
  {state.error&&<p role="alert" className="basis-full text-sm text-danger">{state.error}</p>}
  <button disabled={pending} className={primaryButton}>{pending?'Applying…':'Apply'}</button>
 </form>;
}
export function UndoReviewForm({reviewId,rows}:{reviewId:string;rows:{id:string;version:number}[]}) {
 const [state,action,pending]=useActionState(undoReview,{});
 return <form action={action}><input type="hidden" name="reviewId" value={reviewId} /><input type="hidden" name="rows" value={JSON.stringify(rows)} />
  {state.error&&<p role="alert" className="mb-2 text-sm text-danger">{state.error}</p>}
  <button disabled={pending} className={outlineButton}>{pending?'Undoing…':'Undo this batch'}</button>
 </form>;
}
