export const exactText = (text: string) => text.replace(/[\\%_]/g, "\\$&");
export const containingText = (text: string) => `%${exactText(text)}%`;
