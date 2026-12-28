// What a person approves before Dipper makes a routine with a check, with the check and the schedule
// as words (concept/alerts.md).
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const SHOWN = { title: undefined, summary: undefined };
const query = { measures: ["orders.count"] };
const schedule = { every: "week", weekday: "monday", hour: 9 };
const preset = { measure: "orders.count", comparison: "below", threshold: 50 };

it("says what an alert's preset watches and when it is looked at", () => {
  const asked = writeQuestion("routine.create", { check: { query, preset }, schedule }, SHOWN);
  expect(asked.question).toBe("Activate the alert “orders.count falls below 50”?");
  expect(asked.effect).toBe(
    [
      "Mondays at 9:00 AM · workspace time",
      "Tells you in your inbox and by email when it becomes true.",
      "Watches for orders.count falls below 50.",
    ].join("\n"),
  );
});

it("shows the SQL a person wrote", () => {
  const sql = "SELECT true AS triggered";
  const input = { name: "Always", check: { query, sql }, schedule: "0 9 * * *" };
  const asked = writeQuestion("routine.create", input, SHOWN);
  expect(asked.question).toBe("Activate the alert “Always”?");
  expect(JSON.stringify(asked)).toContain(sql);
});

it("says what runs once the check turns true, in a chat or without one", () => {
  const given = { name: "Slow day", check: { query, preset }, schedule };
  const chat = writeQuestion("routine.create", { ...given, prompt: "Find out why." }, SHOWN);
  expect(chat.question).toBe("Create the routine Slow day?");
  expect(chat.effect).toContain("runs only when orders.count falls below 50 turns true");
  expect(chat.effect).toContain("it is asked: Find out why.");
  const task = { name: "command:load.start", input: { load: "shopify" } };
  const plain = writeQuestion("routine.create", { ...given, task }, SHOWN);
  expect(plain.effect).toContain(
    "Each time orders.count falls below 50 turns true: Start the load shopify.",
  );
});
