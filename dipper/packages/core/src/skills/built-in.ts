// The skills Dipper ships (concept/skills.md#built-in-skills). Every client has them without
// copying anything. Each names no cube, metric, or dimension, so it works on any brand's model, and
// each is limited to the people who may run the commands it needs. A client switches one off in
// dipper.config.yaml, or replaces it with a skill of the same name in its repo.
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { builds, hasRole, makesAnalyses, type Person } from "../access/access.ts";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { connectionOf, credentialAllowsWrite, offersLoads } from "../surface.ts";
import { checkSkill, type Audience, type Skill } from "./file.ts";

const FOLDER = fileURLToPath(new URL("built-in/", import.meta.url));

interface BuiltInMeta {
  readonly audience: Audience;
  readonly builds?: true;
}

/** Who may run each built-in skill, and whether it builds something over many steps. */
const BUILT_IN: Readonly<Record<string, BuiltInMeta>> = {
  "set-up-dipper": { audience: "admins", builds: true },
  "get-started": { audience: "everyone" },
  "investigate-a-change": { audience: "everyone" },
  "verify-a-number": { audience: "everyone" },
  "automate-a-workflow": { audience: "everyone", builds: true },
  "create-a-skill": { audience: "everyone", builds: true },
  "build-a-dashboard": { audience: "editors", builds: true },
  "build-a-deck": { audience: "editors", builds: true },
  "build-a-driver-tree": { audience: "editors", builds: true },
  "build-a-spreadsheet": { audience: "editors", builds: true },
  "build-a-notebook": { audience: "analysts", builds: true },
  "build-a-function": { audience: "editors", builds: true },
  "build-a-custom-component": { audience: "editors", builds: true },
  "build-a-custom-app": { audience: "editors", builds: true },
  "pyramid-principle": { audience: "editors" },
  "review-a-deck": { audience: "editors" },
  "import-a-deck": { audience: "editors", builds: true },
  "rebuild-a-tool": { audience: "editors", builds: true },
  "build-a-mart": { audience: "developers", builds: true },
  "build-a-cube": { audience: "developers", builds: true },
  "build-a-pipeline": { audience: "developers", builds: true },
  "debug-a-load": { audience: "developers" },
};

/** The built-in skills' names, sorted. */
export const BUILT_IN_NAMES: readonly string[] = readdirSync(FOLDER, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

/** Whether the person is in the audience. */
export function inAudience(audience: Audience, person: Person): boolean {
  switch (audience) {
    case "everyone":
      return true;
    case "editors":
      // The people who may draft apps. An admin needs the role too (concept/access.md#roles).
      return hasRole(person, "editor");
    case "analysts":
      return makesAnalyses(person);
    case "developers":
      return builds(person);
    case "admins":
      return person.admin;
  }
}

/** Whether this workspace has the integration a built-in skill's work needs. */
export function skillWorkHere(
  skill: Pick<Skill, "kind" | "name">,
  context: Pick<Context, "dbtChecks" | "sandbox" | "loads">,
): boolean {
  if (skill.kind !== "built-in") {
    return true;
  }
  switch (skill.name) {
    case "build-a-mart":
      return context.dbtChecks !== undefined;
    case "build-a-function":
      return context.sandbox !== undefined;
    case "debug-a-load":
      return offersLoads(context);
    default:
      return true;
  }
}

const DEVELOPER_MCP_SKILLS = new Set([
  "build-a-custom-app",
  "rebuild-a-tool",
  "build-a-function",
  "create-a-skill",
  "debug-a-load",
]);

/** Why a built-in skill can't run over this external connection, and where to continue. */
export function skillHandoff(skill: Skill, from: Surface): string | undefined {
  const surface = connectionOf(from);
  if (skill.kind !== "built-in" || surface.name !== "mcp") {
    return undefined;
  }
  if (skill.builds === true && !credentialAllowsWrite(surface)) {
    return `This connection only reads. Run /${skill.name} in Dipper chat, or reconnect with permission to make changes.`;
  }
  if (skill.name === "build-a-pipeline") {
    return "Pipeline setup needs Dipper's secure key form. Continue in Dipper chat.";
  }
  if (
    surface.profile !== "developer" &&
    (skill.audience === "developers" ||
      skill.audience === "analysts" ||
      DEVELOPER_MCP_SKILLS.has(skill.name))
  ) {
    return `This connection doesn't have the developer commands /${skill.name} needs. Continue in Dipper chat or reconnect with the developer profile.`;
  }
  return undefined;
}

/** Where a built-in skill's file is in Dipper's code, as skill.get names it. */
function builtInFile(name: string): string {
  return `dipper:skills/${name}/SKILL.md`;
}

let loaded: Promise<Skill[]> | undefined;

/** The built-in skills, sorted by name. Read once, since they change only with Dipper. */
export async function builtInSkills(): Promise<Skill[]> {
  loaded ??= Promise.all(BUILT_IN_NAMES.map(async (name) => readBuiltIn(join(FOLDER, name))));
  return loaded;
}

/** One built-in skill. Throws if it fails its checks, which its tests prevent. */
async function readBuiltIn(folder: string): Promise<Skill> {
  const name = basename(folder);
  const { skill, problems } = checkSkill(name, await readFile(join(folder, "SKILL.md"), "utf8"));
  const meta = BUILT_IN[name];
  if (skill === undefined || meta === undefined) {
    throw new Error(`The built-in ${name} skill has problems: ${problems.join(" ")}`);
  }
  return {
    ...skill,
    kind: "built-in",
    audience: meta.audience,
    ...(meta.builds === true ? { builds: true } : {}),
    file: builtInFile(name),
  };
}
