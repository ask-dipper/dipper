// A setup skill's files are the only record we need. A brand can change the SQL, and switching
// off the skill must never make the models it already delivered disappear.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { ifMissing } from "../repo/files.ts";
import { BUILT_IN_NAMES } from "./built-in.ts";
import { referenceOf, renderDbt, stagedTables, type Reference } from "./reference.ts";

export interface Subject {
  readonly id: string;
  readonly title: string;
  readonly reference: Reference;
  readonly installed: boolean;
  readonly inputs: readonly string[];
  readonly models: readonly string[];
}

async function subject(repoDir: string, ref: Reference): Promise<Subject> {
  const models = renderDbt(ref, { staging: "ref", sql: "duckdb" })
    .filter((f) => f.path.endsWith(".sql"))
    .map((f) => f.path);
  const present = await Promise.all(
    models.map(async (path) => stat(join(repoDir, path)).then((f) => f.isFile(), ifMissing(false))),
  );
  return {
    id: `model:${ref.name}`,
    title: ref.name.charAt(0).toUpperCase() + ref.name.slice(1).replaceAll("-", " "),
    reference: ref,
    inputs: stagedTables(ref),
    models,
    installed: models.length > 0 && present.every(Boolean),
  };
}

/** Only the shipped reference files are immutable. Reconfirm the client's files on every use. */
let bundled: Promise<(Reference | undefined)[]> | undefined;
export async function subjects(repoDir: string): Promise<Subject[]> {
  bundled ??= Promise.all(BUILT_IN_NAMES.map(referenceOf));
  return Promise.all(
    (await bundled).flatMap((ref) => (ref === undefined ? [] : [subject(repoDir, ref)])),
  );
}

export function usesInput(model: Subject, source: string, tables: readonly string[]): boolean {
  return model.inputs.some((t) => tables.includes(t) || t.startsWith(`stg_${source}__`));
}
