export const CARD_SIZES = {
  S: { label: "S", columns: 2, span: "lg:col-span-2", width: 340 },
  M: { label: "M", columns: 3, span: "lg:col-span-3", width: 520 },
  L: { label: "L", columns: 4, span: "lg:col-span-4", width: 700 },
  XL: { label: "XL", columns: 6, span: "lg:col-span-6", width: 1080 },
} as const;
export type CardSize = keyof typeof CARD_SIZES;
export const CARD_SIZE_KEYS = Object.keys(CARD_SIZES) as CardSize[];
export const CARD_BODY_HEIGHT = 236;
export const CARD_FRAME_PADDING = 56;
const CARD_HEADER_HEIGHT = 28, CARD_BODY_GAP = 12;
export const CARD_HEIGHT = CARD_BODY_HEIGHT + CARD_HEADER_HEIGHT + CARD_BODY_GAP + CARD_FRAME_PADDING;
const isCardSize = (value: unknown): value is CardSize => typeof value === "string" && Object.hasOwn(CARD_SIZES, value);
export const cardSize = (value: string): CardSize => isCardSize(value) ? value : "M";
