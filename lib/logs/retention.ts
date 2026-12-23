import { calendarDate, calendarDayBoundary, daysBefore } from "@/lib/finance/calendar";
import type { LogRetention } from "./options";


export function logCutoff(retention: LogRetention, now: Date, timeZone: string): string | null {
  if (retention === "forever") return null;
  const today = calendarDate(now, timeZone);
  const first = daysBefore(today, Number(retention));
  return calendarDayBoundary(first, timeZone);
}
