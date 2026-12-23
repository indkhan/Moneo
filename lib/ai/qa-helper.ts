import { z } from "zod";

const LABELS: [RegExp, string, number][] = [
  [/markthalle|biokorb/i, "Groceries", 95], [/trattoria/i, "Dining", 92], [/drogerie/i, "Shopping", 88], [/stadtwerke|glasfaser/i, "Utilities", 93], [/hausverwaltung/i, "Housing", 96],
  [/gehalt|muster werke/i, "Income", 97], [/streamly/i, "Entertainment", 90], [/kletterhalle/i, "Health", 72], [/versicherung/i, "Insurance", 91], [/versandhaus/i, "Shopping", 90],
];
const line = z.object({ text: z.string() }), ref = z.string();
const sorting = z.object({ categories: z.array(z.object({ ref, name: z.string() })), items: z.array(z.object({ ref, who: z.object({ name: z.string().nullable() }), examples: z.array(z.object({ description: z.string() })) })) });
const received = z.object({ items: z.array(z.object({ ref, from: z.object({ kind: z.string(), name: z.string().nullable() }), payments: z.array(line) })) });
const moves = z.object({ items: z.array(z.object({ ref, from: z.string(), payments: z.array(z.object({ left: line, arrived: line })) })) });

function sorted({ categories, items }: z.infer<typeof sorting>) {
  return items.map(item => {
    const text = `${item.who.name ?? ""} ${item.examples.map(example => example.description).join(" ")}`, [, name, confidence] = LABELS.find(([pattern]) => pattern.test(text)) ?? [null, null, 30];
    const category = categories.find(option => option.name === name) ?? null;
    return { ref: item.ref, category: category?.ref ?? (name ? null : categories[0]?.ref ?? null), newCategory: category || !name ? null : name, merchant: item.who.name, confidence, reason: "Synthetic QA answer" };
  });
}

const understood = (text: string) => /wohngeld|flohmarkt/i.test(text) ? { meaning: "earned", confidence: 80 } : /auslegen|zurück/i.test(text) ? { meaning: "back", confidence: 85 } : { meaning: "neither", confidence: 30 };

export function qaHelperAnswer(prompt: string) {
  let asked: unknown;
  try { asked = JSON.parse(prompt.slice(prompt.indexOf("{"))); } catch { return null; }
  const sort = sorting.safeParse(asked).data, move = moves.safeParse(asked).data, money = received.safeParse(asked).data;
  const answers = sort ? sorted(sort)
    : move ? move.items.map(item => { const own = item.payments.some(({ left, arrived }) => /umbuchung|übertrag|sparen/i.test(`${left.text} ${arrived.text}`)); return { ref: item.ref, same: own, confidence: own ? 92 : 40 }; })
      : money ? money.items.map(item => ({ ref: item.ref, ...understood(item.payments.map(payment => payment.text).join(" ")), reason: "Synthetic QA answer" })) : null;
  return answers ? JSON.stringify({ answers }) : null;
}
