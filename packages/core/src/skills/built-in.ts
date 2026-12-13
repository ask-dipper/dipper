// The skills Dipper ships (concept/skills.md#built-in-skills). Every client has them without
// copying anything. Each names no cube, metric, or dimension, so it works on any brand's model, and
// each is limited to the people who may run the commands it needs. A client switches one off in
// dipper.config.yaml, or replaces it with a skill of the same name in its repo.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { hasRole, type Person } from "../access/access.ts";
import type { Surface } from "../command.ts";
import { builds } from "../guide/pages.ts";
import { checkSkill, type Audience, type Skill } from "./file.ts";

/** Each built-in skill and who may run it, by the commands its steps need. */
const BUILT_IN: Readonly<Record<string, Audience>> = {
  "dipper-101": "everyone",
  "my-data": "everyone",
  "review-context": "everyone",
  "why-did-this-change": "everyone",
  // app.create needs the editor role, even for an admin.
  "build-app": "editors",
  // source.add and dbt.draft are for developers and Dipper's support account.
  "build-a-pipeline": "developers",
  // These skills draft and check dbt and Cube definitions.
  "build-a-mart": "developers",
  "build-a-cube": "developers",
  // context.publish is for admins only.
  "set-up-dipper": "admins",
  // A plugin: it drafts dbt models and cubes, which are for developers and the support account.
  "shopify-sales": "developers",
};

/**
 * The skills that build something over many steps, which Home doesn't offer to run from a button
 * (concept/skills.md).
 */
const BUILDS: ReadonlySet<string> = new Set([
  "build-app",
  "build-a-pipeline",
  "build-a-mart",
  "build-a-cube",
  "set-up-dipper",
  "shopify-sales",
]);

/** The built-in skills' names, sorted. */
export const BUILT_IN_NAMES: readonly string[] = Object.keys(BUILT_IN).toSorted();

/** Whether the person is in the audience. */
export function inAudience(audience: Audience, person: Person): boolean {
  switch (audience) {
    case "everyone":
      return true;
    case "editors":
      // The people who may draft apps. An admin needs the role too (concept/access.md#roles).
      return hasRole(person, "editor");
    case "developers":
      return builds(person);
    case "admins":
      return person.admin;
  }
}

/** Why a built-in skill can't run over this external connection, and where to continue. */
export function skillHandoff(skill: Skill, surface: Surface): string | undefined {
  if (skill.kind !== "built-in" || surface.name !== "mcp") {
    return undefined;
  }
  if (skill.name === "review-context") {
    return "Run /review-context privately in Dipper chat.";
  }
  if (skill.name === "build-a-pipeline") {
    return "Run /build-a-pipeline in Dipper chat. If the source needs a key, enter it in the secure form in Dipper chat, never in a message.";
  }
  // The developer profile offers the commands that draft and check models and cubes.
  const models = surface.profile !== "developer";
  if (models && ["shopify-sales", "build-a-mart", "build-a-cube"].includes(skill.name)) {
    return `Run /${skill.name} in Dipper chat, which drafts and checks the models and cubes.`;
  }
  if (surface.scope !== "write" && ["build-app", "set-up-dipper"].includes(skill.name)) {
    return `This connection only reads. Run /${skill.name} in Dipper chat, or reconnect with permission to make changes.`;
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
  loaded ??= Promise.all(BUILT_IN_NAMES.map(readBuiltIn));
  return loaded;
}

/** One built-in skill. Throws if it fails its checks, which its tests prevent. */
async function readBuiltIn(name: string): Promise<Skill> {
  const path = fileURLToPath(new URL(`built-in/${name}/SKILL.md`, import.meta.url));
  const { skill, problems } = checkSkill(name, await readFile(path, "utf8"));
  const audience = BUILT_IN[name];
  if (skill === undefined || audience === undefined) {
    throw new Error(`The built-in ${name} skill has problems: ${problems.join(" ")}`);
  }
  return {
    ...skill,
    kind: "built-in",
    audience,
    ...(BUILDS.has(name) ? { builds: true } : {}),
    file: builtInFile(name),
  };
}
