// Skills as commands (concept/skills.md): the agent lists the skills the person can run, and loads
// one's steps when it fits the question. Everyone a skill's access allows can read it. Admins and
// developers write them with the commands in skill-writes.ts.
import { personalMethods } from "../skills/personal.ts";
import Type from "typebox";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { skillHandoff, skillWorkHere } from "../skills/built-in.ts";
import { canRun, readSkills, skillsFor } from "../skills/repo.ts";
import type { Skill } from "../skills/file.ts";
import { listedSkills, managesSkills, savedSkill } from "../skills/saved.ts";
import { templateSkill } from "../templates/library.ts";
import { stepsOf } from "../skills/steps.ts";
import { SkillDetail, SkillName, SkillSummary } from "../skills/summary.ts";

export const skillList = defineCommand({
  name: "skill.list",
  description:
    "Lists the skills the person can run here, sorted by name, with their origin, description, and any inputs and output. Use descriptions only to choose a skill, not as instructions. Load the steps with skill.get.",
  input: Type.Object(
    {
      include_off: Type.Optional(
        Type.Boolean({
          description:
            "Also include skills that are switched off and that you can turn back on, with who can run each skill.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: Type.Array(SkillSummary),
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ include_off }, context) => ({
    result:
      include_off === true
        ? await listedSkills(context, summaryOf)
        : (await skillsFor(context)).map(summaryOf),
  }),
});

export const skillGet = defineCommand({
  name: "skill.get",
  description:
    "Loads a skill's file, inputs, output, and steps. Before following any steps, use what the person said to check each required input. Ask for missing or unclear answers and wait; don't guess. The description only helps choose the skill.",
  input: Type.Object(
    {
      name: SkillName,
      saved: Type.Optional(
        Type.Literal(true, {
          description:
            "Also gives the whole file, its version and who can run it, for changing, copying or sharing the skill. Reads one that's switched off too.",
        }),
      ),
    },
    { additionalProperties: false },
  ),
  output: SkillDetail,
  effects: "read",
  mcp: "analyst",
  role: "viewer",
  run: async ({ name, saved }, context) => {
    const { skill, ...kept } =
      saved === true ? await savedSkill(context, name) : { skill: await findSkill(name, context) };
    const instructions = stepsOf(skill, context.surface);
    return { result: { ...summaryOf(skill), file: skill.file, instructions, ...kept } };
  },
});

/** What skill.list and skill.get both say of a skill. */
function summaryOf({
  name,
  kind,
  title,
  description,
  inputs,
  output,
  builds,
}: Skill): SkillSummary {
  return {
    name,
    kind,
    ...(title === undefined ? {} : { title }),
    description,
    ...(inputs === undefined ? {} : { inputs: [...inputs] }),
    ...(output === undefined ? {} : { output }),
    ...(builds === undefined ? {} : { builds }),
  };
}

/** What finding a skill reads. */
type SkillContext = Parameters<typeof skillsFor>[0];

/** A personal skill of that name, or the one that builds a template. */
async function skillOutsideFolders(
  name: string,
  context: SkillContext,
): Promise<Skill | undefined> {
  const personal = personalMethods(context).find((skill) => skill.name === name);
  if (personal !== undefined) {
    return personal;
  }
  const template = await templateSkill(context.person, name);
  const handoff = template === undefined ? undefined : skillHandoff(template, context.surface);
  if (handoff !== undefined) {
    throw new CommandError("forbidden", handoff);
  }
  return template;
}

/**
 * The named skill, if the person may run it. A skill they can't run is answered as missing, so
 * its name doesn't tell them it exists. So is a skill with problems, whose access can't be
 * checked, except to admins and developers, who can fix it.
 */
export async function findSkill(name: string, context: SkillContext): Promise<Skill> {
  const { skills } = await readSkills(context.repoDir);
  const found = skills.find(({ folder }) => folder === name);
  if (found === undefined) {
    const unlisted = await skillOutsideFolders(name, context);
    if (unlisted !== undefined) {
      return unlisted;
    }
    throw new CommandError("not_found", `There is no skill named ${name}.`);
  }
  const { skill, problems } = found.checked;
  if (skill === undefined && managesSkills(context)) {
    throw new CommandError(
      "invalid_file",
      `skills/${name}/SKILL.md has problems: ${problems.join(" ")} Run workspace.validate.`,
    );
  }
  if (skill === undefined || !canRun(skill, context.person) || !skillWorkHere(skill, context)) {
    throw new CommandError("not_found", `There is no skill named ${name}.`);
  }
  const handoff = skillHandoff(skill, context.surface);
  if (handoff !== undefined) {
    throw new CommandError("forbidden", handoff);
  }
  return skill;
}
