import Link from "next/link";

export function pageWindow(page: number, pageCount: number, size = 5): number[] {
  const start = Math.max(1, Math.min(page - Math.floor(size / 2), pageCount - size + 1));
  return Array.from({ length: Math.min(size, pageCount) }, (_, index) => start + index);
}

export function LedgerPagination({ page, pageCount, href }: { page: number; pageCount: number; href: (page: number) => string }) {
  if (pageCount <= 1) return null;
  const base = "inline-flex h-10 min-w-9 items-center justify-center rounded-lg px-2.5 text-[13px] lg:h-8 lg:min-w-8";
  const step = (label: string, to: number, disabled: boolean) => disabled
    ? <span aria-disabled="true" className={`${base} text-muted-foreground/50`}>{label}</span>
    : <Link href={href(to)} className={`${base} text-muted-foreground hover:bg-muted hover:text-foreground`}>{label}</Link>;
  return <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-0.5">
    {step("Previous", page - 1, page === 1)}
    {page > 3 && pageCount > 5 && step("1", 1, false)}
    {pageWindow(page, pageCount).map(number => number === page
      ? <span key={number} aria-current="page" className={`${base} bg-muted font-medium`}>{number}</span>
      : <Link key={number} href={href(number)} aria-label={`Page ${number}`} className={`${base} text-muted-foreground hover:bg-muted hover:text-foreground`}>{number}</Link>)}
    {page < pageCount - 2 && pageCount > 5 && step(String(pageCount), pageCount, false)}
    {step("Next", page + 1, page >= pageCount)}
  </nav>;
}
