import { expect, it } from "bun:test";
import { writeQuestion } from "./wordings.ts";

const shown = { title: undefined, summary: undefined };
it("shows one approver and the exact action", () => {
  const preview = writeQuestion(
    "inbox.request",
    { to: "@dev", commands: [{ command: "pin.add", input: { app: "sales" } }] },
    shown,
  );
  expect(JSON.stringify(preview)).toContain("@dev");
  expect(JSON.stringify(preview)).toContain("sales");
});
