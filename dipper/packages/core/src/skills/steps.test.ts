import { expect, it } from "bun:test";
import { checkSkill } from "./file.ts";
import { stepsOf } from "./steps.ts";

const file = (output: string): string =>
  `---\nname: returns\ndescription: Check returns.\n${output}---\n\n1. Query returns.\n`;
const OUTPUT = `output:
  - { name: reason, type: string, about: Why, choices: [size, color] }
  - { name: rate, type: number, about: The rate as a fraction, optional: true }
`;

it("ends a skill's steps with the table it declares, and leaves other skills as they are", () => {
  const { skill, problems } = checkSkill("returns", file(OUTPUT));
  expect(problems).toEqual([]);
  if (skill === undefined) {
    throw new Error("The skill has problems.");
  }
  const steps = stepsOf(skill, { name: "chat" });
  expect(steps).toStartWith("1. Query returns.\n\nClose with one table");
  expect(steps).toContain('"skill": "returns"');
  expect(steps).toEndWith(
    "- reason (string, one of size / color): Why\n- rate (number, may be empty): The rate as a fraction",
  );
  expect(stepsOf(skill, { name: "mcp", scope: "read" })).not.toContain("answer.chart");
  const plain = checkSkill("returns", file("")).skill;
  expect(plain && stepsOf(plain, { name: "chat" })).toBe("1. Query returns.");
});

it("says what is wrong with an output", () => {
  const twice = `${OUTPUT}  - { name: rate, type: number, about: Again }\n`;
  expect(checkSkill("returns", file(twice)).problems).toEqual([
    "The skill's output is wrong. More than one column is named rate.",
  ]);
  const choices = "output: [{ name: n, type: number, about: N, choices: [a, b] }]\n";
  expect(checkSkill("returns", file(choices)).problems.join(" ")).toContain("type must be string");
  expect(checkSkill("returns", file("output: a table\n")).problems).toHaveLength(1);
});
