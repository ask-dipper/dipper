// The client repo's skills folder (concept/skills.md): one folder per skill, each holding only its
// SKILL.md until the sandbox runs scripts. readSkills adds the built-in skills, and the client has
// at most MAX_SKILLS in all.
import { personalMethods } from "./personal.ts";
import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { policyNamesOf, type Person } from "../access/access.ts";
import type { Context } from "../command.ts";
import type { FileReport } from "../repo/files.ts";
import { ifMissing } from "../errors.ts";
import { builtInSkills, inAudience, skillHandoff } from "./built-in.ts";
import { checkSkill, skillFile, type CheckedSkill, type Skill } from "./file.ts";
import { agentGuidesFor } from "../guide/agent.ts";
import { RETIRED_SKILLS, switchedOff, switchedOffReports } from "./switch.ts";

/**
 * The most skills a client has, built-in ones included, since every description goes into each
 * conversation.
 */
export const MAX_SKILLS = 50;

const SKILLS_DIR = "skills";

/** One folder's skill as checked, with the report dipper validate shows for its file. */
interface FolderSkill {
  readonly folder: string;
  readonly checked: CheckedSkill;
}

/** What the skills folder holds: each folder's checked skill, and problems with the folder itself. */
export interface SkillsFolder {
  readonly skills: readonly FolderSkill[];
  readonly reports: readonly FileReport[];
}

/** Reads and checks every skill in the repo's folder. An empty result when it has no skills folder. */
async function readSkillsFolder(repoDir: string): Promise<SkillsFolder> {
  const root = join(repoDir, SKILLS_DIR);
  const entries = await readdir(root, { withFileTypes: true }).catch(ifMissing<Dirent[]>([]));
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const loose = entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => ({
      file: `${SKILLS_DIR}/${entry.name}`,
      problems: [`Put each skill in its own folder, as ${skillFile("<name>")}.`],
    }));
  const read = await Promise.all(
    folders.toSorted().map(async (folder) => readFolder(root, folder)),
  );
  return {
    skills: read.map(({ skill }) => skill),
    reports: [...loose, ...read.flatMap(({ extra }) => extra)],
  };
}

/**
 * Every skill the client ends up with, sorted by name: its own, and the built-in ones it hasn't
 * switched off or replaced with one of the same name. The one reader every surface lists from. Its
 * reports are the folder's own problems and names skills.off gives that aren't built-in skills.
 */
export async function readSkills(repoDir: string): Promise<SkillsFolder> {
  const [folder, builtIn, off] = await Promise.all([
    readSkillsFolder(repoDir),
    builtInSkills(),
    switchedOff(repoDir),
  ]);
  const own = new Set(folder.skills.map(({ folder: name }) => name));
  const kept = builtIn
    .filter(({ name }) => !own.has(name) && !off.includes(name))
    .map((skill) => ({ folder: skill.name, checked: { skill, problems: [], warnings: [] } }));
  const skills = [...folder.skills, ...kept].toSorted((a, b) => a.folder.localeCompare(b.folder));
  const tooMany =
    skills.length > MAX_SKILLS
      ? [
          {
            file: SKILLS_DIR,
            problems: [
              `The client has ${String(skills.length)} skills, built-in ones included. Keep it to ${String(MAX_SKILLS)}, since every description goes into each conversation.`,
            ],
          },
        ]
      : [];
  return { skills, reports: [...tooMany, ...folder.reports, ...switchedOffReports(off)] };
}

/** What one folder holds: its skill, and reports for its other files. */
interface FolderRead {
  readonly skill: FolderSkill;
  readonly extra: readonly FileReport[];
}

/**
 * One folder's SKILL.md, checked, and a report for each other file in it. A folder Dipper can't
 * read gets a problem of its own, so the other skills still load.
 */
async function readFolder(root: string, folder: string): Promise<FolderRead> {
  try {
    return await readFiles(root, folder);
  } catch (error) {
    // The code alone, such as EISDIR: the message names the folder's path on the server.
    const code = error instanceof Error && "code" in error ? String(error.code) : "unknown error";
    const problems = [`Dipper couldn't read the ${folder} skill (${code}).`];
    return { skill: { folder, checked: { problems, warnings: [] } }, extra: [] };
  }
}

