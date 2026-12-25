import { createServer } from "node:http";

const PORT = Number(process.env.BANK_MOCK_PORT ?? 3144);
const APP = process.env.BANK_MOCK_RETURN ?? "http://localhost:3100";
const DAY = 86_400_000, MONTHS = 14;
const today = new Date(new Date().toISOString().slice(0, 10));
const iso = date => date.toISOString().slice(0, 10);

function iban(bban, country = "DE") {
  const digits = [...`${bban}${country}00`].map(character => parseInt(character, 36)).join("");
  return `${country}${String(98n - BigInt(digits) % 97n).padStart(2, "0")}${bban}`;
}
const OWNER = "Robin Beispiel";
const IBAN = {
  nordGiro: iban("100500000000004411"), nordSavings: iban("100500000000004412"), harbour: iban("200400000000007720"), old: iban("300600000000005530"),
  wobbleGiro: iban("400700000000006610"), wobbleSavings: iban("400700000000006611"), rent: iban("500100000000001001"), work: iban("500100000000001002"), friend: iban("500100000000001003"), power: iban("500100000000001004"), landlord: iban("500100000000001005"), housing: iban("500100000000001006"),
};

let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const between = (low, high) => (low + random() * (high - low)).toFixed(2);

function months(add) {
  for (let back = MONTHS; back >= 0; back--) add((day, entry) => {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, day));
    return date < today ? [{ ...entry, date: iso(date) }] : [];
  }, back);
}
const card = (name, mcc, amount) => ({ name, amount: `-${amount}`, text: `Kartenzahlung ${name}`, code: ["CCRD", "POSD"], mcc });
const refund = (name, mcc, amount) => ({ name, amount, text: `Gutschrift ${name} Retoure`, code: ["CCRD", "RIMB"], mcc });
const direct = (name, amount, creditor, text) => ({ name, amount: `-${amount}`, text: `${text} CRED ${creditor} MREF M-${name.length}42`, code: ["RDDT", "ESDD"] });
const transfer = (name, amount, account, text) => ({ name, amount, text, code: amount.startsWith("-") ? ["ICDT", "ESCT"] : ["RCDT", "ESCT"], iban: account });

function everyday(rent = true) {
  const rows = [];
  months((on, back) => {
    rows.push(...on(27, transfer("Muster Werke GmbH", "3180.00", IBAN.work, "Gehalt")));
    if (rent) rows.push(...on(1, transfer("Hausverwaltung Linde GmbH", "-890.00", IBAN.rent, "Miete Wohnung 12")));
    rows.push(...on(5, direct("Stadtwerke Beispiel", "64.00", "DE98ZZZ00000001234", "Strom Abschlag")), ...on(9, direct("Glasfaser Nord", "39.99", "DE98ZZZ00000005678", "Internet")),
      ...on(12, card("Streamly", "4899", back > 3 ? "10.99" : "12.99")), ...on(15, direct("Kletterhalle Ost", "24.90", "DE98ZZZ00000009012", "Mitgliedsbeitrag")));
    for (const day of [3, 7, 11, 14, 18, 22, 25, 28]) rows.push(...on(day, card(day % 2 ? "Markthalle" : "Biokorb", "5411", between(14, 72))));
    for (const day of [6, 13, 20]) rows.push(...on(day, card("Trattoria Sole", "5812", between(12, 48))));
    for (const day of [10, 24]) rows.push(...on(day, card("Kiosk am Eck", undefined, between(2, 9))));
    rows.push(...on(17, transfer("Anna Berg", between(8, 40), IBAN.friend, "Danke fürs Auslegen")));
    if (back === 2) rows.push(...on(4, card("Versandhaus Blitz", "5964", "129.90")), ...on(16, refund("Versandhaus Blitz", "5964", "129.90")), ...on(8, card("Versandhaus Blitz", "5964", "84.00")), ...on(21, refund("Versandhaus Blitz", "5964", "34.50")));
    if (back === 3) rows.push(...on(9, direct("Kletterhalle Ost", "49.80", "DE98ZZZ00000009012", "Mitgliedsbeitrag Nachzahlung")), ...on(11, { name: "Kletterhalle Ost", amount: "49.80", text: "Rücklastschrift Kletterhalle Ost", code: ["RDDT", "UPDD"] }));
    if (back === 4) rows.push(...on(19, transfer("Stadtwerke Beispiel", "112.40", IBAN.power, "Guthaben Jahresabrechnung")));
    if (back === 5) rows.push(...on(23, transfer("Peter Linde", "890.00", IBAN.landlord, "Mietkaution zurück Wohnung 4")));
    if (back === 6) rows.push(...on(26, transfer("Wohnbau Beispiel eG", "420.00", IBAN.housing, "Ausgleich Vorgang 7781")));
  });
  return rows;
}

