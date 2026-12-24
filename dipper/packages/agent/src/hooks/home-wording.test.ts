import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const ask = (changes: unknown[]) =>
  writeQuestion(
    "home.layout.edit",
    { version: 2, changes },
    { title: undefined, summary: undefined },
  );

it("says what will be erased before starting Home over", () => {
  const { question, options } = ask([{ op: "reset" }]);
  expect(question).toBe("Start over on Home?");
  expect(options[0]?.description).toContain("notes");
  expect(options[0]?.description).toContain("can’t undo");
});
it("summarizes a batch of Home edits without repeating private notes", () => {
  const { options } = ask([
    { op: "write", id: "memo", text: "Private reminder" },
    { op: "remove", id: "folder-4" },
  ]);
  const details = options[0]?.description;
  expect(details).toContain("note");
  expect(details).toContain("folder");
  expect(details).not.toContain("Private reminder");
});
