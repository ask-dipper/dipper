// The built-in skills a client switches off, from `skills.off` in dipper.config.yaml
// (concept/skills.md#built-in-skills). A switched-off skill is on no surface.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { ifMissing, type FileReport } from "../repo/files.ts";
import { parseYaml } from "../parse.ts";
import { BUILT_IN_NAMES } from "./built-in.ts";

const CONFIG_FILE = "dipper.config.yaml";

// Retired names still matter to saved routines and existing skills.off entries.
export const RETIRED_SKILLS: ReadonlyMap<string, string> = new Map([
  ["why-did-this-change", "investigate-a-change"],
  ["my-data", "get-started"],
  ["dipper-101", "get-started"],
  ["build-app", "build-a-dashboard"],
  ["build-a-mart", "build-a-mart"],
  ["build-a-cube", "build-a-cube"],
  ["build-a-pipeline", "build-a-pipeline"],
]);

/** The part of dipper.config.yaml this module reads. Other keys are allowed and ignored. */
export const SkillsSettings = Type.Object(
  {
    off: Type.Array(Type.String(), {
      uniqueItems: true,
      description: "The built-in skills this client doesn't want, such as review-context.",
    }),
  },
  { additionalProperties: false },
);

const ConfigFile = Type.Object({ skills: Type.Optional(SkillsSettings) });

/** The names dipper.config.yaml switches off. None when it has no such list, or no file. */
export async function switchedOff(repoDir: string): Promise<readonly string[]> {
  const text = await readFile(join(repoDir, CONFIG_FILE), "utf8").catch(ifMissing(undefined));
  if (text === undefined) {
    return [];
  }
  return parseYaml(ConfigFile, text, CONFIG_FILE).skills?.off ?? [];
}

/** dipper validate's report for names in skills.off that aren't built-in skills. */
export function switchedOffReports(off: readonly string[]): FileReport[] {
  const unknown = off.filter(
    (name) =>
      !BUILT_IN_NAMES.includes(name) && !RETIRED_SKILLS.has(name) && name !== "shopify-sales",
  );
  return unknown.length === 0
    ? []
    : [
        {
          file: CONFIG_FILE,
          problems: [
            `skills.off names skills Dipper doesn't build in: ${unknown.join(", ")}. The built-in skills are ${BUILT_IN_NAMES.join(", ")}.`,
          ],
        },
      ];
}
