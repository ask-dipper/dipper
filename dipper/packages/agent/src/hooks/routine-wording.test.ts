// What a person approves before Dipper makes or changes a routine without AI, whose yes is also its
// permission to act (concept/routines.md#a-routine-without-ai).
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const SHOWN = { title: undefined, summary: undefined };
const start = { name: "command:load.start", input: { load: "shopify", settings: { days: 3 } } };

const allowing = (name: string, input: object): string | undefined =>
  writeQuestion(name, input, SHOWN).options[0]?.description;

it("shows exactly what the routine will do, and when", () => {
  const input = { name: "Monday orders", schedule: "0 9 * * 1", task: start };
  expect(writeQuestion("routine.create", input, SHOWN).question).toBe(
    "Create the routine Monday orders?",
  );
  expect(allowing("routine.create", input)).toBe(
    [
      "Mondays at 9:00 AM · workspace time",
      'Each time it runs: Start the load shopify. With settings {"days":3}.',
      "It does exactly this, as you, and doesn’t ask again. Changing what it does asks you first.",
    ].join("\n\n"),
  );
});

it("shows the new action when it changes", () => {
  const said = allowing("routine.update", { id: "r1", task: start });
  expect(said).toContain('Each time it runs: Start the load shopify. With settings {"days":3}.');
  expect(said).toContain("doesn’t ask again");
});

it("says that one which only reads changes nothing", () => {
  const task = { name: "function:workspace.weekly", input: { params: { weeks: 6 } } };
  const said = allowing("routine.create", { name: "Trend", schedule: "0 9 * * 1", task });
  expect(said).toContain("workspace.weekly");
  expect(said).toContain('"weeks":6');
  expect(said).toContain("It changes nothing.");
});
