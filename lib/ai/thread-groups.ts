import { calendarDate, daysBefore } from "@/lib/finance/calendar";
import type { HistoryThread } from "@/lib/ai/conversation-history";

export function threadGroups(threads: HistoryThread[], today: string, timeZone: string, locale: string) {
  const yesterday = daysBefore(today, 1), week = daysBefore(today, 7);
  const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone });
  const groups: { label: string; threads: HistoryThread[] }[] = [];
  for (const thread of threads) {
    const at = new Date(thread.created_at), day = calendarDate(at, timeZone);
    const label = day >= today ? "Today" : day === yesterday ? "Yesterday" : day > week ? "Last 7 days" : month.format(at);
    const group = groups.find(item => item.label === label);
    if (group) group.threads.push(thread); else groups.push({ label, threads: [thread] });
  }
  return groups;
}
