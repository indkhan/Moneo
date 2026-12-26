import { cache } from "react";
import { z } from "zod";
import type { ReadonlyDb } from "@/lib/database";
import { calendarDate, dayTime, daysBefore } from "@/lib/finance/calendar";
import type { WealthItem } from "@/lib/finance/wealth";
import { coveredRows, latestSnapshotFirst, rowAgainstSnapshot, type BalanceSnapshot, type BalanceTransaction } from "@/lib/finance/balances";
import { transitOn, type TransitWindow } from "@/lib/finance/net-worth-source";

type Valuation = { item_id: string; created_at: string; kind: string; amount_minor: string; currency_code: string; as_of: string; linked_account_id: string | null; removed?: boolean };
type Snapshot = Omit<BalanceSnapshot, "provenance">;
type Posting = Omit<BalanceTransaction, "id"> & { id?: string };
export type NetWorthPoint = { date: string; accounts: Map<string, bigint>; assets: Map<string, bigint>; debts: Map<string, bigint>; transit: Map<string, bigint>; people: Map<string, bigint>; known: boolean; uncertain: string[]; accountValues?: Map<string, bigint>; itemValues?: Map<string, { currency: string; minor: bigint }> };
export type PeopleMovement = { currencyCode: string; postedOn: string; deltaMinor: bigint };
export type CalculatedValue = { on_date: string; currency_code: string; total_minor: string };

const add = (map: Map<string, bigint>, currency: string, amount: bigint) => map.set(currency, (map.get(currency) ?? 0n) + amount);

function foldPeople(point: NetWorthPoint, people: PeopleMovement[]) {
  const net = new Map<string, bigint>();
  for (const movement of people) if (movement.postedOn <= point.date) add(net, movement.currencyCode, movement.deltaMinor);
  for (const [currency, amount] of net) {
    if (amount === 0n) continue;
    point.people.set(currency, amount);
    add(amount > 0n ? point.assets : point.debts, currency, amount);
  }
}

export function monthEndBefore(today: string, monthsBack: number): string {
  const [year = NaN, month = NaN] = today.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 - monthsBack, 0)).toISOString().slice(0, 10);
}

export function monthEnds(today: string, months: number): string[] {
  const dates = Array.from({ length: months }, (_, index) => monthEndBefore(today, months - 1 - index));
  return [...dates, today];
}

export function dayRange(from: string, to: string): string[] {
  const dates: string[] = [];
  for (let time = dayTime(from), end = dayTime(to); time <= end; time += 86400000) dates.push(new Date(time).toISOString().slice(0, 10));
  return dates;
}

function lastLe(dates: string[], target: string): number {
  let low = 0, high = dates.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    const item = dates[mid];
    if (item !== undefined && item <= target) low = mid + 1; else high = mid;
  }
  return low - 1;
}

