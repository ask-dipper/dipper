// skill.preview, skill.publish, and skill.remove (concept/skills.md#who-writes-them). Skills shape
// everyone's answers, so only admins and developers write them, from the chat or the CLI, and they
// publish with no approval. They manage every skill, even one whose access leaves them out. Each
// change commits like a publish.
import { personalSkills } from "../skills/personal.ts";
import { removingSkill, type AfterRemoval } from "../notes/removal.ts";
import { changeHomes } from "../notes/lifecycle.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { ifMissing } from "../repo/files.ts";
import { changeRepoFile } from "../change-repo.ts";
import { checkSkill, skillFile } from "../skills/file.ts";
import { BUILT_IN_NAMES, builtInSkills } from "../skills/built-in.ts";
import { MAX_SKILLS, readSkills, unknownGroups } from "../skills/repo.ts";
import { SKILL_WRITERS, SkillName } from "./skills.ts";

/** How the agent is told to write the file skill.preview and skill.publish take. */
const SKILL_TEXT =
  "The whole SKILL.md: front matter between --- lines with name (the skill's name), description (what it does and when to use it), and optionally access: { groups: [...] } and inputs: [{ name: promotion, prompt: Which promotion? }], then numbered steps in Markdown. Inputs are what search asks the person before the skill runs, up to five, each with a lowercase hyphenated name and a one-line prompt, and required unless it says required: false. Write a question the skill always needs answered as an input, not as a step. Name metrics and commands, never percentages or amounts.";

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
  ...SKILL_WRITERS,
  mcp: "developer",
  run: async ({ skill, text }, context) => {
    const file = skillFile(skill);
    const own = await readFile(join(context.repoDir, file), "utf8").catch(ifMissing(null));
    const replaces = own ?? (await builtInText(skill));
    const saved = withEnding(text);
    const warnings = await checkPublication(context, skill, saved, own === null);
    return { result: { file, text: saved, replaces, warnings } };
  },
});

export const skillPublish = defineCommand({
  name: "skill.publish",
  description:
    "Adds the skill, or replaces the one with its name, in skills/<name>/SKILL.md, and commits the change as the person. Everyone its access allows can run it from then on. Admins and developers only. Check it with skill.preview first.",
  input: Written,
  output: Type.Object({ file: Type.String(), warnings: Warnings }),
  effects: "write",
  ...SKILL_WRITERS,
  mcp: "developer",
  run: async ({ skill, text }, context) => {
    const file = skillFile(skill);
    const saved = withEnding(text);
    let changed = false;
    return {
      result: await changeRepoFile(
        context,
        file,
        async (before) => {
          changed = saved !== before;
          return {
            text: saved,
            message: `${before === undefined ? "Add" : "Change"} skill ${skill}`,
            result: {
              file,
              warnings: await checkPublication(context, skill, saved, before === undefined),
            },
          };
        },
        () => {
          if (changed) {
            changeHomes(context, [`skill:${skill}`]);
          }
        },
      ),
    };
  },
});

export const skillRemove = defineCommand({
  name: "skill.remove",
  description:
    "Removes the brand's skill with this name, and commits the change as the person. A built-in skill of the same name comes back. Admins and developers only. A built-in skill can't be removed: switch it off in dipper.config.yaml instead.",
  input: Type.Object({ skill: SkillName }, { additionalProperties: false }),
  output: Type.Object({ file: Type.String() }),
  effects: "write",
  ...SKILL_WRITERS,
  mcp: "developer",
  run: async ({ skill }, context) => {
    const file = skillFile(skill);
    let cleanup: AfterRemoval | undefined;
    return {
      result: await changeRepoFile(
        context,
        file,
        async (before) => {
          if (before === undefined) {
            throw BUILT_IN_NAMES.includes(skill)
              ? new CommandError(
                  "invalid_input",
                  `${skill} is built into Dipper, so it can't be removed. To stop offering it, add it to skills.off in dipper.config.yaml.`,
                )
              : new CommandError("not_found", `There is no skill named ${skill}.`);
          }
          cleanup = await removingSkill(context, skill, before);
          return { text: undefined, message: `Remove skill ${skill}`, result: { file } };
        },
        () => {
          cleanup?.();
        },
      ),
    };
  },
});

const withEnding = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

/** The built-in skill's text, when the name is one. */
async function builtInText(name: string): Promise<string | null> {
  return (await builtInSkills()).find((each) => each.name === name)?.text ?? null;
}

/**
 * The skill's warnings. Throws with every problem: the file's own, groups access.yaml doesn't
 * declare, and, for a skill the client doesn't have yet, a client that already has as many skills
 * as it can, built-in ones included. A client's version of a built-in skill replaces it.
 */
export async function checkPublication(
  context: Context,
  skill: string,
  text: string,
  added: boolean,
  approving = false,
): Promise<string[]> {
  if (added && !approving && personalSkills.find(context, `skill:${skill}`)) {
    throw new CommandError("conflict", "Use another name for this workspace skill.");
  }
  const { skill: read, problems, warnings } = checkSkill(skill, text);
  const access = await readAccessFile(context.repoDir);
  const all = [...problems, ...unknownGroups(read, listGroups(access))];
  const { skills } = await readSkills(context.repoDir);
  const isNew = added && !skills.some(({ folder }) => folder === skill);
  if (isNew && skills.length >= MAX_SKILLS) {
    all.push(
      `The client has ${String(MAX_SKILLS)} skills, built-in ones included, the most it can have, since every description goes into each conversation. Remove one or switch a built-in one off first.`,
    );
  }
  if (all.length > 0) {
    throw new CommandError("invalid_input", all.join(" "));
  }
  return [...warnings];
}
