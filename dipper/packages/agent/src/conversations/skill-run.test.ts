import type { Skill } from "@dipper/core";
import { expect, it } from "bun:test";
import { skillBlock } from "./skill-run.ts";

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
