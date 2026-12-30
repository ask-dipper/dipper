import { expect, test } from "bun:test";
import Type from "typebox";
import { strict } from "../strict.ts";
import { DocumentFields } from "./document.ts";
import { legacyTitle, printDocument, readDocument } from "../markdown.ts";

const Note = Type.Object({ type: Type.Literal("note"), ...DocumentFields }, strict);
const valid = { type: "note" as const, title: "Priorities: January #1", topics: ["Retail"] };

test("front matter and body round trip including Markdown rules and an empty body", () => {
  for (const body of ["", "# Why\r\n\r\n---\n\n- Unchanged.\n", "---\ntitle: body only\n---"]) {
    expect(readDocument(Note, printDocument(valid, body))).toEqual({
      value: { header: valid, body },
    });
  }
});

test("document writes never invent a title or trust unknown metadata", () => {
  for (const override of [
    { title: undefined },
    { title: " " },
    { title: "Too\nlong" },
    { title: " space" },
    { title: "ok\n" },
    { aliases: ["foo", "foo"] },
    { topics: [""] },
    { owner: "someone" },
    { type: "event" },
  ]) {
    expect(readDocument(Note, printDocument({ ...valid, ...override }, "# Title"))).toHaveProperty(
      "problems",
    );
  }
  for (const extra of [
    "title: Duplicate",
    "aliases: &a [one]\ntopics: *a",
    "title: [",
    "x".repeat(100_000),
  ]) {
    expect(readDocument(Note, `---\ntype: note\ntitle: OK\n${extra}\n---\n`)).toHaveProperty(
      "problems",
    );
  }
});

test("read-only legacy labels are plain, bounded, and cannot split a surrogate pair", () => {
  expect(legacyTitle("\n## First heading  \n\nSecond", "Note")).toBe("First heading");
  expect(legacyTitle("First line\nSecond", "Note")).toBe("First line");
  expect(legacyTitle("", "Note")).toBe("Note");
  const title = legacyTitle("🐦".repeat(300), "Note");
  expect(title.isWellFormed()).toBe(true);
  expect(title.length).toBeLessThanOrEqual(240);
});
