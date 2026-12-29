import { expect, test } from "bun:test";
import { SETTINGS_WORDINGS } from "./settings-wording.ts";

const containing = (text: string): unknown => expect.stringContaining(text);
const ask = (name: string, input: unknown) => SETTINGS_WORDINGS[name]?.(input);

test("A question about settings names each one and its new value.", () => {
  expect(
    ask("settings.set", { settings: { week_start: "sunday", "usage.ceiling": null } }),
  ).toMatchObject({
    question: "Change week_start and usage.ceiling for the whole workspace?",
    effect: containing("week_start: sunday\nusage.ceiling: taken out"),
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
  const schedule = { refresh: "every_30_minutes" };
  expect(ask("source.set", { source: "klaviyo", settings: { schedule } })).toMatchObject({
    question: "Give klaviyo a schedule, running every 30 minutes?",
  });
  expect(ask("theme.palette.set", { palette: "dipper" })).toMatchObject({
    effect: "New palette: dipper.",
  });
  const commit = "34ab".repeat(10);
  expect(ask("dbt.project.check", { commit })).toMatchObject({
    question: containing(commit.slice(0, 12)),
    effect: containing("scratch"),
  });
  expect(ask("dbt.project.publish", { commit, check: "reviewed-check" })).toMatchObject({
    question: containing(commit.slice(0, 12)),
    effect: containing("live"),
    details: containing("reviewed-check"),
  });
  const macro = { file: "transform/macros/tax.sql", edits: [{ old: "1.2", new: "1.25" }] };
  expect(ask("dbt.project.edit", macro)).toMatchObject({
    question: "Save a draft of transform/macros/tax.sql?",
    effect: containing("The new text is under Details."),
  });
});
