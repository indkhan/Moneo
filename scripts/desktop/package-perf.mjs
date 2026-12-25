import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defaultExe, Desktop, importCsv } from "./harness.mjs";

const args = process.argv.slice(2);
const option = name => { const at = args.indexOf(name); return at >= 0 ? args.splice(at, 2)[1] : undefined; };
const runs = Number(option("--runs") ?? 3);
const jsonOut = option("--json");
const exe = path.resolve(args[0] ?? defaultExe());
if (!existsSync(exe)) { console.error(`No packaged app at ${exe}. Usage: node scripts/desktop/package-perf.mjs [Moneo.exe] [--runs 3] [--json out.json]`); process.exit(1); }

const TABS = [["t", "/money/transactions"], ["b", "/plan/spending"], ["p", "/plan"], ["w", "/money/wealth"], ["a", "/money/accounts"], ["r", "/money/recurring"], ["c", "/ai"], ["l", "/ai/library"], ["n", "/inbox"], ["s", "/settings"], ["h", "/"]];
const CSV = ["date,description,amount", ...Array.from({ length: 400 }, (_, i) => {
  const day = new Date(Date.UTC(2026, 0, 1) + i * 86_400_000 / 2).toISOString().slice(0, 10);
  const [what, amount] = [["Salary Acme", "2500.00"], ["AMZN MKTP DE", "-42.99"], ["Bakery Corner", "-6.40"], ["City Transit", "-49.00"], ["Grocer Fresh", "-63.15"]][i % 5];
  return `${day},${what} ${i},${amount}`;
}), ""].join("\n");

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function memory(pids) {
  if (!pids.length) return { workingSetMb: 0, privateMb: 0, processes: 0, byName: {} };
  const rows = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-Command",
    `$ids = @(${pids.join(",")}); Get-Process | Where-Object { $ids -contains $_.Id } | Select-Object Id,ProcessName,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress`], { encoding: "utf8" }) || "[]");
  const list = Array.isArray(rows) ? rows : [rows];
  const byName = {};
  for (const row of list) {
    const entry = byName[row.ProcessName] ??= { count: 0, workingSetMb: 0, privateMb: 0 };
    entry.count++; entry.workingSetMb += row.WorkingSet64 / 2 ** 20; entry.privateMb += row.PrivateMemorySize64 / 2 ** 20;
  }
  for (const entry of Object.values(byName)) { entry.workingSetMb = Math.round(entry.workingSetMb); entry.privateMb = Math.round(entry.privateMb); }
  return {
    workingSetMb: Math.round(list.reduce((sum, row) => sum + row.WorkingSet64, 0) / 2 ** 20),
    privateMb: Math.round(list.reduce((sum, row) => sum + row.PrivateMemorySize64, 0) / 2 ** 20),
    processes: list.length, byName,
  };
}

async function open(app) {
  const started = Date.now();
  await app.launch();
  const page = await app.appPage();
  await page.waitForLoadState("load");
  await page.waitForFunction(() => document.visibilityState === "visible", undefined, { timeout: 60_000, polling: 50 });
  const shownMs = Date.now() - started;
  const log = app.log();
  const last = text => [...log.matchAll(text)].at(-1)?.[1];
  return { page, shownMs, serverMs: Number(last(/Next server is ready after (\d+) ms/g)), homeMs: Number(last(/Home loaded in (\d+) ms/g)) };
}

async function tabs(page) {
  const visits = {};
  for (const pass of ["first", "again"]) {
    for (const [key, href] of TABS) {
      const started = Date.now();
      await page.keyboard.press("g");
      await page.keyboard.press(key);
      await page.waitForURL(url => new URL(url).pathname === href, { timeout: 30_000 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      (visits[href] ??= {})[pass] = Date.now() - started;
      await page.waitForTimeout(300);
    }
  }
  return visits;
}

const app = new Desktop(exe, "perf");
const report = { exe, opens: [], memory: {}, tabs: {} };
try {
  for (let run = 0; run < runs; run++) {
    const opened = await open(app);
    report.opens.push({ run: run === 0 ? "first run" : "again", ...opened, page: undefined });
    console.log(`open ${run === 0 ? "first run" : "again"}: shown ${opened.shownMs} ms (server ${opened.serverMs} ms, home ${opened.homeMs} ms)`);
    if (run === 0) {
      await importCsv(opened.page, { filename: "perf.csv", csv: CSV, accountName: "Perf account" });
      await opened.page.reload();
    }
    if (run === runs - 1) {
      await opened.page.waitForTimeout(15_000);
      report.memory.idle = memory(app.snapshot().filter(row => row.pid).map(row => row.pid));
      report.tabs = await tabs(opened.page);
      await opened.page.waitForTimeout(5_000);
      report.memory.afterTabs = memory(app.snapshot().map(row => row.pid));
    }
    await app.quit();
  }
  const again = report.opens.slice(1).map(open => open.shownMs);
  report.summary = {
    firstRunMs: report.opens[0].shownMs,
    openAgainMs: again.length ? median(again) : null,
    idleWorkingSetMb: report.memory.idle.workingSetMb, idlePrivateMb: report.memory.idle.privateMb,
    afterTabsWorkingSetMb: report.memory.afterTabs.workingSetMb, afterTabsPrivateMb: report.memory.afterTabs.privateMb,
    tabFirstMedianMs: median(Object.values(report.tabs).map(visit => visit.first)),
    tabAgainMedianMs: median(Object.values(report.tabs).map(visit => visit.again)),
  };
  console.log(JSON.stringify({ memory: report.memory, tabs: report.tabs }, null, 2));
  console.table(report.summary);
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2));
} finally {
  await app.cleanup();
}
