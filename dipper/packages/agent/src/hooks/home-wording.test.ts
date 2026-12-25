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