const BANKS = {
  Nordbank: () => {
    const giro = everyday(), savings = [];
    months(on => {
      giro.push(...on(2, transfer(OWNER, "-300.00", IBAN.harbour, "Haushalt")), ...on(28, transfer(OWNER, "-200.00", IBAN.nordSavings, "Sparen")));
      savings.push(...on(28, transfer(OWNER, "200.00", IBAN.nordGiro, "Sparen")));
    });
    return [{ key: "giro", iban: IBAN.nordGiro, name: "Girokonto", opening: 2100, rows: giro }, { key: "savings", iban: IBAN.nordSavings, name: "Tagesgeld", opening: 5000, rows: savings }];
  },
  Hafenbank: () => {
    const rows = [];
    months(on => {
      rows.push(...on(3, transfer(OWNER, "300.00", IBAN.nordGiro, "Haushalt")), ...on(8, direct("Schutzbrief Versicherung", "31.50", "DE98ZZZ00000003456", "Beitrag Haftpflicht")));
      for (const day of [5, 16, 23]) rows.push(...on(day, card("Drogerie Klar", "5912", between(5, 30))));
    });
    return [{ key: "house", iban: IBAN.harbour, name: "Haushaltskonto", opening: 400, rows }];
  },
  Altbank: () => [{ key: "giro", iban: IBAN.old, name: "Girokonto", opening: 1500, rows: everyday(false) }],
  Leerbank: () => [],
  Wackelbank: () => {
    const savings = [];
    months(on => savings.push(...on(30, { name: "Wackelbank", amount: "4.20", text: "Zinsen", code: ["MCRD", "INTR"] })));
    return [{ key: "giro", iban: IBAN.wobbleGiro, name: "Girokonto", opening: 900, rows: everyday() }, { key: "savings", iban: IBAN.wobbleSavings, name: "Tagesgeld", opening: 3000, rows: savings, wobbles: true }];
  },
};
const banks = new Map(Object.entries(BANKS).map(([bank, build]) => [bank, build().map(account => ({
  ...account, rows: account.rows.sort((a, b) => a.date.localeCompare(b.date)).map((row, index) => ({ ...row, id: `${bank}-${account.key}-${index + 1}` })),
}))]));

const sessions = new Map(), broken = new Set(), expired = new Set();
let slowMs = 0, counter = 0, inactive = false;

function statement(account, row) {
  const debit = row.amount.startsWith("-"), side = debit ? "creditor" : "debtor";
  return {
    entry_reference: row.id, transaction_amount: { currency: "EUR", amount: row.amount.replace("-", "") }, credit_debit_indicator: debit ? "DBIT" : "CRDT", status: "BOOK",
    booking_date: row.date, value_date: row.date, remittance_information: [row.text], [side]: { name: row.name }, ...(row.iban ? { [`${side}_account`]: { iban: row.iban } } : {}),
    [debit ? "debtor_account" : "creditor_account"]: { iban: account.iban }, bank_transaction_code: { code: row.code[0], sub_code: row.code[1] }, ...(row.mcc ? { merchant_category_code: row.mcc } : {}),
  };
}

function file(account, until) {
  const german = value => value.replace(".", ",");
  return ["Buchungstag;Auftragskonto;Begünstigter/Zahlungspflichtiger;Verwendungszweck;IBAN;Betrag;Währung",
    ...account.rows.filter(row => row.date <= until).map(row => [row.date.split("-").reverse().join("."), account.iban, row.name.toUpperCase(), `${row.text.toUpperCase()} REF ${row.id.length}`, row.iban ?? "", german(row.amount), "EUR"].join(";"))].join("\n");
}

