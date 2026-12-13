import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { runs } from "../test/fixtures.ts";
import { dipperNote } from "../content/notes.ts";
import { contextSummary } from "./context-history.ts";

it("keeps Context tool arguments and receipt data out of long chat summaries", () => {
  const question: Message = { role: "user", content: "Keep investigating", timestamp: 0 };
  const allow: Message = {
    role: "user",
    content: `Allowed${dipperNote('The person allowed note.save with {"body":"first version"}.')}`,
    timestamp: 1,
  };
  expect(contextSummary([question])).toBeUndefined();
  expect(contextSummary([question, runs("query.run", {}, "query")])).toBeUndefined();
  const compacted = contextSummary([
    question,
    runs("note.save", { body: "first version" }, "save"),
    allow,
  ]);
  expect(compacted?.summary).toContain("Keep investigating");
  expect(compacted?.summary).not.toContain("first version");
  expect(contextSummary([allow])?.summary).not.toContain("first version");
});
