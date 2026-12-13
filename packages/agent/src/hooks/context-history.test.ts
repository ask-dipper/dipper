import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { runs } from "../test/fixtures.ts";
import { dipperNote } from "../content/notes.ts";
import { workspaceBackend } from "../support/context.ts";
import { contextHistory, contextSummary } from "./context-history.ts";

it("reopens an explicit support read as the signed-in person and keeps it out of later turns", async () => {
  const email = "account@acme.com";
  const sent: string[] = [];
  const access = { active: true };
  const workspace = {
    check: async () => {
      if (!access.active) {
        throw new Error("Disconnected");
      }
      return Promise.resolve();
    },
    approveDraft: async () => Promise.resolve(false),
    post: async (name: string) => {
      sent.push(name);
      return Promise.resolve(
        name === "__profile"
          ? {
              email,
              admin: false,
              support: true,
              role: "developer",
              groups: [],
              timezone: "UTC",
              web: false,
            }
          : { ok: true, result: { body: "Check the refund window" } },
      );
    },
  };
  const ctx = await workspaceBackend(workspace).contextOf(email);
  const question: Message = { role: "user", content: "Show this note", timestamp: 0 };
  const receipt: Message = {
    role: "toolResult",
    toolCallId: "n1",
    toolName: "run_command",
    timestamp: 1,
    isError: false,
    content: [{ type: "text", text: "Receipt only" }],
  };
  const id = "note:00000000-1234-1234-1234-123456789abc";
  const history = [question, runs("note.get", { id }, "n1"), receipt];
  const current = await contextHistory(ctx, history, 0);
  expect(JSON.stringify(current)).toContain("Check the refund window");
  access.active = false;
  expect(JSON.stringify(await contextHistory(ctx, current, 0))).not.toContain("refund window");
  const previous = await contextHistory(ctx, [...current, question], current.length);
  expect(JSON.stringify(previous)).not.toMatch(/refund window|note:00000000/u);
  expect(sent).toEqual(["__profile", "note.get"]);
});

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
