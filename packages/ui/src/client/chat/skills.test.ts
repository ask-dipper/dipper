import { expect, test } from "bun:test";
import { runSkill, skillRun, skillTitle, starterLabel } from "./skills.ts";

test("runs a skill by its name alone when it asked nothing", () => {
  expect(runSkill("weekly-review")).toBe("/weekly-review");
});

test("puts each answer under its question, and leaves out the ones skipped", () => {
  expect(
    runSkill("why-did-this-change", [
      { prompt: "What changed?", answer: " sales are down in the last week " },
      { prompt: "Over what period?", answer: "" },
    ]),
  ).toBe("/why-did-this-change\n\nWhat changed?\nsales are down in the last week");
});

test("calls a skill by its name as words", () => {
  expect(skillTitle("weekly-review")).toBe("Weekly review");
  expect(skillTitle("q4-plan")).toBe("Q4 plan");
});

test("a starter that runs a skill reads as running it, and other starters as they are", () => {
  expect(starterLabel("/weekly-review")).toBe('Run the "Weekly review" skill');
  expect(starterLabel("/why-did-this-change")).toBe('Run the "Why did this change" skill');
  expect(starterLabel("/new")).toBe("/new");
  expect(starterLabel("What was Net revenue last week?")).toBe("What was Net revenue last week?");
});

test("finds the skill a message runs, only when it is one of the skills", () => {
  const skills = [{ name: "weekly-review", kind: "client", description: "Last week." }] as const;
  expect(skillRun("/weekly-review\n\nWhat changed?\nsales", skills)).toEqual({
    skill: skills[0],
    rest: "What changed?\nsales",
  });
  expect(skillRun("/weekly-reviews", skills)).toBeUndefined();
  expect(skillRun("/nothing", skills)).toBeUndefined();
  expect(skillRun("weekly-review", skills)).toBeUndefined();
});