export function netWorthSeries({ dates, timeZone, accountIds, archivedOn, snapshots, valuations, ledger = [], calculated, transit = [], people = [] }: {
  dates: string[]; timeZone: string; accountIds: Set<string>; archivedOn?: Map<string, string>; snapshots: Snapshot[]; valuations: Valuation[]; ledger?: Posting[];
  calculated?: { rows: CalculatedValue[]; before: string | null }; transit?: TransitWindow[]; people?: PeopleMovement[];
}): NetWorthPoint[] {
  const calculatedOn = new Map((calculated?.rows ?? []).map(row => [row.on_date, row]));
  const values = valuations.map(row => ({ key: row.item_id, date: row.as_of, at: row.created_at, amount: BigInt(row.amount_minor), currency: row.currency_code, debt: row.kind === "debt", counts: !row.linked_account_id && !row.removed }));
  values.sort((a, b) => a.date.localeCompare(b.date) || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const sortedPeople = [...people].sort((a, b) => a.postedOn < b.postedOn ? -1 : a.postedOn > b.postedOn ? 1 : 0);
  const dayCache = new Map<string, string>();
  const day = (at: string) => { let value = dayCache.get(at); if (value === undefined) { value = calendarDate(at, timeZone); dayCache.set(at, value); } return value; };
  const rowsByAccount = new Map<string, BalanceTransaction[]>();
  for (const row of ledger as BalanceTransaction[]) {
    if (row.status !== "posted") continue;
    let list = rowsByAccount.get(row.account_id);
    if (!list) rowsByAccount.set(row.account_id, list = []);
    list.push(row);
  }
  const snapshotsByAccount = new Map<string, BalanceSnapshot[]>();
  for (const row of snapshots as BalanceSnapshot[]) {
    if (row.undone_at) continue;
    let list = snapshotsByAccount.get(row.account_id);
    if (!list) snapshotsByAccount.set(row.account_id, list = []);
    list.push(row);
  }
  const accounts = [...accountIds].map(id => {
    const rows = rowsByAccount.get(id) ?? [];
    const postings = rows.map(row => ({ row, posted: row.posted_at ? day(row.posted_at) : row.posted_on, amount: BigInt(row.amount_minor) }));
    const anchors = (snapshotsByAccount.get(id) ?? []).sort(latestSnapshotFirst).map(snapshot => {
      const boundary = day(snapshot.as_of);
      const prove = () => {
        const observed = day(new Date(Date.parse(snapshot.as_of) - 1).toISOString()) === boundary;
        let problem: string | null = null, covered = new Set<string>();
        try { covered = coveredRows(snapshot, rows); } catch (error) { problem = error instanceof Error ? error.message : "This balance can't be proven"; }
        const after: { posted: string; amount: bigint }[] = [];
        const inside: { posted: string; amount: bigint }[] = [];
        const problems: { posted: string; message: string }[] = [];
        for (const posting of postings) {
          let side: "inside" | "after" = "inside";
          if (!covered.has(posting.row.id)) {
            try {
              side = rowAgainstSnapshot(posting.row, posting.posted, snapshot, boundary, observed);
              if (side === "after" && posting.row.currency_code !== snapshot.currency_code) throw new Error("Ledger currency differs from account currency");
            } catch (error) {
              problems.push({ posted: posting.posted, message: error instanceof Error ? error.message : "This row can't be placed" });
              side = "inside";
            }
          }
          if (side === "after") after.push({ posted: posting.posted, amount: posting.amount });
          else inside.push({ posted: posting.posted, amount: posting.amount });
        }
        after.sort((a, b) => a.posted < b.posted ? -1 : a.posted > b.posted ? 1 : 0);
        const afterDates = after.map(item => item.posted);
        const afterPrefix: bigint[] = [];
        let sum = 0n;
        for (const item of after) { sum += item.amount; afterPrefix.push(sum); }
        inside.sort((a, b) => a.posted < b.posted ? -1 : a.posted > b.posted ? 1 : 0);
        const insideDates = inside.map(item => item.posted);
        const insideSuffix = new Array<bigint>(inside.length);
        let tail = 0n;
        for (let at = inside.length - 1; at >= 0; at--) { tail += inside[at]?.amount ?? 0n; insideSuffix[at] = tail; }
        problems.sort((a, b) => a.posted < b.posted ? -1 : a.posted > b.posted ? 1 : 0);
        return {
          problem,
          afterSumUpTo: (date: string) => { const idx = lastLe(afterDates, date); return idx >= 0 ? (afterPrefix[idx] ?? 0n) : 0n; },
          insideSumAfter: (date: string) => { const idx = lastLe(insideDates, date) + 1; return idx < insideSuffix.length ? (insideSuffix[idx] ?? 0n) : 0n; },
          problems,
        };
      };
      let proof: ReturnType<typeof prove> | undefined;
      return { snapshot, boundary, amount: BigInt(snapshot.amount_minor), proof: () => proof ??= prove() };
    });
    const firstPosted = rows.reduce<string | null>((first, row) => first === null || row.posted_on < first ? row.posted_on : first, null);
    const oldestAnchors = [...anchors].reverse();
    return { id, anchors, oldestAnchors, firstPosted, minDate: firstPosted ? daysBefore(firstPosted, 1) : null };
  });
  const hasAccountData = accounts.some(account => account.anchors.length > 0);
  const ordered = dates.map((date, index) => ({ date, index })).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.index - b.index);
  const results = new Array<NetWorthPoint>(dates.length);
  const latestVal = new Map<string, typeof values[number]>();
  let vIdx = 0;
  const peopleNet = new Map<string, bigint>();
  let pIdx = 0;
  for (const { date, index } of ordered) {
    for (let row = values[vIdx]; row !== undefined && row.date <= date; row = values[++vIdx]) {
      latestVal.set(row.key, row);
    }
    for (let movement = sortedPeople[pIdx]; movement !== undefined && movement.postedOn <= date; movement = sortedPeople[++pIdx]) {
      add(peopleNet, movement.currencyCode, movement.deltaMinor);
    }
    const point: NetWorthPoint = { date, accounts: new Map(), assets: new Map(), debts: new Map(), transit: new Map(), people: new Map(), known: false, uncertain: [] };
    const counted = new Map<string, bigint>();
    for (const account of accounts) {
      const archived = archivedOn?.get(account.id);
      if (archived && date >= archived) continue;
      const anchor = account.anchors.find(item => item.boundary <= date);
      if (anchor) {
        const { problem, afterSumUpTo, problems } = anchor.proof();
        const amount = anchor.amount + afterSumUpTo(date);
        for (const item of problems) { if (item.posted > date) break; point.uncertain.push(item.message); }
        if (problem) point.uncertain.push(problem);
        add(point.accounts, anchor.snapshot.currency_code, amount);
        counted.set(account.id, amount);
        continue;
      }
      if (!account.minDate || date < account.minDate) continue;
      const next = account.oldestAnchors.find(item => item.boundary > date);
      if (!next) continue;
      const { problem, insideSumAfter } = next.proof();
      const amount = next.amount - insideSumAfter(date);
      if (problem) point.uncertain.push(problem);
      add(point.accounts, next.snapshot.currency_code, amount);
      counted.set(account.id, amount);
    }
    const itemValues = new Map<string, { currency: string; minor: bigint }>();
    for (const row of latestVal.values()) if (row.counts) {
      add(row.debt ? point.debts : point.assets, row.currency, row.amount);
      itemValues.set(row.key, { currency: row.currency, minor: row.amount });
    }
    for (const [currency, amount] of peopleNet) {
      if (amount === 0n) continue;
      point.people.set(currency, amount);
      add(amount > 0n ? point.assets : point.debts, currency, amount);
    }
    point.known = hasAccountData ? point.accounts.size > 0 : point.assets.size + point.debts.size > 0;
    const before = calculated?.before ?? null;
    const portfolio = point.known && before && date < before ? calculatedOn.get(date) : undefined;
    if (portfolio) add(point.assets, portfolio.currency_code, BigInt(portfolio.total_minor));
    const brokerShows = !!before && (date >= before || !!portfolio);
    if (point.known) point.transit = transitOn(transit, date, window => (!window.broker || brokerShows) && window.accounts.every(id => counted.has(id)));
    point.uncertain = [...new Set(point.uncertain)];
    point.accountValues = counted;
    point.itemValues = itemValues;
    results[index] = point;
  }
  return results;
}

