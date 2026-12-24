import { Bookmark, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { control, outlineButton } from "@/components/form-styles";
import { deleteTransactionView, renameTransactionView, saveTransactionView, updateTransactionViewFilters } from "./actions";
import type { SaveInput } from "./validate";

type SavedViewRow = { id: string; name: string; created_at: string; version: number };

const menuButton = "block w-full rounded-md px-2 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground";

export function SavedViewsPanel({ views, activeViewId, saveDefaults, disableSave }: { views: SavedViewRow[]; activeViewId: string | null; saveDefaults: SaveInput; disableSave?: boolean }) {
  const filterInputs = Object.entries(saveDefaults).map(([name, value]) => value !== undefined ? <input key={name} type="hidden" name={name} value={value} /> : null);
  const identity = (view: SavedViewRow) => <><input type="hidden" name="viewId" value={view.id} /><input type="hidden" name="version" value={view.version} /><input type="hidden" name="requestId" value={randomUUID()} /></>;
  const filtered = Object.keys(saveDefaults).some(key => key !== "sort");
  return <section aria-label="Saved views">
    {views.length > 0 && <ul>{views.map(view => <li key={view.id} className="group/view relative">
      <Link className={`flex h-9 items-center gap-2 rounded-lg pl-2 pr-10 text-[13.5px] hover:bg-muted ${view.id === activeViewId ? "bg-muted font-medium" : ""}`} href={`/money/transactions?view=${view.id}`} aria-current={view.id === activeViewId ? "page" : undefined}><Bookmark className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate">{view.name}</span></Link>
      <details className="open:pb-2"><summary aria-label={`Manage ${view.name}`} className="absolute right-1 top-1 grid size-7 cursor-pointer list-none place-items-center rounded-md text-muted-foreground hover:bg-foreground/10 hover:text-foreground [&::-webkit-details-marker]:hidden"><MoreHorizontal className="size-4" aria-hidden="true" /></summary>
        <div className="px-2 pt-1">
          <form action={renameTransactionView} className="mb-1 flex gap-1.5">{identity(view)}
            <input name="name" defaultValue={view.name} aria-label={`Rename saved view ${view.name}`} maxLength={80} required className={`${control} flex-1`} />
            <button className={outlineButton}>Rename</button>
          </form>
          {!disableSave && filtered ? <form action={updateTransactionViewFilters}>{identity(view)}{filterInputs}<button aria-label={`Update filters for saved view ${view.name}`} className={menuButton}>Use current filters</button></form> : null}
          <form action={deleteTransactionView}>{identity(view)}<button aria-label={`Delete saved view ${view.name}`} className={`${menuButton} hover:text-danger`}>Delete</button></form>
        </div>
      </details>
    </li>)}</ul>}
    {!disableSave && filtered ? <form action={saveTransactionView} className="flex gap-1.5 p-2">{filterInputs}
      <input name="name" required maxLength={80} placeholder="Name this view" aria-label="Saved view name" className={`${control} flex-1`} />
      <button className={outlineButton}>Save view</button>
    </form> : null}
    {!views.length && !filtered && <p className="px-2 py-1.5 text-[13px] text-muted-foreground">Filter first, then save it here.</p>}
  </section>;
}
