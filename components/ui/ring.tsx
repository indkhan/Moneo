export function Ring({ share, className = "size-8", tone = "stroke-foreground" }: { share: number; className?: string; tone?: string }) {
  const around = 2 * Math.PI * 15;
  return <svg aria-hidden="true" viewBox="0 0 36 36" className={`shrink-0 -rotate-90 ${className}`}><circle cx="18" cy="18" r="15" fill="none" strokeWidth="4.5" className="stroke-muted" />
    {share > 0 && <circle cx="18" cy="18" r="15" fill="none" strokeWidth="4.5" strokeLinecap="round" className={tone} strokeDasharray={`${around * share / 100} ${around}`} />}</svg>;
}