export function currentNetWorth(date: string, accounts: { currency_code: string; balance: { amount_minor: string | null } }[],
  valuations: { id?: string; amountMinor: bigint; currencyCode: string; debt: boolean }[], transit: Map<string, bigint> = new Map(), people: PeopleMovement[] = []): NetWorthPoint {
  const point: NetWorthPoint = { date, accounts: new Map(), assets: new Map(), debts: new Map(), transit, people: new Map(), known: false, uncertain: [] };
  for (const account of accounts) if (account.balance.amount_minor !== null) add(point.accounts, account.currency_code, BigInt(account.balance.amount_minor));
  for (const valuation of valuations) add(valuation.debt ? point.debts : point.assets, valuation.currencyCode, valuation.amountMinor);
  point.itemValues = new Map(valuations.flatMap(({ id, currencyCode, amountMinor }) => id ? [[id, { currency: currencyCode, minor: amountMinor }] as const] : []));
  foldPeople(point, people);
  point.known = point.accounts.size + point.assets.size + point.debts.size > 0;
  return point;
}

export function netWorth(point: NetWorthPoint): Map<string, bigint> {
  const total = new Map<string, bigint>();
  for (const map of [point.accounts, point.assets, point.debts, point.transit]) for (const [currency, amount] of map) add(total, currency, amount);
  return total;
}

