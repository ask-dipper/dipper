// Plan a native view on existing facts and many-to-one joins.
import { stringify } from "yaml";
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { readModel, viewFile, type Located } from "../model/model.ts";
import { modelUses } from "../model-uses.ts";
import {
  managedViewIn,
  otherViewFile,
  viewFieldNames,
  viewMeasureOrigins,
  viewReports,
  type ManagedView,
} from "../model/view-check.ts";
import { readExpression } from "../metrics/expression.ts";
import { isPersonal } from "../model/policy.ts";
import type { ViewDraft } from "./view-draft.ts";
import { WRITTEN_OUT } from "../repo/yaml-print.ts";

/**
 * Read only the files Dipper owns: cube.view.draft never replaces a hand-written view or another
 * view's file, which cube.view.edit changes as text.
 */
async function editableView(
  repoDir: string,
  name: string,
): Promise<{ view: ManagedView; file: string; text: string } | undefined> {
  const file = viewFile(name);
  const text = await repoText(repoDir, file);
  if (text === undefined) {
    return undefined;
  }
  const view = managedViewIn(text, name);
  if (view === undefined) {
    throw new CommandError(
      "conflict",
      `${file} holds a view Dipper didn't make, so cube.view.draft won't replace it. Read it with cube.view.get and change it with cube.view.edit.`,
    );
  }
  return { view, file, text };
}

/** Whether the source field is personal data, which the view must flag too. */
function personalIn(model: readonly Located[], path: string, field: string): boolean {
  const cube = model.find(({ cube: each }) => each.name === path.split(".").at(-1))?.cube;
  return [...(cube?.measures ?? []), ...(cube?.dimensions ?? [])].some(
    (member) => member.name === field && isPersonal(member.meta),
  );
}

type Multi = NonNullable<ViewDraft["multi_fact"]>;

/** The view's own measures, calculated across its facts' measures. */
function derivedOf(multiFact: Multi | undefined): ManagedView["measures"] {
  const measures = multiFact?.measures;
  return measures?.map(({ name, description, sql, format }) => ({
    name,
    description,
    type: "number" as const,
    multi_stage: true as const,
    ...(format === undefined || format === "number" ? {} : { format }),
    sql: sql.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, "{CUBE.$1}"),
  }));
}

function nativeOf(draft: ViewDraft, model: readonly Located[]): ManagedView {
  const { name, title, description, paths, groups, multi_fact: multiFact } = draft;
  const cubes = paths.map(({ path, fields }) => ({
    join_path: path,
    includes: fields.map(({ name: field, alias }) => {
      const personal = personalIn(model, path, field);
      return alias === undefined && !personal
        ? field
        : {
            name: field,
            ...(alias === undefined ? {} : { alias }),
            ...(personal ? { meta: { pii: true as const } } : {}),
          };
    }),
  }));
  const measures = derivedOf(multiFact);
  const members = { cubes, ...(measures === undefined ? {} : { measures }) };
  const fields = viewFieldNames(members);
  return {
    name,
    title,
    description,
    meta: {
      made_in_dipper: true,
      ...(multiFact === undefined ? {} : { dipper_multi_fact: multiFact.facts ?? 2 }),
    },
    ...members,
    access_policy: groups.map((group) => ({ group, member_level: { includes: fields } })),
  };
}

/** Throws when a view measure's SQL holds what no calculation over measures should. */
async function mustCalculate(context: Context, multiFact: Multi | undefined): Promise<void> {
  for (const { name, sql } of multiFact?.measures ?? []) {
    const { columns } = await readExpression(sql, "sql", "metric", context.cube.warehouse);
    if (columns.length > 0) {
      throw new CommandError(
        "invalid_input",
        `${name} reads ${columns.join(", ")}. A view's measure calculates from the facts' measures in braces, not columns.`,
      );
    }
  }
}

export interface ViewPlan extends ViewDraft {
  readonly file: string;
  readonly text: string;
  readonly checkedInputs: string;
  readonly changes: boolean;
  readonly uses: string[];
  readonly query: CubeQuery;
}

/** The query that checks every selected measure and dimension together. */
function viewQuery(view: ManagedView, model: readonly Located[]): CubeQuery {
  const sources = new Map(model.map(({ cube }) => [cube.name, cube]));
  const measures = new Set([
    ...viewMeasureOrigins(view, sources).keys(),
    ...(view.measures ?? []).map(({ name }) => name),
  ]);
  return {
    measures: [...measures].map((name) => `${view.name}.${name}`),
    dimensions: viewFieldNames(view)
      .filter((name) => !measures.has(name))
      .map((name) => `${view.name}.${name}`),
    limit: 1,
  };
}

async function viewUses(
  context: Context,
  model: readonly Located[],
  before: ManagedView,
  after: CubeQuery,
): Promise<string[]> {
  const previous = viewQuery(before, model);
  const removed = (["measures", "dimensions"] as const).flatMap((kind) =>
    (previous[kind] ?? []).filter((member) => after[kind]?.includes(member) !== true),
  );
  const readers = modelUses(context, model);
  for (const member of removed) {
    const uses = await readers.member(member);
    if (uses.length > 0) {
      throw new CommandError(
        "conflict",
        `${member} is used by ${uses.join(", ")}. Remove those uses before removing the field or changing it between a measure and a dimension.`,
      );
    }
  }
  return readers.cube(before.name);
}

export async function planView(context: Context, draft: ViewDraft): Promise<ViewPlan> {
  const { repoDir } = context;
  const { name } = draft;
  const file = viewFile(name);
  const [model, before, other, access] = await Promise.all([
    readModel(repoDir, context.modelEdits),
    editableView(repoDir, name),
    otherViewFile(repoDir, name, file),
    repoText(repoDir, "access.yaml"),
  ]);
  if (other !== undefined) {
    throw new CommandError("conflict", `The model already has a view named ${name} in ${other}.`);
  }
  await mustCalculate(context, draft.multi_fact);
  const view = nativeOf(draft, model);
  const text = stringify({ views: [view] }, { ...WRITTEN_OUT, lineWidth: 0 });
  const reports = await viewReports(
    repoDir,
    new Map([...(context.modelEdits ?? []), [file, text]]),
  );
  const problems = reports.find((report) => report.file === file)?.problems ?? [];
  if (problems.length > 0) {
    throw new CommandError("invalid_input", problems.join(" "));
  }
  const query = viewQuery(view, model);
  const uses = before === undefined ? [] : await viewUses(context, model, before.view, query);
  const paths = new Set(draft.paths.flatMap(({ path }) => path.split(".")));
  const checkedInputs = JSON.stringify([
    before?.text,
    access,
    ...model.filter(({ cube }) => paths.has(cube.name)).map(({ text: source }) => source),
  ]);
  return {
    ...draft,
    file,
    text,
    checkedInputs,
    changes: before !== undefined,
    uses,
    query,
  };
}
