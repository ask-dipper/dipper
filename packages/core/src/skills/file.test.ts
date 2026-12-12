import { describe, expect, it } from "bun:test";
import { checkSkill } from "./file.ts";

const RECAP = `---
name: promotion-recap
description: Recap a finished promotion event. Use after a sale ends.
access: { groups: [marketing] }
---

1. Find the promotion event in events.
2. Compare net revenue with the same event last year.
`;

describe("checkSkill", () => {
  it("reads the front matter and the steps", () => {
    expect(checkSkill("promotion-recap", RECAP)).toEqual({
      skill: {
        name: "promotion-recap",
        kind: "client",
        description: "Recap a finished promotion event. Use after a sale ends.",
        groups: ["marketing"],
        file: "skills/promotion-recap/SKILL.md",
        text: RECAP,
        instructions:
          "1. Find the promotion event in events.\n2. Compare net revenue with the same event last year.",
      },
      problems: [],
      warnings: [],
    });
  });

  it("reads the inputs a skill asks for, each required unless it says not", () => {
    const text = `---\nname: why-did-this-change\ndescription: Why a metric moved.\ninputs:\n  - { name: change, prompt: What changed? }\n  - { name: period, prompt: Over what period?, required: false }\n---\nStep one.\n`;
    expect(checkSkill("why-did-this-change", text).skill?.inputs).toEqual([
      { name: "change", prompt: "What changed?", required: true },
      { name: "period", prompt: "Over what period?", required: false },
    ]);
  });

  it("refuses two inputs with the same name, and an input without a prompt", () => {
    const twice = `---\nname: why-did-this-change\ndescription: Why a metric moved.\ninputs:\n  - { name: change, prompt: What changed? }\n  - { name: change, prompt: Which metric? }\n---\nStep one.\n`;
    expect(checkSkill("why-did-this-change", twice).problems).toEqual([
      "The skill has more than one input named change.",
    ]);
    const bare = `---\nname: why-did-this-change\ndescription: Why a metric moved.\ninputs:\n  - { name: change }\n---\nStep one.\n`;
    expect(checkSkill("why-did-this-change", bare).skill).toBeUndefined();
  });

  it("refuses an input whose prompt is blank or runs over several lines", () => {
    const withPrompt = (prompt: string): string =>
      `---\nname: why-did-this-change\ndescription: Why a metric moved.\ninputs:\n  - name: change\n    prompt: ${prompt}\n---\nStep one.\n`;
    expect(checkSkill("why-did-this-change", withPrompt('" "')).skill).toBeUndefined();
    expect(
      checkSkill("why-did-this-change", withPrompt("|\n      What changed?\n\n      And when?"))
        .skill,
    ).toBeUndefined();
    expect(checkSkill("why-did-this-change", withPrompt("What changed?")).skill).toBeDefined();
  });

  it("accepts the other Agent Skills fields, so the same file works in other agents", () => {
    const text = `---\nname: weekly-review\ndescription: Review last week.\nlicense: MIT\nmetadata: { author: acme }\n---\nStep one.\n`;
    expect(checkSkill("weekly-review", text).problems).toEqual([]);
  });

  it("needs the name to match the folder and follow the naming rules", () => {
    const text = `---\nname: Weekly_Review\ndescription: Review last week.\n---\nStep one.\n`;
    expect(checkSkill("weekly-review", text).problems).toEqual([
      "Weekly_Review isn't a skill name. Use lowercase letters, digits, and single hyphens, such as weekly-review, up to 64 characters.",
      "The skill's name, Weekly_Review, doesn't match its folder, weekly-review.",
    ]);
  });

  it("needs a description and steps", () => {
    const text = `---\nname: weekly-review\ndescription: ""\n---\n\n`;
    const { problems } = checkSkill("weekly-review", text);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^\/description /);
    expect(problems[1]).toBe("The skill has no steps after its front matter.");
  });

  it("fails a body over 2,000 words", () => {
    const body = "word ".repeat(2001);
    const text = `---\nname: weekly-review\ndescription: Review last week.\n---\n${body}\n`;
    expect(checkSkill("weekly-review", text).problems).toEqual([
      "The skill's steps are 2,001 words. Keep them under 2,000, since a long skill crowds the conversation.",
    ]);
  });

  it("warns about percentages and amounts, which go stale", () => {
    const text = `---\nname: returns-check\ndescription: Check returns.\n---\nFlag a return rate above 8% or refunds over $1,200. Use the trailing 90 days.\n`;
    expect(checkSkill("returns-check", text)).toMatchObject({
      problems: [],
      warnings: [
        "The skill names values that go stale: 8%, $1,200. Name the metric and let Dipper calculate it.",
      ],
    });
  });
});
