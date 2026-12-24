export type Meaning = "earned" | "back" | "neither";
export type MeaningAnswer = Meaning | "spent";
export const MEANING_LABELS = { earned: "Earned", back: "Money back", neither: "Doesn’t count", unsure: "Not sure", spent: "Counts as spending" } as const satisfies Record<MeaningAnswer | "unsure", string>;
