// What a person approves before Dipper makes or changes a routine without AI, whose yes is also its
// permission to act (concept/routines.md#a-routine-without-ai).
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const SHOWN = { title: undefined, summary: undefined };
const start = { name: "command:load.start", input: { load: "shopify", settings: { days: 3 } } };

const effect = (name: string, input: object): string | undefined =>
  writeQuestion(name, input, SHOWN).effect;

it("says what the routine will do, and when, with the exact call in details", () => {
  const input = { name: "Monday orders", schedule: "0 9 * * 1", task: start };
  expect(writeQuestion("routine.create", input, SHOWN).details).toContain("days: 3");
  expect(writeQuestion("routine.create", input, SHOWN).question).toBe(
    "Create the routine Monday orders?",
  );
  expect(effect("routine.create", input)).toBe(
    [
      "Mondays at 9:00 AM · workspace time",
      "Each time it runs: Start the load shopify. See Details for its settings.",
      "It does exactly this, as you, and doesn’t ask again. Changing what it does asks you first.",
    ].join("\n\n"),
  );
});

it("shows the new action when it changes", () => {
  const said = effect("routine.update", { id: "r1", task: start });
  expect(said).toContain("Each time it runs: Start the load shopify.");
  expect(said).toContain("doesn’t ask again");
});

it("says that one which only reads changes nothing", () => {
  const task = { name: "function:workspace.weekly", input: { params: { weeks: 6 } } };
  const said = effect("routine.create", { name: "Trend", schedule: "0 9 * * 1", task });
  expect(said).toContain("workspace.weekly");
  expect(said).toContain("It changes nothing.");
});

it("says when it runs a draft, and what happens when that changes", () => {
  const input = { draft: true, code: "0123456789abcdef" };
  const task = { name: "function:workspace.weekly", input };
  const said = effect("routine.create", { name: "Trend", schedule: "0 9 * * 1", task });
  expect(said).toContain("It changes nothing.");
  expect(said).toContain("If its code changes, the routine pauses");
});
