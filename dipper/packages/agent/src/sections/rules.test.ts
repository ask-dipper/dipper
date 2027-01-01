import { expect, it } from "bun:test";
import { RULES, ruleText } from "./rules.ts";
import { sharedRules } from "./sets.ts";

const apps = RULES.filter(({ set }) => set === "apps")
  .map(ruleText)
  .join("\n");

it("tells the agent to load matching skills instead of hardcoding skill names or build steps", () => {
  expect(sharedRules()).toContain("load the matching skill from the skills list with skill.get");
  for (const name of [
    "build-a-custom-app",
    "build-a-custom-component",
    "build-a-driver-tree",
    "build-a-spreadsheet",
  ]) {
    expect(apps).not.toContain(name);
  }
  for (const step of ["dipper.function(", "def run("]) {
    expect(apps).not.toContain(step);
  }
});

it("keeps the guardrails for custom apps", () => {
  expect(apps).toContain("Never claim a visual check without a picture");
  expect(apps).toContain("app.custom.interact");
  expect(apps).toContain("replay");
  expect(apps).toContain("Never combine pii-scoped reads with shared tables");
});

it("says so when no metric fits, rather than answering with a similar one", () => {
  const rules = [sharedRules(), ...RULES.map(ruleText)].join("\n");
  expect(rules).toContain("When no metric fits, say what you looked for");
  expect(rules).not.toMatch(/context_search|company-context|\bnote\.|\bevent\./u);
});
