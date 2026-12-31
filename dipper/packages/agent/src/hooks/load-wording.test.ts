import { describe, expect, test } from "bun:test";
import { LOAD_WORDINGS } from "./load-wording.ts";

test("Checking a key names the columns, the table and the days, and says the source bills.", () => {
  const wording = LOAD_WORDINGS["source.table.key.check"]?.({
    source: "bigquery",
    connection: "vendor",
    table: "shipments",
    primary_key: ["order_id", "line_id"],
    window_column: "updated_at",
    from: "2026-11-01",
    to: "2026-11-03",
  });
  expect(wording?.question).toBe(
    "Check the key order_id and line_id on shipments of bigquery.vendor, from 2026-11-01 to 2026-11-03?",
  );
  expect(wording?.effect).toContain("bills for the read");
});

test("Confirming an emptied table names the source, the table and the rows that go.", () => {
  const input = { source: "bigquery", connection: "vendor", table: "items", preview: "p" };
  const ask = (rows: number) => LOAD_WORDINGS["source.table.empty.apply"]?.({ ...input, rows });
  expect(ask(1234)?.question).toBe(
    "Delete the 1,234 rows of items of bigquery.vendor, which its source has emptied? It can't be undone.",
  );
  expect(ask(1)?.question).toContain("the 1 row of items");
});

test("A schedule goes by its title, and only turning it off warns about what waits.", () => {
  const input = { load: "squarespace_load", schedule: "squarespace_refresh_schedule" };
  const shown = { title: "Squarespace · Keep up to date", summary: undefined };
  const ask = (on: boolean) => LOAD_WORDINGS["load.schedule"]?.({ ...input, on }, shown);
  expect(ask(true)?.question).toBe("Turn on the schedule Squarespace · Keep up to date?");
  expect(ask(true)?.details).toBeUndefined();
  expect(ask(false)?.question).toBe("Turn off the schedule Squarespace · Keep up to date?");
  expect(ask(false)?.details).toContain("Audits wait");
});

test("New times name the schedule once, in the question.", () => {
  const wording = LOAD_WORDINGS["load.schedule.apply"]?.(
    { changes: [{ load: "squarespace_load", schedule: "squarespace_refresh_schedule" }] },
    { title: "Squarespace · Keep up to date", summary: "Before: Daily at 6:11 AM" },
  );
  expect(wording?.question).toBe("Change when Squarespace · Keep up to date runs?");
  expect(wording?.effect).toStartWith("Before: Daily at 6:11 AM");
});

test("A refresh rule names its model and what stays as it is, and Automatic is a return.", () => {
  const ask = (rule: object) =>
    LOAD_WORDINGS["lineage.refresh.apply"]?.(
      { model: "model:fct_orders", rule, version: "v1" },
      { title: "fct_orders", summary: "Before: Automatic, after any load it reads" },
    );
  expect(ask({ at: "06:00" })?.question).toBe("Change what makes fct_orders due for a build?");
  expect(ask({ at: "06:00" })?.effect).toBe(
    "Before: Automatic, after any load it reads\n\nNo build starts now.",
  );
  expect(ask({})?.question).toBe("Return fct_orders to Automatic?");
});

describe("Recording copied history", () => {
  const input = {
    load: "shopify_orders_load",
    from: "2026-11-01",
    to: "2026-11-10",
    leaveOut: [
      { from: "2026-11-04", to: "2026-11-05" },
      { from: "2026-11-07", to: "2026-11-07" },
    ],
    rows: 1234,
    emptyDays: 1,
    unchecked: ["refunds"],
    absentTables: ["orders__discount_codes"],
  };
  const asked = (given: object) =>
    LOAD_WORDINGS["load.history.adopt.apply"]?.(given, {
      title: "Shopify orders",
      summary: undefined,
    });

  test("names the days, what is left out, and what loads then skip.", () => {
    const wording = asked(input);
    expect(wording?.question).toBe(
      "Record the copied days of Shopify orders from 2026-11-01 to 2026-11-10 as loaded?",
    );
    const effect = wording?.effect;
    expect(effect).toContain("Loads then skip these days");
    expect(effect).toContain("leaves out 2026-11-04 to 2026-11-05 and 2026-11-07");
    expect(effect).toContain("1,234 rows and 1 empty day across");
  });

  test("names what Dipper couldn't check and the tables the copy lacks.", () => {
    const effect = asked(input)?.effect;
    expect(effect).toContain("couldn't fully check refunds");
    expect(effect).toContain("The copy doesn't have orders__discount_codes");
  });

  test("says what naming only some tables leads to.", () => {
    expect(asked(input)?.effect).not.toContain("other tables");
    expect(asked({ ...input, tables: ["orders"] })?.effect).toContain(
      "other tables lack these days",
    );
  });
});
