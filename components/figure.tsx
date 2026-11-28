const PHONE_FIGURE_CHARACTERS = 12;

export function Figure({ value, compact, digits, className, style }: { value: string; compact: string; digits: number; className?: string; style?: React.CSSProperties }) {
  const match = digits > 0 ? value.match(new RegExp(`^(.*\\d)([.,]\\d{${digits}})(\\D*)$`)) : null;
  const full = match ? <>{match[1]}<span className="text-[0.5em] tracking-tight text-subtle">{match[2]}</span>{match[3]}</> : value;
  if (value.length <= PHONE_FIGURE_CHARACTERS) return <p className={`whitespace-nowrap tabular-nums ${className ?? ""}`} style={style}>{full}</p>;
  return <p title={value} className={`whitespace-nowrap tabular-nums ${className ?? ""}`} style={style}><span aria-hidden="true" className="sm:hidden">{compact}</span><span className="sr-only sm:not-sr-only">{full}</span></p>;
}
