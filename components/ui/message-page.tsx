import type { ReactNode } from "react";

export function MessagePage({ title, children, actions }: { title: string; children?: ReactNode; actions: ReactNode }) {
  return <main className="mx-auto flex min-h-[70dvh] w-full max-w-lg flex-col items-start justify-center px-6 py-16">
    <h1 className="display-figure text-[34px] leading-tight">{title}</h1>
    {children && <div className="mt-2 text-muted-foreground">{children}</div>}
    <div className="mt-6 flex flex-wrap items-center gap-2">{actions}</div>
  </main>;
}
