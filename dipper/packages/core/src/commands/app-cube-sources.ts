// The dashboard, its split picker and every branch of a split must agree about which model to read.
import { isDerived, type App } from "@dipper/contracts";
import { unsplittable } from "../apps/split.ts";
import { membersOf } from "../apps/validate.ts";
import { ifRefused } from "../errors.ts";
import {
  cubesInFiles,
  membersOf as cubeMembers,
  sqlOf,
  type Located,
  type ModelCube,
} from "../model/model.ts";
import { buildModelReach, referencesIn, viewsIn } from "../model/view-reach.ts";
import type { LiveFile } from "../repo/live-files.ts";
import { cubeOf, type OpenCubeDraft } from "./draft-overlay.ts";

const source = (member: string): string => member.split(".", 1)[0] ?? member;

/** A hand-written model file may use syntax only Cube reads. */
function definitions(file: LiveFile): Located[] {
  try {
    return cubesInFiles([file]);
  } catch (error) {
    return ifRefused<Located[]>([], "invalid_file")(error);
  }
}

/** Sources of a view, including fields it exposes under another name. */
function addPath(
  members: Set<string>,
  path: string,
  fields: "*" | readonly (string | { name: string })[] = [],
): void {
  const cubes = path.split(".");
  for (const name of cubes) {
    members.add(name);
  }
  for (const field of fields === "*" ? ["*"] : fields) {
    members.add(`${cubes.at(-1) ?? path}.${typeof field === "string" ? field : field.name}`);
  }
}

function addViews(
  members: Set<string>,
  files: readonly LiveFile[],
  open: readonly OpenCubeDraft[],
): Set<string> {
  const names = new Set([...members].map(source));
  const used = new Set<string>();
  for (const file of files) {
    for (const view of viewsIn(file).filter(({ name }) => names.has(name))) {
      used.add(file.file);
      for (const { join_path, includes } of view.cubes ?? []) {
        addPath(members, join_path, includes);
      }
    }
  }
  for (const draft of open) {
    if (draft.kind === "cube.view" && names.has(draft.name)) {
      for (const { path, fields } of draft.definition.paths) {
        addPath(members, path, fields);
      }
    }
  }
  return used;
}

function newCubes(open: readonly OpenCubeDraft[]): ModelCube[] {
  return open.flatMap((draft) =>
    draft.kind !== "cube"
      ? []
      : [
          {
            name: draft.name,
            joins: (draft.definition.joins ?? []).map(({ to, relationship }) => ({
              name: to,
              relationship: relationship ?? "many_to_one",
            })),
          },
        ],
  );
}

/** Include every cube a scalar dataset can split by, before a particular split is chosen. */
function addSplits(members: Set<string>, app: App, cubes: ModelCube[]): void {
  const scalar = Object.entries(app.datasets ?? {}).flatMap(([name, dataset]) =>
    isDerived(dataset) || unsplittable(name, dataset) !== undefined
      ? []
      : [(dataset.measures ?? []).map(source)],
  );
  if (scalar.length === 0) {
    return;
  }
  const reach = buildModelReach(cubes, []);
  const choices = new Set(
    scalar.flatMap((facts) => [...facts, ...reach.sharedDimensionCubes(facts)]),
  );
  for (const cube of cubes) {
    if (choices.has(cube.name)) {
      addPath(members, cube.name, cube.dimensions ?? []);
    }
  }
}

/** A new metric or dimension can reference a published member whose cube has an open edit. */
function draftedSql(open: readonly OpenCubeDraft[]): Map<string, string[]> {
  const sql = new Map<string, string[]>();
  for (const draft of open) {
    if (draft.kind === "metric" || draft.kind === "dimension" || draft.kind === "segment") {
      const where = draft.kind === "metric" ? draft.definition.filter : undefined;
      sql.set(draft.name, [draft.definition.sql ?? "", where ?? ""]);
    }
  }
  return sql;
}

/** Follow calculations, filters and inheritance in both versions of a cube. The set visits each
 * new member exactly once, even when an unfinished edit has a circular reference. */
function follow(members: Set<string>, cubes: ModelCube[], open: readonly OpenCubeDraft[]): void {
  const byName = Map.groupBy(cubes, (cube) => cube.name);
  const sql = draftedSql(open);
  for (const member of members) {
    const [name = "", short] = member.split(".");
    const expressions = [...(sql.get(member) ?? [])];
    for (const cube of byName.get(name) ?? []) {
      if (cube.extends !== undefined) {
        members.add(short === undefined ? cube.extends : `${cube.extends}.${short}`);
      }
      const reads = cubeMembers(cube).filter((field) => short === "*" || field.name === short);
      expressions.push(...reads.flatMap(sqlOf));
    }
    for (const ref of expressions.flatMap((text) => referencesIn(name, text))) {
      members.add(ref);
    }
  }
}

/** A whole-file edit applies even if it was saved under a different cube in that file. */
export function draftsBehind(
  app: App,
  live: readonly LiveFile[],
  open: readonly OpenCubeDraft[],
): OpenCubeDraft[] {
  const members = new Set(membersOf(app));
  const edited = open.flatMap((draft) =>
    draft.kind === "cube.view.edit" || draft.kind === "cube.edit" ? [draft.definition] : [],
  );
  const files = [...live, ...edited];
  const model = files.flatMap(definitions);
  const cubes = [...model.map(({ cube }) => cube), ...newCubes(open)];
  const used = addViews(members, files, open);
  addSplits(members, app, cubes);
  follow(members, cubes, open);
  const names = new Set([...members].map(source));
  for (const { file, cube } of model) {
    if (names.has(cube.name)) {
      used.add(file);
    }
  }
  return open.filter((draft) => {
    if (draft.kind === "cube.view.edit" || draft.kind === "cube.edit") {
      return names.has(draft.name) || used.has(draft.definition.file);
    }
    return names.has(cubeOf(draft) ?? draft.name);
  });
}

/** The names of the cubes and views a draft of a whole file holds. */
const namesIn = (draft: OpenCubeDraft): string[] =>
  draft.kind === "cube.edit" || draft.kind === "cube.view.edit"
    ? [
        ...definitions(draft.definition).map(({ cube }) => cube.name),
        ...viewsIn(draft.definition).map(({ name }) => name),
      ]
    : [draft.name];

/** The drafts that hold a member the app reads and the published model lacks. */
export function draftsNeeded(
  app: App,
  live: readonly LiveFile[],
  open: readonly OpenCubeDraft[],
): OpenCubeDraft[] {
  const known = new Set(
    live
      .flatMap(definitions)
      .flatMap(({ cube }) => cubeMembers(cube).map(({ name }) => `${cube.name}.${name}`)),
  );
  const missing = membersOf(app).filter((member) => !known.has(member));
  const cubes = new Set(missing.map(source));
  return open.filter((draft) =>
    draft.kind === "metric" || draft.kind === "segment" || draft.kind === "dimension"
      ? missing.includes(draft.name)
      : namesIn(draft).some((name) => cubes.has(name)),
  );
}
