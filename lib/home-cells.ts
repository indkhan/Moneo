export const HOME_COLUMNS = 12;
export const HOME_ROWS = 12;
const PHONE_COLUMNS = 4;
export type Cells = { w: number; h: number };
export const CARD_SMALLEST: Cells = { w: 3, h: 3 };
export const cellsLabel = ({ w, h }: Cells) => `${w}×${h}`;
export const DEFAULT_WIDGETS = ["overview", "insights", "upcoming", "spending", "budgets", "accounts", "agents", "history"];
export const defaultHomeItems = () => [...DEFAULT_WIDGETS];
export const phoneCells = ({ h }: Cells): Cells => ({ w: PHONE_COLUMNS, h });
