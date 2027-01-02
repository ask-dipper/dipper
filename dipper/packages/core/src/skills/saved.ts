// One skill by name, wherever it is kept: a file in the client repo, built into Dipper, or a
// person's own in the library. Shows how it is saved to whoever may run it or look after it.
import Type, { type Static } from "typebox";
import { personOf } from "../access/person.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { audienceFor, canRead } from "../library/audience.ts";
import { Audience } from "../library/share-schema.ts";
import { BUILT_IN_NAMES, builtInSkills, skillHandoff } from "./built-in.ts";
import type { Skill } from "./file.ts";
import { personalId, personalSkills, runnable, type PersonalSkill } from "./personal.ts";
import { isFor, readSkills } from "./repo.ts";

export const SavedSkill = Type.Object({
  text: Type.String({ description: "The whole SKILL.md." }),
  version: Type.Optional(
    Type.Integer({ description: "On a personal skill, what skill.save needs to change it." }),
  ),
  enabled: Type.Boolean(),
  author: Type.String(),
  audience: Type.String({ description: "Who can run it." }),
  sharing: Type.Optional(Audience),
  canChange: Type.Boolean(),
});
type SavedSkill = Static<typeof SavedSkill>;

export const unavailable = (name: string): CommandError =>
  new CommandError("not_found", `There is no skill named ${name}.`);

/**
 * Who looks after the workspace's skills: developers, and admins whatever their role, since skills
 * shape everyone's answers (concept/skills.md).
 */
export const managesSkills = ({ person }: Pick<Context, "person">): boolean =>
  mayRun(person, { role: "developer", orAdmin: true }) && !person.support;

/** Whether the workspace has the name: a built-in skill's, or a folder's, whatever is in it. */
export async function isWorkspaceName(repoDir: string, name: string): Promise<boolean> {
  const { skills } = await readSkills(repoDir);
  return BUILT_IN_NAMES.includes(name) || skills.some(({ folder }) => folder === name);
}

/** A file or built-in skill of that name, switched off ones included. */
export async function workspaceSkill(
  context: Pick<Context, "repoDir">,
  name: string,
): Promise<{ skill: Skill; enabled: boolean } | undefined> {
  const { skills } = await readSkills(context.repoDir);
  const found = skills.find(({ folder }) => folder === name);
  if (found !== undefined) {
    const { skill } = found.checked;
    return skill && { skill, enabled: skill.disabled !== true };
  }
  const off = (await builtInSkills()).find((skill) => skill.name === name);
  return off && { skill: off, enabled: false };
}

function personalDetail(context: Context, row: PersonalSkill): SavedSkill {
  const own = row.owner === personOf(context);
  const { version, enabled, owner, audience } = row;
  return {
    text: runnable(row).text,
    version,
    enabled,
    author: owner,
    audience: audienceFor(context, row),
    ...(own ? { sharing: audience } : {}),
    canChange: own,
  };
}

function personalSkill(context: Context, name: string): Found {
  const row = personalSkills.find(context, personalId(name));
  if (row === undefined || !canRead(context, row)) {
    throw unavailable(name);
  }
  return { skill: runnable(row), saved: personalDetail(context, row) };
}

/** Who can run a file or a built-in skill. */
const readersOf = ({ groups, audience }: Skill): string =>
  groups?.join(", ") ?? audience ?? "Everyone in this workspace";

interface Found {
  readonly skill: Skill;
  readonly saved: SavedSkill;
}

/** How a skill is saved, for changing, copying or sharing it. */
export async function savedSkill(context: Context, name: string): Promise<Found> {
  const found = await workspaceSkill(context, name);
  if (found === undefined) {
    return personalSkill(context, name);
  }
  const { skill, enabled } = found;
  const canChange = managesSkills(context);
  const offered =
    isFor(skill, context.person) && skillHandoff(skill, context.surface) === undefined;
  if (!offered || (!enabled && !canChange)) {
    throw unavailable(name);
  }
  const author = skill.kind === "built-in" ? "Dipper" : "Workspace";
  return {
    skill,
    saved: { text: skill.text, enabled, author, audience: readersOf(skill), canChange },
  };
}
