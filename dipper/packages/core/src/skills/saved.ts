// One skill by name, wherever it is kept: a file in the client repo, built into Dipper, or a
// person's own in the library. Shows how it is saved to whoever may run it or look after it.
import { personOf } from "../access/person.ts";
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { audienceFor, canRead } from "../library/audience.ts";
import { BUILT_IN_NAMES, builtInSkills, skillHandoff, skillWorkHere } from "./built-in.ts";
import type { Skill } from "./file.ts";
import { personalId, personalSkills, runnable, type PersonalSkill } from "./personal.ts";
import { isFor, readSkills } from "./repo.ts";
import type { SavedSkill, SkillSummary } from "./summary.ts";
import { switchedOff } from "./switch.ts";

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

interface CatalogEntry {
  readonly skill: Skill;
  readonly off: boolean;
  readonly audience: string;
  readonly canChange: boolean;
}

/** Whether a workspace or built-in skill is offered to this person on this surface. */
function isOffered(skill: Skill, context: Context): boolean {
  return (
    isFor(skill, context.person) &&
    skillWorkHere(skill, context) &&
    skillHandoff(skill, context.surface) === undefined
  );
}

/** Switched-off built-in skills that an admin or developer can turn back on. */
function offBuiltInEntries(
  builtIn: readonly Skill[],
  offBuiltIns: readonly string[],
  reserved: ReadonlySet<string>,
  context: Context,
): CatalogEntry[] {
  return builtIn
    .filter(
      (skill) =>
        !reserved.has(skill.name) && offBuiltIns.includes(skill.name) && isOffered(skill, context),
    )
    .map((skill) => ({ skill, off: true, audience: readersOf(skill), canChange: true }));
}

/** Every workspace and built-in skill the person sees on the Skills page, off ones included. */
async function workspaceCatalog(context: Context): Promise<{
  readonly entries: CatalogEntry[];
  readonly reserved: ReadonlySet<string>;
}> {
  const [{ skills }, builtIn, offBuiltIns] = await Promise.all([
    readSkills(context.repoDir),
    builtInSkills(),
    switchedOff(context.repoDir),
  ]);
  const admin = managesSkills(context);
  const reserved = new Set(skills.map((item) => item.folder));
  const entries = skills.flatMap(({ checked: { skill } }): CatalogEntry[] => {
    if (skill === undefined || !isOffered(skill, context)) {
      return [];
    }
    const off = skill.disabled === true;
    return !off || admin ? [{ skill, off, audience: readersOf(skill), canChange: admin }] : [];
  });
  if (admin) {
    entries.push(...offBuiltInEntries(builtIn, offBuiltIns, reserved, context));
  }
  return { entries, reserved };
}

/** Personal skills the person sees on the Skills page, including their own switched-off ones. */
function personalCatalog(context: Context, reserved: ReadonlySet<string>): CatalogEntry[] {
  const me = personOf(context);
  const entries: CatalogEntry[] = [];
  for (const row of personalSkills.list(context)) {
    if (reserved.has(row.name)) {
      continue;
    }
    const own = row.owner === me;
    if (row.enabled ? canRead(context, row) : own) {
      entries.push({
        skill: runnable(row),
        off: !row.enabled,
        audience: audienceFor(context, row),
        canChange: own,
      });
    }
  }
  return entries;
}

/** All skills for the Skills page (enabled + manageable switched-off), sorted by name. */
export async function listedSkills(
  context: Context,
  toSummary: (skill: Skill) => SkillSummary,
): Promise<SkillSummary[]> {
  const { entries, reserved } = await workspaceCatalog(context);
  return [...entries, ...personalCatalog(context, reserved)]
    .toSorted((a, b) => a.skill.name.localeCompare(b.skill.name))
    .map(({ skill, off, audience, canChange }) => ({
      ...toSummary(skill),
      ...(off ? { off: true as const } : {}),
      audience,
      canChange,
    }));
}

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
