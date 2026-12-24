// What a person approves before Dipper makes an alert, with its check and schedule as words.
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const SHOWN = { title: undefined, summary: undefined };
const query = { measures: ["orders.count"] };
const schedule = { every: "week", weekday: "monday", hour: 9 };

it("says what a preset watches and when a plain schedule runs", () => {
  const preset = { measure: "orders.count", comparison: "below", threshold: 50 };
  const asked = writeQuestion("alert.create", { query, preset, schedule }, SHOWN);
  expect(asked.question).toBe("Activate the alert “orders.count falls below 50”?");
  expect(JSON.stringify(asked)).toContain("Mondays at 9:00 AM · workspace time");
  expect(JSON.stringify(asked)).toContain("orders.count falls below 50");
});

it("shows the SQL a person wrote", () => {
  const sql = "SELECT true AS triggered";
  const input = { name: "Always", query, sql, schedule: "0 9 * * *" };
  const asked = writeQuestion("alert.create", input, SHOWN);
  expect(asked.question).toBe("Activate the alert “Always”?");
  expect(JSON.stringify(asked)).toContain(sql);
});
