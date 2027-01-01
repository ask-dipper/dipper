import { expect, it } from "bun:test";
import { RULES, ruleText } from "./rules.ts";

const apps = RULES.filter(({ set }) => set === "apps")
  .map(ruleText)
  .join("\n");

it("keeps the guardrails for custom apps", () => {
  expect(apps).toContain("Never claim a visual check without a picture");
  expect(apps).toContain("app.custom.interact");
  expect(apps).toContain("replay");
  expect(apps).toContain("Never combine pii-scoped reads with shared tables");
});
