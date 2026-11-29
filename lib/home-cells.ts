export const HOME_COLUMNS = 12;
export const HOME_ROWS = 12;
const PHONE_COLUMNS = 4;
const PHONE_FULL_FROM = 7;
export type Cells = { w: number; h: number };
export const DEFAULT_WIDGETS = ["overview", "insights", "upcoming", "spending", "budgets", "accounts", "agents", "history"];
export const defaultHomeItems = () => [...DEFAULT_WIDGETS];
export const phoneCells = ({ w, h }: Cells): Cells => ({ w: w >= PHONE_FULL_FROM ? PHONE_COLUMNS : PHONE_COLUMNS / 2, h });