type WealthEvent = { id: string; item_id: string; before: WealthItem | null; after: WealthItem; created_at: string; undone_at: string | null };

export const loadWealthEvents = cache(async (db: ReadonlyDb, workspaceId: string, itemId?: string): Promise<WealthEvent[]> => {
  const rows: WealthEvent[] = [];
  for (let offset = 0; ; offset += 1000) {
    const query = db.from("wealth_events").select("id, item_id, before, after, created_at, undone_at").eq("workspace_id", workspaceId);
    const { data, error } = await (itemId ? query.eq("item_id", itemId) : query).order("created_at", { ascending: false }).order("id").range(offset, offset + 999);
    if (error) throw error;
    rows.push(...(data ?? []) as WealthEvent[]);
    if (!data || data.length < 1000) return rows;
  }
});

export function valuationHistory(events: WealthEvent[], items: WealthItem[], timeZone: string): Valuation[] {
  return [...events.filter(event => !event.undone_at).map(event => ({ ...event.after, item_id: event.item_id, created_at: event.created_at, amount_minor: String(event.after.amount_minor),
    removed: !!event.after.removed_at, as_of: event.after.removed_at ? calendarDate(event.after.removed_at, timeZone) : event.after.as_of })),
    ...items.filter(item => !item.removed_at).map(item => ({ ...item, item_id: item.id, created_at: "9999-12-31", removed: false }))];
}

const portfolioItems = z.object({ knownItemIds: z.array(z.string()).optional(), itemIds: z.array(z.string()).optional() }).nullable().catch(null);

export const scalableKnownIds = (portfolios: ({ knownItemIds?: string[]; itemIds?: string[] } | null)[]) =>
  new Set(portfolios.flatMap(portfolio => [...(portfolio?.knownItemIds ?? []), ...(portfolio?.itemIds ?? [])]));

export function firstSyncedOn(valuations: Valuation[], knownIds: Set<string>): string | null {
  return valuations.reduce<string | null>((first, row) => knownIds.has(row.item_id) && !row.removed && (first === null || row.as_of < first) ? row.as_of : first, null);
}

export async function loadScalableHistory(db: ReadonlyDb, workspaceId: string) {
  const readValues = async () => {
    const rows: CalculatedValue[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.from("scalable_value_history").select("on_date, currency_code, total_minor::text").eq("workspace_id", workspaceId).order("on_date").range(offset, offset + 999);
      if (error) throw error;
      rows.push(...data ?? []);
      if (!data || data.length < 1000) return rows;
    }
  };
  const [rows, connections] = await Promise.all([
    readValues(), db.from("scalable_connections").select("portfolio").eq("workspace_id", workspaceId).not("portfolio", "is", null),
  ]);
  if (connections.error) throw connections.error;
  return { rows, knownIds: scalableKnownIds((connections.data ?? []).map(row => portfolioItems.parse(row.portfolio))) };
}

export function firstRealValue(valuations: Valuation[], knownIds: Set<string>, before: string | null, currency: string) {
  if (!before) return null;
  const onDay = valuations.filter(row => knownIds.has(row.item_id) && !row.removed && row.as_of === before && row.currency_code === currency);
  if (!onDay.length) return null;
  const latest = new Map<string, Valuation>();
  for (const row of onDay) {
    const held = latest.get(row.item_id);
    if (!held || row.created_at >= held.created_at) latest.set(row.item_id, row);
  }
  return { date: before, minor: [...latest.values()].reduce((sum, row) => sum + BigInt(row.amount_minor), 0n) };
}

export const archiveDates = (accounts: { id: string; archived_at?: string | null }[], timeZone: string) =>
  new Map(accounts.flatMap(account => account.archived_at ? [[account.id, calendarDate(account.archived_at, timeZone)] as const] : []));
