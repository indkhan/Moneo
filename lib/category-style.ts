export type CategoryIcon = "groceries" | "dining" | "coffee" | "home" | "utilities" | "phone" | "transport" | "car" | "travel" | "health" | "sport" | "shopping" | "clothes" | "subscriptions" | "entertainment" | "insurance" | "fees" | "income" | "investments" | "transfer" | "education" | "gifts" | "pets" | "family" | "taxes" | "loan" | "cash" | "bet" | "other" | "none";

const STYLES: [RegExp, CategoryIcon, number][] = [
  [/grocer|supermarket|lebensmittel/, "groceries", 145],
  [/coffee|cafe|café/, "coffee", 55],
  [/dining|eating|restaurant|food|takeaway|lunch/, "dining", 38],
  [/rent|housing|home|mortgage|miete|household|furnit/, "home", 262],
  [/phone|mobile|internet|telecom/, "phone", 215],
  [/utilit|electric|energy|water|heating|strom/, "utilities", 88],
  [/fuel|petrol|parking|\bcar\b|auto/, "car", 232],
  [/transport|train|bus|transit|commut|taxi/, "transport", 232],
  [/travel|holiday|hotel|flight|trip|vacation/, "travel", 195],
  [/health|doctor|pharma|medical|dentist/, "health", 12],
  [/sport|gym|fitness/, "sport", 168],
  [/cloth|fashion/, "clothes", 330],
  [/shop|electronic|amazon/, "shopping", 330],
  [/subscri|software|stream/, "subscriptions", 292],
  [/entertain|cinema|music|game|leisure|fun|hobb/, "entertainment", 312],
  [/insur|versicher/, "insurance", 248],
  [/tax|steuer/, "taxes", 28],
  [/\bfee|charge|bank|interest/, "fees", 28],
  [/salary|income|wage|job|freelance|payroll|gehalt|refund|bonus/, "income", 158],
  [/invest|stock|etf|dividend|saving/, "investments", 175],
  [/transfer/, "transfer", 240],
  [/educat|school|course|university|book|tuition/, "education", 275],
  [/gift|donat|charit/, "gifts", 350],
  [/\bpet|\bdog|\bcat\b|\bvet\b/, "pets", 70],
  [/kid|child|family|baby/, "family", 20],
  [/loan|debt|lent|borrow/, "loan", 300],
  [/cash|atm|withdraw/, "cash", 130],
  [/\bbet|gambl|lotter|casino/, "bet", 345],
];

const FALLBACK_HUES = [210, 285, 65, 180, 320, 110, 0, 250];

export function categoryStyle(name: string | null | undefined): { icon: CategoryIcon; hue: number } {
  if (!name) return { icon: "none", hue: 260 };
  const lower = name.toLowerCase();
  const match = STYLES.find(([pattern]) => pattern.test(lower));
  if (match) return { icon: match[1], hue: match[2] };
  let hash = 0;
  for (const character of lower) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return { icon: "other", hue: FALLBACK_HUES[hash % FALLBACK_HUES.length] ?? 210 };
}

export const categorySlug = (name: string) => name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").replace(/[^a-z0-9-]/g, letter => `u${letter.codePointAt(0)?.toString(16)}`) || "none";
