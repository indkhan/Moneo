import { seeded } from "./theme";

export const NET_WORTH = 6_384_721;
export const ACCOUNTS = 1_438_209;
export const INVESTMENTS = 5_191_512;
export const DEBTS = 245_000;
export const MONTH_DELTA = 120_466;

function netWorthSeries() {
  const random = seeded(42);
  const days = 365;
  let cash = 1_020_000, invest = 4_020_000;
  const raw: number[] = [];
  for (let day = 0; day < days; day++) {
    const dom = day % 30;
    if (dom === 27) cash += 341_280;
    if (dom === 1) cash -= 114_000;
    if (dom === 2) { cash -= 50_000; invest += 50_000; }
    cash -= 3_000 + random() * 9_000;
    if (random() < 0.04) cash -= 8_000 + random() * 20_000;
    const shock = day > 140 && day < 158 ? -0.0065 : day > 158 && day < 190 ? 0.0032 : 0;
    invest *= 1 + 0.00055 + shock + (random() - 0.5) * 0.017;
    raw.push(cash + invest - 250_000 + Math.min(day, 300) * 8);
  }
  const first = raw[0], last = raw[raw.length - 1];
  const target0 = 5_112_340;
  return raw.map(value => target0 + (value - first) * ((NET_WORTH - target0) / (last - first)));
}
export const SERIES = netWorthSeries();

export const BUDGETS = [
  { name: "Groceries", spent: 31_247, limit: 40_000 },
  { name: "Eating out", spent: 13_890, limit: 18_000 },
  { name: "Shopping", spent: 20_635, limit: 20_000 },
  { name: "Transport", spent: 5_800, limit: 8_000 },
  { name: "Going out", spent: 6_400, limit: 12_000 },
];

export const COMING_UP = [
  { day: "01", month: "DEC", name: "Rent", sub: "Recurring · N26", amount: -114_000 },
  { day: "02", month: "DEC", name: "Savings plan · All-World", sub: "Recurring · Scalable", amount: -50_000 },
  { day: "03", month: "DEC", name: "Spotify", sub: "Subscription · N26", amount: -1_199 },
  { day: "05", month: "DEC", name: "Vodafone", sub: "Recurring · N26", amount: -3_999 },
];

export const NOVEMBER = {
  in: 416_320, out: 295_854, kept: 120_466,
  categories: [
    { name: "Rent", minor: 114_000, color: "#cbf26b" },
    { name: "Travel", minor: 41_200, color: "#b8a6ff" },
    { name: "Groceries", minor: 31_247, color: "#7ee0c3" },
    { name: "Shopping", minor: 20_635, color: "#ffb86b" },
    { name: "Transport", minor: 14_790, color: "#6bb8ff" },
    { name: "Eating out", minor: 13_890, color: "#ff8fa3" },
    { name: "Other", minor: 13_036, color: "#8d8f96" },
    { name: "Utilities", minor: 11_199, color: "#e6d36b" },
    { name: "Gifts", minor: 9_850, color: "#d58bff" },
    { name: "Insurance", minor: 8_934, color: "#5fd0e0" },
    { name: "Health", minor: 6_477, color: "#ff9a76" },
    { name: "Going out", minor: 6_400, color: "#a3e86b" },
    { name: "Subscriptions", minor: 4_196, color: "#c9c4ff" },
  ],
  merchants: [
    { name: "Lufthansa", count: 1, minor: 41_200 },
    { name: "REWE", count: 7, minor: 18_421 },
    { name: "Zalando", count: 2, minor: 12_995 },
    { name: "Lieferando", count: 4, minor: 9_680 },
    { name: "Deutsche Bahn", count: 2, minor: 8_990 },
  ],
  daily: (() => {
    const random = seeded(7);
    return Array.from({ length: 30 }, (_, day) => {
      const weekend = (day + 6) % 7 >= 5;
      const base = 1_200 + random() * (weekend ? 7_000 : 3_500);
      return day === 11 ? 41_200 : day === 21 ? 12_995 : Math.round(base);
    });
  })(),
};

export const HOLDINGS = [
  { name: "Vanguard FTSE All-World", sub: "182.416 × €138.42", minor: 2_524_998, gain: 486_127, pct: 23.8, color: "#cbf26b" },
  { name: "iShares Core MSCI EM IMI", sub: "312 × €34.87", minor: 1_087_944, gain: 121_208, pct: 12.5, color: "#a6d64e" },
  { name: "VW Golf VII", sub: "Valued by you · Oct 2026", minor: 949_800, gain: -60_200, pct: -6.0, color: "#6f8a33" },
  { name: "Bitcoin", sub: "0.0631 BTC · Scalable", minor: 501_140, gain: 160_422, pct: 47.1, color: "#4d5f25" },
  { name: "Cash to invest", sub: "Scalable", minor: 127_630, gain: 0, pct: 0, color: "#3a3c40" },
];

export const GOALS = [
  { name: "Japan in April", saved: 318_000, target: 450_000, plan: "€330 a month", eta: "On track · 1 Apr 2027" },
  { name: "Emergency fund", saved: 900_000, target: 900_000, plan: "Done", eta: "Fully funded" },
  { name: "New laptop", saved: 64_000, target: 180_000, plan: "€100 a month", eta: "Ready by Oct 2027" },
];