async function answer(request, url, body) {
  const path = url.pathname, json = (value, status = 200, headers = {}) => ({ status, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(value) });
  if (path === "/application") return json({ name: "Moneo QA" });
  if (path === "/aspsps" && inactive) return json({ code: 403, message: "Forbidden" }, 403);
  if (path === "/aspsps") return json({ aspsps: [...banks.keys()].map(name => ({ name, country: "DE", maximum_consent_validity: 180 * 86_400, psu_types: ["personal"] })) });
  if (path === "/auth") return json({ url: `http://127.0.0.1:${PORT}/sign-in?${new URLSearchParams({ bank: body.aspsp.name, state: body.state })}`, authorization_id: "qa" });
  if (path === "/sign-in") {
    const back = new URL("/api/bank/callback", APP);
    back.searchParams.set("state", url.searchParams.get("state"));
    const denied = new URL(back);
    denied.searchParams.set("error", "access_denied");
    back.searchParams.set("code", url.searchParams.get("bank"));
    return { status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: `<!doctype html><title>${url.searchParams.get("bank")}</title><h1>${url.searchParams.get("bank")}</h1><a href="${back}">Allow</a> <a href="${denied}">Deny</a>` };
  }
  if (path === "/sessions") {
    const session = `s${++counter}`, bank = body.code, accounts = banks.get(bank);
    if (!accounts) return json({ error: "INVALID_CODE" }, 400);
    expired.delete(bank);
    for (const account of accounts) sessions.set(`${session}-${account.key}`, { bank, account });
    return json({ session_id: session, aspsp: { name: bank, country: "DE" }, access: { valid_until: new Date(Date.now() + 180 * DAY).toISOString() },
      accounts: accounts.map(account => ({ uid: `${session}-${account.key}`, account_id: { iban: account.iban }, currency: "EUR", name: account.name })) });
  }
  if (path === "/control") {
    const list = (set, on) => on === undefined ? undefined : on ? set.add(body.bank) : set.delete(body.bank);
    list(broken, body.broken); list(expired, body.expired);
    if (body.slowMs !== undefined) slowMs = body.slowMs;
    if (body.inactive !== undefined) inactive = body.inactive;
    return json({ ok: true });
  }
  if (path.startsWith("/files/")) {
    const account = banks.get(decodeURIComponent(path.slice(7)))?.[0];
    return account ? { status: 200, headers: { "content-type": "text/csv; charset=utf-8" }, body: file(account, url.searchParams.get("until") ?? iso(today)) } : json({ error: "NOT_FOUND" }, 404);
  }
  const [, uid, what] = /^\/accounts\/([^/]+)\/(balances|transactions)$/.exec(path) ?? [];
  const found = uid && sessions.get(uid);
  if (!found) return json({ error: "NOT_FOUND" }, 404);
  if (slowMs) await new Promise(resolve => { setTimeout(resolve, slowMs); });
  if (expired.has(found.bank)) return json({ error: "EXPIRED_SESSION" }, 401);
  const { account } = found;
  if (what === "balances") {
    const cents = account.rows.reduce((sum, row) => sum + Math.round(Number(row.amount) * 100), account.opening * 100);
    return json({ balances: [{ balance_type: "CLBD", balance_amount: { currency: "EUR", amount: (cents / 100).toFixed(2) }, reference_date: iso(new Date(today.getTime() - DAY)) }] });
  }
  if (account.wobbles && broken.has(found.bank)) return json({ error: "ASPSP_ERROR" }, 503);
  const rows = account.rows.filter(row => row.date >= (url.searchParams.get("date_from") ?? "")), page = Number(url.searchParams.get("continuation_key") ?? 0), next = page + 100;
  return json({ transactions: rows.slice(page, next).map(row => statement(account, row)), ...(next < rows.length ? { continuation_key: String(next) } : {}) });
}

createServer((request, response) => {
  let text = "";
  request.on("data", chunk => { text += chunk; });
  request.on("end", () => {
    answer(request, new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`), text ? JSON.parse(text) : {})
      .then(({ status, headers, body }) => response.writeHead(status, headers).end(body), error => response.writeHead(500).end(String(error)));
  });
}).listen(PORT, "127.0.0.1", () => console.log(`Fake banks on http://127.0.0.1:${PORT}`));
