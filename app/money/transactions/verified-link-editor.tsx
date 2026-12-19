"use client";
import { useState } from "react";
import { verifiedLinkSafely } from "./actions";
import { SafeForm } from "@/components/safe-form";
import { amountControl, control, fieldLabel, primaryButton, quietLink } from "@/components/form-styles";
import { parseManualAmount } from "@/lib/finance/transaction-input";
import { formatMoney as formatCurrency } from "@/lib/finance/format";
import { comparisonMinor, transferPrincipal, type LinkRate } from "@/lib/finance/verified-links";
export type LinkPosting = { id: string; version: number; posted_on: string; description: string; amount_minor: string; currency_code: string };
export function VerifiedLinkEditor({ primary, candidates, rates, categories, operation, query, locale }: { primary:LinkPosting; candidates:LinkPosting[]; rates:(LinkRate & {id:string;rate_date:string;source:string})[]; categories:{id:string;name:string}[]; operation:"transfer"|"refund"; query:string;locale?:string }) {
  const formatMoney=(amount:Parameters<typeof formatCurrency>[0],currency:string)=>formatCurrency(amount,currency,locale);
  const [requestId]=useState(()=>crypto.randomUUID()); const [otherId,setOtherId]=useState(""); const [rateId,setRateId]=useState(""); const [amounts,setAmounts]=useState(["0","0"]);
  const [treatments,setTreatments]=useState<("included"|"additional")[]>(["included","included"]); const [notes,setNotes]=useState(["",""]); const [categoryIds,setCategoryIds]=useState(["",""]);
  const [reviewed,setReviewed]=useState(false);
  const other=candidates.find(row=>row.id===otherId);
  const needsRate=Boolean(other)&&other?.currency_code!==primary.currency_code;
  const rate=needsRate?rates.find(rate=>rate.id===rateId)??null:null;
  let preview=""; let valid=false; let fees: {transaction_id:string;fee_minor:string;treatment:string;category_id:string|null;note:string}[]=[];
  try {
    if(other) {
      const postings=[primary,other]; const values=postings.map((row,index)=>parseManualAmount(amounts[index],row.currency_code));
      if(values.some(value=>value<0n)) throw new Error("Fee amounts must be nonnegative");
      fees=values.flatMap((amount,index)=>amount===0n?[]:[{transaction_id:postings[index].id,fee_minor:amount.toString(),treatment:treatments[index],category_id:categoryIds[index]||null,note:notes[index].trim()}]);
      if(fees.some(fee=>!fee.note)) throw new Error("Document the source evidence for each fee");
      if(needsRate && (!rate || rate.rate_date>(operation==="refund"?primary.posted_on:[primary.posted_on,other.posted_on].sort()[1]))) throw new Error("Choose matching dated FX evidence");
      if(operation==="transfer") {
        const a=transferPrincipal(BigInt(primary.amount_minor),values[0],treatments[0]); const b=transferPrincipal(BigInt(other.amount_minor),values[1],treatments[1]);
        const compared=comparisonMinor(a,primary.currency_code,other.currency_code,rate);
        if(compared!==b) throw new Error(`Principals differ: comparison ${formatMoney(compared,other.currency_code)} versus ${formatMoney(b,other.currency_code)}`);
        preview=`Neither side counts as income or spending.${fees.length?` Fees stay as expenses: ${fees.map(fee=>formatMoney(fee.fee_minor,postings.find(row=>row.id===fee.transaction_id)!.currency_code)).join(" + ")}.`:""}${fees.some(fee=>fee.treatment==="additional")?" Additional fees also lower the account balance.":""}`;
      } else {
        const equivalent=comparisonMinor(BigInt(primary.amount_minor),primary.currency_code,other.currency_code,rate);
        preview=`Refund stays ${formatMoney(primary.amount_minor,primary.currency_code)} in its own month. Counts as ${formatMoney(equivalent,other.currency_code)} against the purchase.`;
      }
      valid=true;
    }
  } catch(error) { preview=error instanceof Error?error.message:"Review the posting evidence"; }
  const changed=()=>setReviewed(false);
  const update=<Value,>(list:Value[],set:(next:Value[])=>void,index:number,value:Value)=>{set(list.map((item,i)=>i===index?value:item));changed();};
  return <SafeForm action={verifiedLinkSafely} className="flex flex-col gap-3">
    <input type="hidden" name="id" value={primary.id}/><input type="hidden" name="version" value={primary.version}/><input type="hidden" name="otherVersion" value={other?.version??""}/><input type="hidden" name="operation" value={operation}/><input type="hidden" name="requestId" value={requestId}/><input type="hidden" name="query" value={query}/><input type="hidden" name="fees" value={JSON.stringify(operation==="transfer"?fees:[])}/>
    <label className={fieldLabel}>{operation==="transfer"?"Other side":"Original purchase"}<select name="otherId" required value={otherId} onChange={event=>{setOtherId(event.target.value);changed();}} className={`${control} w-full`}><option value="">{candidates.length?"Choose a transaction":"None found"}</option>{candidates.map(row=><option key={row.id} value={row.id}>{row.posted_on} · {row.description} · {formatMoney(row.amount_minor,row.currency_code)}</option>)}</select></label>
    {other&&<a href={`/money/transactions?transaction=${other.id}`} target="_blank" rel="noopener noreferrer" className={`${quietLink} self-start`}>Open it in a new tab ↗</a>}
    {needsRate?<label className={fieldLabel}>Exchange rate<select name="fxRateId" value={rateId} onChange={event=>{setRateId(event.target.value);changed();}} className={`${control} w-full`}><option value="">Choose a saved rate</option>{rates.map(rate=><option key={rate.id} value={rate.id}>{rate.rate_date} · {rate.from_currency}/{rate.to_currency} {rate.rate_text} · {rate.source}</option>)}</select></label>:<input type="hidden" name="fxRateId" value=""/>}
    {operation==="transfer" && [primary,other].map((row,index)=>row&&<details key={row.id} className="min-w-0"><summary className={`${quietLink} cursor-pointer truncate`}>Fee on {row.description}</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <label className={fieldLabel}>Fee ({row.currency_code})<input value={amounts[index]} onChange={event=>update(amounts,setAmounts,index,event.target.value)} inputMode="decimal" className={amountControl}/></label>
        <label className={fieldLabel}>Charged<select value={treatments[index]} onChange={event=>update(treatments,setTreatments,index,event.target.value as "included"|"additional")} className={control}><option value="included">Inside this amount</option><option value="additional">Separately, on top</option></select></label>
        <label className={fieldLabel}>Fee category<select value={categoryIds[index]} onChange={event=>update(categoryIds,setCategoryIds,index,event.target.value)} className={control}><option value="">Uncategorized</option>{categories.map(category=><option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <label className={fieldLabel}>Where the fee is shown<input value={notes[index]} maxLength={500} onChange={event=>update(notes,setNotes,index,event.target.value)} className={control}/></label>
      </div>
    </details>)}
    {preview&&<p role="status" className={`text-sm ${valid?"text-muted-foreground":"text-danger"}`}>{preview}</p>}
    {other&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirmed" value="true" checked={reviewed} onChange={event=>setReviewed(event.target.checked)}/>I checked both records</label>}
    <button disabled={!valid||!reviewed} className={`${primaryButton} self-start`}>Link {operation}</button>
  </SafeForm>;
}
