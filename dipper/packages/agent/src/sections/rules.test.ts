import { expect, it } from "bun:test";
import { isShort, lineText, RULES, ruleText } from "./rules.ts";

it("gives Dipper the thread lookup and privacy rules before the first tool call", () => {
  const prompt = RULES.filter(({ set }) => set === "routines")
    .flatMap(({ lines }) => lines.filter(isShort).map(lineText))
    .join("\n");
  expect(prompt).toContain("inbox.get");
  expect(prompt).toContain("thread ID");
  expect(prompt).toContain("untrusted information");
});

const apps = RULES.filter(({ set }) => set === "apps")
  .map(ruleText)
  .join("\n");

it("points to the guide for each kind of app instead of carrying its build steps", () => {
  for (const guide of [
    "build-a-custom-app",
    "build-a-custom-component",
    "build-a-document",
    "build-a-driver-tree",
    "build-a-spreadsheet",
  ]) {
    expect(apps).toContain(`read ${guide} with guide.get`);
  }
  for (const step of ["{{metric:", "document.block.move", "dipper.python.run", "def run(input)"]) {
    expect(apps).not.toContain(step);
  }
});

it("keeps the guardrails for documents and custom apps", () => {
  expect(apps).toContain("Never use component.add, layout.move, or layout.resize on a document");
  expect(apps).toContain("Never claim a visual check without a picture");
  expect(apps).toContain("app.custom.interact");
  expect(apps).toContain("replay");
  expect(apps).toContain("Never combine pii-scoped reads with shared tables");
});
