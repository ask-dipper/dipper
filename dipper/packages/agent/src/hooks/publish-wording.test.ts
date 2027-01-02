// The question before a publish goes past checks that failed.
import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

it("keeps a question mark in an app's title when publishing it anyway", () => {
  const input = { kind: "app", name: "sold", version: 3, acknowledge: ["tests/totals.test.ts"] };
  const shown = { title: "What sold? By week", summary: undefined };
  expect(writeQuestion("draft.publish", input, shown).question).toBe(
    "Publish What sold? By week anyway?",
  );
});
