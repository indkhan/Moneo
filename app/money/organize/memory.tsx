import { Pencil } from "lucide-react";
import { control, fieldLabel, primaryButton } from "@/components/form-styles";
import { SafeForm } from "@/components/safe-form";
import { CategoryTile } from "@/components/ui/category";
import { Drawer } from "@/components/ui/drawer";
import { iconButton } from "@/components/ui/inspector";
import { Empty, Section, listRow } from "@/components/ui/page";
import { MEANING_LABELS, type Meaning } from "@/lib/organize/meaning-labels";
import type { MemoryEntry } from "@/lib/organize/surfaces";
import { editMemorySafely, removeMemorySafely } from "./actions";
import { Action, Pick } from "./parts";

type Options = { id: string; name: string }[];
type Created = { id: string; name: string; owner_touched: boolean }[];

export function Memory({ entries, categories, merchants, aiCategories, aiMerchants }: { entries: MemoryEntry[]; categories: Options; merchants: Options; aiCategories: Created; aiMerchants: Created }) {
  const name = (id: string | null, list: Options) => (id && list.find(item => item.id === id)?.name) || null;
  const created = (title: string, items: Created) => items.length > 0 && <Section title={title}>
    <ul className="flex flex-wrap gap-1.5 text-[13px]">{items.map(item => <li key={item.id} className={`rounded-full bg-muted px-2.5 py-1 ${item.owner_touched ? "" : "text-muted-foreground"}`}>{item.name}</li>)}</ul>
  </Section>;
  return <>
    {entries.length === 0 ? <Empty>Tell Moneo what a payee is and it remembers it here.</Empty>
      : <ul aria-label="Remembered payees">{entries.map(entry => {
        const category = name(entry.categoryId, categories), merchant = name(entry.merchantId, merchants);
        const summary = [category, merchant === entry.identityName ? null : merchant, entry.incoming && `Money in: ${MEANING_LABELS[entry.incoming as Meaning].toLowerCase()}`, entry.purpose].filter(Boolean).join(" · ");
        return <li key={entry.id}><section aria-label={`Memory for ${entry.identityName}`} className={`group ${listRow} py-2`}>
          <CategoryTile name={category} />
          <div className="min-w-0 flex-1" title={entry.examples.join("\n")}>
            <h2 className="truncate font-medium">{entry.identityName}</h2>
            <p className="truncate text-[13px] text-muted-foreground">{summary || "Nothing set"}{entry.source === "owner" ? "" : " · noted by AI"}</p>
          </div>
          <span className="shrink-0 text-[13px] text-muted-foreground">{entry.covered} {entry.covered === 1 ? "payment" : "payments"}</span>
          <Drawer trigger={<Pencil className="size-4" aria-hidden="true" />} triggerLabel={`Edit ${entry.identityName}`} triggerClassName={iconButton} title={entry.identityName}>
            <SafeForm action={editMemorySafely} className="grid gap-4">
              <input type="hidden" name="identity" value={entry.identityId} />
              <label className={fieldLabel}>Category<Pick name="category" label={`Category for ${entry.identityName}`} options={categories} empty="No category" value={entry.categoryId} /></label>
              <label className={fieldLabel}>Merchant<Pick name="merchant" label={`Merchant for ${entry.identityName}`} options={merchants} empty="No merchant" value={entry.merchantId} /></label>
              <label className={fieldLabel}>What it is for<input name="purpose" aria-label={`What ${entry.identityName} is for`} defaultValue={entry.purpose ?? ""} maxLength={200} className={control} /></label>
              <button aria-label={`Save memory for ${entry.identityName}`} className={primaryButton}>Save</button>
            </SafeForm>
            <div className="mt-6"><Action action={removeMemorySafely} fields={[["memory", entry.id]]} label="Forget this payee" name={`Remove memory for ${entry.identityName}`} look="ghost" /></div>
          </Drawer>
        </section></li>;
      })}</ul>}
    {created("Categories AI added", aiCategories)}
    {created("Merchants AI added", aiMerchants)}
  </>;
}
