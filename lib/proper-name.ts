const FORMS: Record<string, string> = { gmbh: "GmbH", mbh: "mbH", ag: "AG", kg: "KG", kgaa: "KGaA", se: "SE", eg: "eG", ev: "e.V.", ug: "UG", ohg: "OHG", ltd: "Ltd", inc: "Inc", llc: "LLC", sarl: "SARL", bv: "BV", co: "Co" };
const LETTERS = 5;

export function properName(name: string) {
  const letters = name.match(/\p{L}/gu) ?? [];
  if (letters.length < LETTERS || /\p{Ll}/u.test(name)) return name;
  return name.toLowerCase().replace(/\p{L}+/gu, word => FORMS[word] ?? (word.length < 4 && !/[aeiouyäöü]/.test(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1)));
}
