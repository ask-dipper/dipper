import { expect, test } from "bun:test";
import { SETTINGS_WORDINGS } from "./settings-wording.ts";

const containing = (text: string): unknown => expect.stringContaining(text);
const ask = (name: string, input: unknown) => SETTINGS_WORDINGS[name]?.(input);

test("A question about settings names each one and its new value.", () => {
  expect(
    ask("settings.set", { settings: { week_start: "sunday", "usage.ceiling": null } }),
  ).toMatchObject({
    question: "Change week_start and usage.ceiling for the whole workspace?",
    allowing: containing('week_start: "sunday"\nusage.ceiling: taken out'),
  });
  expect(
    ask("source.table.set", {
      source: "google_sheets",
      connection: "catalog",
      table: "prices",
      settings: { header_row: 2 },
    }),
  ).toMatchObject({ question: "Change header_row of prices of google_sheets.catalog?" });
  expect(ask("source.set", { source: "shopify_customers", settings: { x: 1 } })).toMatchObject({
    question: "Change x of shopify_customers?",
  });
  expect(ask("theme.palette.set", { palette: "dipper" })).toMatchObject({
    allowing: "New palette: dipper.",
  });
});
