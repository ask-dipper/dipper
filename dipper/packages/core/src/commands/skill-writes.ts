// skill.preview, skill.publish, and skill.remove (concept/skills.md#who-writes-them). Skills shape
// everyone's answers, so only admins and developers write them, from the chat or the CLI, and they
// publish with no approval. They manage every skill, even one whose access leaves them out. Each
// change commits like a publish.
import { checkPublication } from "../skills/publication.ts";
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { changeRepoFile, removeRepoFile } from "../model/change-repo.ts";
import { checkSkill, skillFile } from "../skills/file.ts";
import { BUILT_IN_NAMES, builtInSkills } from "../skills/built-in.ts";
import { requireSkillAuthority } from "./skill-authority.ts";
import { SkillName } from "../skills/summary.ts";

/** How the agent is told to write the file skill.preview and skill.publish take. */
const SKILL_TEXT =
  "The whole SKILL.md: front matter between --- lines with name (the skill's name), description (what it does and when to use it), and optionally access: { groups: [...] } and inputs: [{ name: promotion, prompt: Which promotion? }], then numbered steps in Markdown. One with activation: automatic also needs type: instruction and title (one line in plain words), and may list topics and aliases; it takes no other keys. Inputs describe what the skill needs. In chat, Dipper asks for missing required details before running the steps. Declare up to five inputs, each with a lowercase hyphenated name and a one-line prompt, and required unless it says required: false. Write a question the skill always needs answered as an input, not as a step. When the skill always closes with the same table, declare its columns as output: [{ name: rate, type: number, about: The period's return rate as a fraction }], with type string, number, time, or boolean, and Dipper checks them. Name metrics and commands, never percentages or amounts.";

const SkillText = Type.String({ minLength: 1, maxLength: 40_000, description: SKILL_TEXT });

const Written = Type.Object({ skill: SkillName, text: SkillText }, { additionalProperties: false });

const Warnings = Type.Array(Type.String(), {
  description:
    "What to fix that doesn't stop the skill from running, such as a percentage or an amount in its steps.",
});

export const skillPreview = defineCommand({
  name: "skill.preview",
  description:
    "Checks a skill file and returns it as skill.publish would save it, beside the file it would replace, without saving it. Admins and developers only. Show it to the person before publishing. A built-in skill's name checks the brand's own version, which replaces the built-in one for this client once published.",
  input: Written,
  output: Type.Object({
    file: Type.String(),
    text: Type.String(),
    replaces: Type.Union([Type.String(), Type.Null()], {
      description:
        "The skill's file as it is now, the built-in skill's when the brand has no version of its own, or null for a new skill.",
    }),
    warnings: Warnings,
  }),
  effects: "read",
  role: "editor",
  orAdmin: true,
  mcp: "developer",
  run: async ({ skill, text }, context) => {
    const file = skillFile(skill);
    const own = await repoText(context.repoDir, file);
    const replaces = own ?? (await builtInText(skill));
    const saved = withEnding(text);
    const warnings = await checkPublication(context, skill, saved, own === undefined);
    await requireSkillAuthority(
      context,
      checkSkill(skill, saved).skill,
      own === undefined ? undefined : checkSkill(skill, own).skill,
    );
    return { result: { file, text: saved, replaces, warnings } };
  },
});

export const skillPublish = defineCommand({
  name: "skill.publish",
  description:
    "Adds the skill, or replaces the one with its name, in skills/<name>/SKILL.md, and commits the change as the person. Everyone its access allows can run it from then on. Admins and developers can publish any skill; editors can publish skills scoped to apps or notebooks they can edit. Check it with skill.preview first.",
  input: Written,
  output: Type.Object({ file: Type.String(), warnings: Warnings }),
  effects: "write",
  role: "editor",
  orAdmin: true,
  mcp: "developer",
  run: async ({ skill, text }, context) => {
    const file = skillFile(skill);
    const saved = withEnding(text);
    return {
      result: await changeRepoFile(context, file, async (before) => {
        const warnings = await checkPublication(context, skill, saved, before === undefined);
        await requireSkillAuthority(
          context,
          checkSkill(skill, saved).skill,
          before === undefined ? undefined : checkSkill(skill, before).skill,
        );
        return {
          text: saved,
          message: `${before === undefined ? "Add" : "Change"} skill ${skill}`,
          result: { file, warnings },
        };
      }),
    };
  },
});

export const skillRemove = defineCommand({
  name: "skill.remove",
  description:
    "Removes the brand's skill with this name, and commits the change as the person. A built-in skill of the same name comes back. Admins and developers can remove any client skill; editors can remove skills scoped to apps or notebooks they can edit. A built-in skill can't be removed: switch it off with skill.switch instead.",
  input: Type.Object({ skill: SkillName }, { additionalProperties: false }),
  output: Type.Object({ file: Type.String() }),
  effects: "write",
  role: "editor",
  orAdmin: true,
  mcp: "developer",
  run: async ({ skill }, context) => {
    const file = skillFile(skill);
    const existing = await repoText(context.repoDir, file);
    if (existing !== undefined) {
      await requireSkillAuthority(context, undefined, checkSkill(skill, existing).skill);
    }
    const gone = (): CommandError =>
      BUILT_IN_NAMES.includes(skill)
        ? new CommandError(
            "invalid_input",
            `${skill} is built into Dipper, so it can't be removed. skill.switch stops offering it.`,
          )
        : new CommandError("not_found", `There is no skill named ${skill}.`);
    return {
      result: await removeRepoFile(context, file, `Remove skill ${skill}`, gone),
    };
  },
});

const withEnding = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

/** The built-in skill's text, when the name is one. */
async function builtInText(name: string): Promise<string | null> {
  return (await builtInSkills()).find((each) => each.name === name)?.text ?? null;
}
