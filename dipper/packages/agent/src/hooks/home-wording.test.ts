import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const ask = (changes: unknown[]) =>
  writeQuestion(
    "home.layout.edit",
    { version: 2, changes },
    { title: undefined, summary: undefined },
  );

it("says what will be erased before starting Home over", () => {
  const { question, effect } = ask([{ op: "reset" }]);
  expect(question).toBe("Start over on Home?");
  expect(effect).toContain("notes");
  expect(effect).toContain("can’t undo");
});
it("summarizes a batch of Home edits without repeating private notes", () => {
  const { effect } = ask([
    { op: "write", id: "memo", text: "Private reminder" },
    { op: "remove", id: "folder-4" },
  ]);
  expect(effect).toContain("note");
  expect(effect).toContain("folder");
  expect(effect).not.toContain("Private reminder");
});

it("words any date filter Home takes, and what it is compared with", () => {
  const words = (range: unknown) =>
    writeQuestion("home.set", { range }, { title: undefined, summary: undefined }).effect;
  const month = { operator: "in_current", unit: "month", compare: "same_period_last_year" };
  expect(words(month)).toContain("Month to date, compared with the same period last year.");
  expect(words(null)).toContain("All dates, with no comparison.");
});
