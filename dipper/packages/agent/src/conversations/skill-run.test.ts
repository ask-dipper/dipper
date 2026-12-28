import type { Skill } from "@dipper/core";
import { expect, it } from "bun:test";
import { skillBlock, skillsSection } from "./skill-run.ts";

const skill: Skill = {
  name: "promotion-recap",
  kind: "client",
  description: "Review a promotion",
  file: "skills/promotion-recap/SKILL.md",
  text: "Compare sales by channel.",
  instructions: "Compare sales by channel.",
};

it("withholds the steps of a bare skill command until required details are collected", () => {
  const input = { name: "promotion", prompt: "Which promotion?", required: true };
  const block = skillBlock({ ...skill, inputs: [input] }, false);
  expect(block).toContain(input.prompt);
  expect(block).toContain("Ask for the missing required inputs and wait");
  expect(block).not.toContain(skill.instructions);
  expect(skillBlock({ ...skill, inputs: [{ ...input, required: false }] }, false)).toContain(
    skill.instructions,
  );
});

it("lists built-in skills by name only and client skills with their first sentence", () => {
  const builtIn: Skill = {
    name: "build-a-dashboard",
    kind: "built-in",
    description: "Design, draft, and verify a dashboard. Use for new dashboards.",
    file: "dipper:skills/build-a-dashboard/SKILL.md",
    text: "Steps.",
    instructions: "Steps.",
  };
  const personal: Skill = {
    name: "my-check",
    kind: "personal",
    description: "Private check.",
    file: "personal:my-check",
    text: "Steps.",
    instructions: "Steps.",
  };
  const section = skillsSection([builtIn, skill, personal]);
  expect(section).toContain("Built-in skills: build-a-dashboard");
  expect(section).not.toContain("Design, draft, and verify a dashboard");
  expect(section).toContain("- promotion-recap: Review a promotion");
  expect(section).not.toContain("my-check");
});
