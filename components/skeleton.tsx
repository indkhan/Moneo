import { cn } from "@/lib/utils";

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden="true" className={cn("rounded-md bg-muted motion-safe:animate-pulse", className)} style={style} />;
}

function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return <div aria-hidden="true" className={cn("space-y-2", className)}>
    {Array.from({ length: lines }, (_, index) => <Skeleton key={index} className={cn("h-3.5", index === lines - 1 && lines > 1 ? "w-3/5" : "w-full")} />)}
  </div>;
}

export function SkeletonCard({ className, lines = 2 }: { className?: string; lines?: number }) {
  return <div aria-hidden="true" className={cn("space-y-4", className)}>
    <Skeleton className="h-4 w-1/3" />
    <SkeletonText lines={lines} />
  </div>;
}

export function SkeletonTable({ rows = 6, className }: { rows?: number; className?: string }) {
  return <div aria-hidden="true" className={cn("space-y-1", className)}>{Array.from({ length: rows }, (_, row) => <div key={row} className="flex h-12 items-center gap-3"><Skeleton className="size-8 rounded-[9px]" /><Skeleton className="h-3.5" style={{ width: `${28 + (row * 13) % 24}%` }} /><Skeleton className="ml-auto h-3.5 w-16" /></div>)}</div>;
}
