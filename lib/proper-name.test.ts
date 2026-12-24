import { expect, it } from "vitest";
import { properName } from "./proper-name";

it.each([["KLETTERHALLE OST", "Kletterhalle Ost"], ["MUSTER WERKE GMBH & CO KG", "Muster Werke GmbH & Co KG"], ["DHL PAKET", "DHL Paket"], ["MÜLLER-LÜDENSCHEIDT EG", "Müller-Lüdenscheidt eG"], ["REWE", "REWE"], ["Trattoria Sole", "Trattoria Sole"], ["H&M", "H&M"]])("writes %s as %s", (name, expected) => {
  expect(properName(name)).toBe(expected);
});
