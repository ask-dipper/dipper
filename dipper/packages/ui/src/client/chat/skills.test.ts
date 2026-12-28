import { expect, it } from "bun:test";
import { skillRun, skillTitle } from "./skills.ts";

it("labels a message that runs a template's skill, which no list has", () => {
  expect(skillRun("/template-weekly-review Make it with me.", [])).toEqual({
    name: "template-weekly-review",
    rest: "Make it with me.",
  });
  expect(skillTitle("template-weekly-review")).toBe("Weekly review template");
  expect(skillRun("/weekly-review", [])).toBeUndefined();
});
