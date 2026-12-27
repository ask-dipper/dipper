import { listGroups } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { checkSkill } from "./file.ts";
import { personalSkills } from "./personal.ts";
import { MAX_SKILLS, readSkills, unknownGroups } from "./repo.ts";
import { combinedLengthWarnings } from "./scoped.ts";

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
  const existing = skills.flatMap(({ checked: { skill: item } }) => (item ? [item] : []));
  return [...warnings, ...combinedLengthWarnings(existing, read)];
}
