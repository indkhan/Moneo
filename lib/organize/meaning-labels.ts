export type Meaning = "earned" | "back" | "neither";
export const MEANING_LABELS = { earned: "Earned", back: "Money back", neither: "Doesn’t count", unsure: "Not sure" } as const satisfies Record<Meaning | "unsure", string>;
