const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const buttonBase = `inline-flex min-h-10 lg:min-h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[13.5px] font-medium disabled:opacity-50 ${focus}`;

export const control = `h-10 min-w-0 lg:h-9 rounded-lg border border-input bg-card px-3 text-sm text-foreground disabled:opacity-60 ${focus}`;
export const textarea = `min-w-0 rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground ${focus}`;
export const amountControl = `${control} text-right font-mono tabular-nums`;
export const fieldLabel = "grid min-w-0 content-start gap-1 text-xs text-muted-foreground";
export const primaryButton = `${buttonBase} bg-primary px-4 text-primary-foreground hover:opacity-90`;
export const outlineButton = `${buttonBase} border border-input px-3 hover:bg-muted`;
export const ghostButton = `${buttonBase} px-3 text-muted-foreground hover:bg-muted hover:text-foreground`;
export const quietLink = `text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline ${focus}`;
export const chip = (active: boolean) => `relative inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[13px] lg:min-h-8 font-medium has-focus-visible:outline-2 has-focus-visible:outline-brand ${focus} ${active ? "border-foreground bg-foreground text-background" : "border-input hover:bg-muted"}`;
export const chipInput = "absolute inset-0 size-full cursor-pointer appearance-none rounded-full opacity-0 disabled:cursor-not-allowed";
