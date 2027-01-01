// The commands that write skills (concept/skills.md#who-writes-them). Anyone saves and shares their
// own. Workspace skills shape everyone's answers, so only admins and developers publish, switch and
// remove those, with no approval, even one whose access leaves them out. Each change to one commits
// like a publish.
import { checkPublication } from "../skills/publication.ts";
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { changeRepoFile, removeRepoFile } from "../model/change-repo.ts";
import { skillFile } from "../skills/file.ts";
import { Audience } from "../library/share-schema.ts";
import { BUILT_IN_NAMES } from "../skills/built-in.ts";
import { personalId, personalSkills } from "../skills/personal.ts";
import { removePersonal, savePersonal, sharePersonal } from "../skills/personal-writes.ts";
import { managesSkills, unavailable } from "../skills/saved.ts";
import { switchSkill } from "../skills/workspace.ts";
import { readSkills } from "../skills/repo.ts";
import { SkillName } from "../skills/summary.ts";

/** How the agent is told to write the file skill.save and skill.publish take. */
const SKILL_TEXT =
  "The whole SKILL.md: front matter between --- lines with name (the skill's name), description (what it does and when to use it), and optionally, on a workspace skill, access: { groups: [...] }, and on any skill inputs: [{ name: promotion, prompt: Which promotion? }], then numbered steps in Markdown. Inputs describe what the skill needs. In chat, Dipper asks for missing required details before running the steps. Declare up to five inputs, each with a lowercase hyphenated name and a one-line prompt, and required unless it says required: false. Write a question the skill always needs answered as an input, not as a step. When the skill always closes with the same table, declare its columns as output: [{ name: rate, type: number, about: The period's return rate as a fraction }], with type string, number, time, or boolean, and Dipper checks them. Name metrics and commands, never percentages or amounts.";

const SkillText = Type.String({ minLength: 1, maxLength: 40_000, description: SKILL_TEXT });

const Written = Type.Object({ name: SkillName, text: SkillText }, { additionalProperties: false });

const Warnings = Type.Array(Type.String(), {
  description:
    "What to fix that doesn't stop the skill from running, such as a percentage or an amount in its steps.",
});

export const skillSave = defineCommand({
  name: "skill.save",
  description:
    "Saves a personal skill, which only its owner can run until they share it. To change one, first read it with skill.get and saved: true, then send the whole file with its version. Show the person what changes, and who it changes for.",
  input: Type.Object(
    {
      ...Written.properties,
      version: Type.Optional(
        Type.Integer({ minimum: 1, description: "The version you read, to change a skill." }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ version: Type.Integer(), warnings: Warnings }),
  effects: "write",
  role: "viewer",
  mcp: false,
  run: async (input, context) => ({
    result: await savePersonal(context, { ...input, text: withEnding(input.text) }),
  }),
});

export const skillShare = defineCommand({
  name: "skill.share",
  description:
    "Sets which people and groups can run one of the person's own skills. They always get its latest version, and run it with their own access. Empty lists make it private again. For everyone, an admin or developer publishes it with skill.publish.",
  input: Type.Object({ name: SkillName, audience: Audience }, { additionalProperties: false }),
  output: Type.Object({ audience: Type.String() }),
  effects: "write",
  role: "viewer",
  mcp: false,
  run: async ({ name, audience }, context) => ({
    result: { audience: await sharePersonal(context, name, audience) },
  }),
});

export const skillSwitch = defineCommand({
  name: "skill.switch",
  description:
    "Switches a skill on or off for everyone who can run it. A personal skill's owner does this, and admins and developers for workspace and built-in skills.",
  input: Type.Object({ name: SkillName, enabled: Type.Boolean() }, { additionalProperties: false }),
  output: Type.Object({ enabled: Type.Boolean() }),
  effects: "write",
  role: "viewer",
  mcp: false,
  run: async ({ name, enabled }, context) => {
    await switchSkill(context, name, enabled);
    return { result: { enabled } };
  },
});

export const skillPublish = defineCommand({
  name: "skill.publish",
  description:
    "Adds the skill, or replaces the one with its name, in skills/<name>/SKILL.md, and commits the change as the person. Everyone its access allows can run it from then on. Admins and developers only. Publishing one of your own personal skills under its name moves it into the workspace. How one app must be changed is not a skill: it goes in the app's instructions.",
  input: Written,
  output: Type.Object({ file: Type.String(), warnings: Warnings }),
  effects: "write",
  role: "developer",
  orAdmin: true,
  mcp: "developer",
  run: async ({ name, text }, context) => {
    const file = skillFile(name);
    const saved = withEnding(text);
    const result = await changeRepoFile(context, file, async (before) => {
      const warnings = await checkPublication(context, name, saved, before === undefined);
      return {
        text: saved,
        message: `${before === undefined ? "Add" : "Change"} skill ${name}`,
        result: { file, warnings },
      };
    });
    if (personalSkills.find(context, personalId(name))?.owner === personOf(context)) {
      removePersonal(context, name);
    }
    return { result };
  },
});

export const skillRemove = defineCommand({
  name: "skill.remove",
  description:
    "Removes a skill for good: one of the person's own, or a workspace skill, which takes an admin or developer and commits as the person. Copies others saved stay. A built-in skill comes back once the workspace's version of it is gone, and can only be switched off, with skill.switch.",
  input: Type.Object({ name: SkillName }, { additionalProperties: false }),
  output: Type.Object({ name: Type.String() }),
  effects: "write",
  role: "viewer",
  mcp: "developer",
  run: async ({ name }, context) => {
    const { skills } = await readSkills(context.repoDir);
    if (!skills.some(({ folder }) => folder === name) && !BUILT_IN_NAMES.includes(name)) {
      removePersonal(context, name);
      return { result: { name } };
    }
    if (!managesSkills(context)) {
      throw new CommandError("forbidden", "Only admins and developers remove workspace skills.");
    }
    await removeRepoFile(context, skillFile(name), `Remove skill ${name}`, () =>
      BUILT_IN_NAMES.includes(name)
        ? new CommandError(
            "invalid_input",
            `${name} is built into Dipper, so it can't be removed. skill.switch stops offering it.`,
          )
        : unavailable(name),
    );
    return { result: { name } };
  },
});

const withEnding = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);
