const IBAN = /^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,30}$/;

export const compactIban = (value: string) => value.replace(/\s/g, "").toUpperCase();

export function checkedIban(value: string) {
  const iban = normalizeIban(value);
  if (!iban) return null;
  const digits = [...iban.slice(4), ...iban.slice(0, 4)].map(character => parseInt(character, 36).toString()).join("");
  return BigInt(digits) % 97n === 1n ? iban : null;
}

export function normalizeIban(value: string) {
  const iban = compactIban(value);
  return IBAN.test(iban) ? iban : null;
}