async function readFiles(root: string, folder: string): Promise<FolderRead> {
  const names = await readdir(join(root, folder));
  const extra = names
    .filter((name) => name !== "SKILL.md")
    .map((name) => ({
      file: `${SKILLS_DIR}/${folder}/${name}`,
      problems: [
        "Only SKILL.md goes in a skill's folder for now. Scripts in skills wait for the sandbox.",
      ],
    }));
  const text = await readFile(join(root, folder, "SKILL.md"), "utf8").catch(ifMissing(undefined));
  const checked: CheckedSkill =
    text === undefined
      ? { problems: [`The ${folder} folder has no SKILL.md.`], warnings: [] }
      : checkSkill(folder, text);
  return { skill: { folder, checked }, extra };
}

/**
 * dipper validate's reports for the skills folder: the folder's own problems, names dipper.config.yaml
 * switches off that aren't built-in skills, then one report per skill file in the repo. Each group a
 * skill's access names must be one access.yaml declares.
 */
export async function validateSkills(
  repoDir: string,
  groups: readonly string[],
): Promise<FileReport[]> {
  const { skills, reports } = await readSkills(repoDir);
  const own = skills.filter(({ checked: { skill } }) => skill?.kind !== "built-in");
  const files = own.map(({ folder, checked: { skill, problems, warnings } }): FileReport => ({
    file: skillFile(folder),
    problems: [...problems, ...unknownGroups(skill, groups)],
    ...(warnings.length === 0 ? {} : { warnings }),
  }));
  return [...reports, ...files];
}

/** A problem for groups the skill's access names that access.yaml doesn't declare. */
export function unknownGroups(skill: Skill | undefined, groups: readonly string[]): string[] {
  const unknown = (skill?.groups ?? []).filter((group) => !groups.includes(group));
  return unknown.length === 0
    ? []
    : [`The skill's access names groups access.yaml doesn't declare: ${unknown.join(", ")}.`];
}

/**
 * Whether the person may run the skill. Without access, everyone may; with it, only people in one
 * of its groups (concept/skills.md). A built-in skill is also limited to the people who may run the
 * commands it needs. The skill can't widen what they see: commands still check.
 */
export function canRun(
  skill: Pick<Skill, "disabled" | "groups" | "audience">,
  person: Person,
): boolean {
  return skill.disabled !== true && isFor(skill, person);
}

/** Whether the skill is for the person, switched on or not. */
export function isFor(
  { groups, audience }: Pick<Skill, "groups" | "audience">,
  person: Person,
): boolean {
  return (
    (groups === undefined || policyNamesOf(person).some((name) => groups.includes(name))) &&
    (audience === undefined || inAudience(audience, person))
  );
}

/** Only an existing routine may still refer to a former built-in. A client folder always
 * takes precedence, even if the skill is invalid, disabled or private to another group. */
export async function savedRoutineSkill(
  context: Context,
  name: string,
): Promise<Skill | undefined> {
  const skill = (await skillsFor(context)).find((item) => item.name === name);
  const replacement = RETIRED_SKILLS.get(name);
  if (skill !== undefined || replacement === undefined) {
    return skill;
  }
  const [folder, off] = await Promise.all([
    readSkillsFolder(context.repoDir),
    switchedOff(context.repoDir),
  ]);
  if (off.includes(name) || folder.skills.some((item) => item.folder === name)) {
    return undefined;
  }
  const guide = (await agentGuidesFor(context)).find((item) => item.name === replacement);
  if (guide === undefined) {
    return undefined;
  }
  return {
    name,
    kind: "built-in",
    description: guide.description,
    ...(name === "why-did-this-change" && {
      inputs: [
        {
          name: "change",
          prompt: "What changed that you would like to understand?",
          required: true,
        },
      ],
    }),
    file: `dipper:guide/agents/${guide.name}.md`,
    text: guide.instructions,
    instructions: guide.instructions,
  };
}

/** The skills the person may run here, sorted by name. A skill with problems is left out. */
export async function skillsFor(
  context: Pick<Context, "repoDir" | "person" | "surface" | "libraryDir">,
): Promise<Skill[]> {
  const { repoDir, person, surface } = context;
  const { skills } = await readSkills(repoDir);
  const reserved = new Set(skills.map((s) => s.folder));
  const available = skills.flatMap(({ checked: { skill } }) =>
    skill !== undefined && canRun(skill, person) && skillHandoff(skill, surface) === undefined
      ? [skill]
      : [],
  );
  return [...available, ...personalMethods(context).filter((s) => !reserved.has(s.name))].toSorted(
    (a, b) => a.name.localeCompare(b.name),
  );
}
