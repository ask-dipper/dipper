import { expect, it } from "bun:test";
import { isShort, lineText, RULES, ruleText } from "./rules.ts";
import { setOf, sharedRules } from "./sets.ts";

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

it("tells every conversation when and how to search what people wrote", () => {
  expect(sharedRules().match(/use context_search when/gu)).toHaveLength(1);
  expect(sharedRules()).toContain("Skip it only for simple metric lookups");
  expect(sharedRules()).toContain("before saying Dipper has no data or searching external MCPs");
  expect(sharedRules()).toContain("in each new routine run");
  expect(sharedRules()).toContain("Open what you rely on with context_get");
  expect(sharedRules()).toContain("try the other names people use");
  expect(sharedRules()).toContain('{"grep":["-inE","spring drop|launch"]}');
  expect(RULES.map(ruleText).join("\n")).not.toMatch(/\brecall\b/u);
  expect(setOf("context.search")).toBe("knowledge");
  expect(setOf("note.publish")).toBe("knowledge");
});

it("tells every conversation when to offer to keep the why, and when not to", () => {
  const rules = sharedRules();
  expect(rules.match(/Keeping the why:/gu)).toHaveLength(1);
  expect(rules).toContain("Offer once in a conversation at most");
  expect(rules).toContain("Never offer in a routine");
  expect(rules).toContain("Run note.create with a title");
  expect(rules).not.toContain("no headings");
});

it("keeps pinning a note to every chat an admin's own request, and never suggests it", () => {
  const rules = [sharedRules(), ...RULES.map(ruleText)].join("\n");
  expect(rules).toContain('activation: "always"');
  expect(rules).toContain("Set it only when an admin asks for it, and never suggest");
  expect(rules).toContain("context.always");
  expect(rules).not.toMatch(/brand\.(?:get|publish)|brand context/iu);
});

it("knows no terms, and says a word's meaning is a note", () => {
  const rules = [sharedRules(), ...RULES.map(ruleText)].join("\n");
  expect(rules).not.toMatch(/\bterm\.|\ba term\b|glossary/iu);
  expect(rules).toContain("a note titled with the word");
});

it("says when a definition is only defined, which source governs, and when to stop looking", () => {
  const rules = sharedRules();
  expect(rules).toContain("A metric's own definition governs how its number is calculated");
  expect(rules).toContain("Give the meaning and say you couldn't find a metric for it");
  expect(rules).toContain("When a part is missing, name it and stop");
  expect(rules).toContain("Never change the calculation to fit the note");
  expect(rules).toContain("Never repeat a search, or run one more only to confirm");
});
