import { expect, it } from "bun:test";
import { checkSkill } from "./file.ts";

const file = (fields: string): string =>
  `---\nname: rule\ndescription: Guidance.\n${fields}---\n\nKeep it short.\n`;
const AUTOMATIC = "type: instruction\ntitle: Short pages\nactivation: automatic\n";

it("reads an automatic skill as a document, with the standard's own fields", () => {
  const text = file(
    `${AUTOMATIC}topics: [Dashboards]\naliases: [brevity]\nlicense: MIT\nmetadata: { team: growth }\nallowed-tools: Read\n`,
  );
  expect(checkSkill("rule", text)).toMatchObject({
    skill: { title: "Short pages", topics: ["Dashboards"], aliases: ["brevity"] },
    problems: [],
  });
});

it("refuses an automatic skill without a type and title, or with a key it doesn't know", () => {
  for (const fields of [
    "activation: automatic\n",
    "type: instruction\nactivation: automatic\n",
    "type: note\ntitle: Short pages\nactivation: automatic\n",
    "type: instruction\ntitle: Short pages\n",
    `${AUTOMATIC}owner: maya\n`,
    `${AUTOMATIC}title: Again\n`,
    `${AUTOMATIC}dipperTitle: Another title\n`,
  ]) {
    const { skill, problems } = checkSkill("rule", file(fields));
    expect(skill).toBeUndefined();
    expect(problems).not.toEqual([]);
  }
});

it("keeps a skill people run themselves as it was", () => {
  const text = file("title: Anything\nowner: maya\ndipperTitle: Short pages\n");
  expect(checkSkill("rule", text)).toMatchObject({
    skill: { title: "Short pages" },
    problems: [],
  });
});
