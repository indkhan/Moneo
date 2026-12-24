"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function ScrollToCurrent({ label, className, children }: { label?: string; className: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const current = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (nav.current && current) nav.current.scrollLeft = current.offsetLeft - nav.current.offsetLeft - 20;
  });
  return <nav ref={nav} aria-label={label} className={className}>{children}</nav>;
}
