// Reads a Cube view's draft, its file as it would be, against the file as published
// (concept/metrics.md#managing-cube-views): what it changes, what uses that, and what to warn the
// person about, for every view in the file. A view a person wrote by hand may select its fields in
// ways Dipper doesn't read, such as a wildcard, so Cube is asked which fields each group sees, in
// the live model and in the draft. It refuses a field that would disappear while something names
// it, a change to a cube of the file, and a view made in Dipper that would break. Nothing is
// written here.
import { isDeepStrictEqual } from "node:util";
import Type, { type Static } from "typebox";
import { DIPPER_GROUP } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMeta, type CubeConnection, type Meta } from "../cube/client.ts";
import { modelGroups } from "../cube/request.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { usesOf, usesOfCube } from "../model-uses.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { modelFiles, readModel, type Located } from "../model/model.ts";
import { EVERYONE } from "../model/policy.ts";
import { refuseBrokenViews } from "../model/view-check.ts";
import { checkYaml } from "../parse.ts";
import { repoText } from "../repo/files.ts";
import type { ViewEditDraft } from "./view-edit-draft.ts";

const Fields = Type.Record(Type.String(), Type.Unknown());
type Fields = Static<typeof Fields>;
const ViewsFile = Type.Intersect([Fields, Type.Object({ views: Type.Array(Fields) })]);

/** The draft worked out and not yet published. */
export interface ViewEditPlan {
  readonly name: string;
  readonly file: string;
  readonly text: string;
  /** The published file, the cubes, and the groups the draft was checked against. */
  readonly checkedInputs: string;
  /** What the draft changes, one sentence for each kind of change. */
  readonly changes: string[];
  /** What uses each view the draft changes and keeps. */
  readonly uses: string[];
  /** What the person should know before publishing, which Dipper doesn't block. */
  readonly warnings: string[];
  /** What Cube runs: each field of each view the draft adds or changes. */
  readonly checks: { readonly what: string; readonly query: CubeQuery }[];
}

type Kind = "measure" | "dimension" | "segment";
/** The fields of the file's views by full name, such as sales_overview.revenue. */
type Seen = ReadonlyMap<string, Kind>;
/** What each group sees of them. */
type SeenBy = ReadonlyMap<string, Seen>;

const NO_COMMAND =
  "A view written in JavaScript, or in a file with Jinja, is changed in the client repo: Dipper has no command for that yet.";

const nameOf = (view: Fields): string => (typeof view["name"] === "string" ? view["name"] : "");

/** The views a model file's text holds, by name, and the rest of the file. */
function sideOf(file: string, text: string): { views: Map<string, Fields>; rest: Fields } {
  if (/\{%|\{\{|\{#/.test(text)) {
    throw new CommandError(
      "invalid_file",
      `${file} uses Jinja, which Dipper can't read. ${NO_COMMAND}`,
    );
  }
  const checked = checkYaml(ViewsFile, text);
  if ("problems" in checked) {
    throw new CommandError(
      "invalid_input",
      `${file} wouldn't read as views, so the draft stays as it was: ${checked.problems.join("; ")}`,
    );
  }
  const { views, ...rest } = checked.value;
  return { views: new Map(views.map((view) => [nameOf(view), view])), rest };
}

/** The YAML model file that defines the view. Throws not_found when none does. */
export async function viewFileOf(
  repoDir: string,
  name: string,
): Promise<{ file: string; text: string; view: Fields }> {
  const files = await modelFiles(repoDir, "model");
  const names: string[] = [];
  for (const { file, text } of files) {
    const checked = checkYaml(ViewsFile, text);
    const views = "value" in checked ? checked.value.views : [];
    const view = views.find((each) => nameOf(each) === name);
    if (view !== undefined) {
      return { file, text, view };
    }
    names.push(...views.map(nameOf));
  }
  const listed = names.length === 0 ? "It defines none" : `The views are: ${names.join(", ")}`;
  throw new CommandError(
    "not_found",
    `No YAML file in model defines a view named ${name}. ${listed}. ${NO_COMMAND}`,
  );
}

/** The view's file as the draft started from it. Throws when the file changed since. */
export async function liveViewFile(
  context: Context,
  { view, file, base }: ViewEditDraft,
): Promise<string> {
  const text = await repoText(context.repoDir, file);
  if (text === undefined || hashOf(text) !== base) {
    throw new CommandError(
      "conflict",
      `${file} changed after the draft of ${view} started, so the draft no longer fits it. Discard the draft with draft.discard, read the view again with cube.view.get, and make the changes again.`,
    );
  }
  return text;
}

function seenIn(meta: Meta, views: ReadonlySet<string>): Seen {
  const lists = [
    ["measures", "measure"],
    ["dimensions", "dimension"],
    ["segments", "segment"],
  ] as const;
  return new Map(
    meta.cubes
      .filter(({ name }) => views.has(name))
      .flatMap((cube) =>
        lists.flatMap(([list, kind]) =>
          (cube[list] ?? []).map(({ name }) => [name, kind] as const),
        ),
      ),
  );
}

/** What each group sees of the views, in the model this connection reads. */
async function seenBy(
  context: Context,
  cube: CubeConnection,
  groups: readonly string[],
  views: ReadonlySet<string>,
): Promise<SeenBy> {
  const seen = await Promise.all(
    groups.map(async (group) => {
      // Everyone is also in each named group. The internal group isn't a signed-in person.
      const asked = group === EVERYONE || group === DIPPER_GROUP ? [group] : [EVERYONE, group];
      return [group, seenIn(await loadMeta(cube, asked, context.signal), views)] as const;
    }),
  );
  return new Map(seen);
}

/** As seenBy, for the model with the draft in place. Throws when Cube can't compile it. */
async function seenDrafted(
  context: Context,
  draft: ViewEditDraft,
  groups: readonly string[],
  views: ReadonlySet<string>,
): Promise<SeenBy> {
  try {
    return await withCubeDraft(context, draft, async (cube) =>
      seenBy(context, cube, groups, views),
    );
  } catch (error) {
    if (error instanceof CommandError && error.code !== "not_set_up") {
      throw new CommandError(
        error.code,
        `Cube couldn't compile ${draft.file} as drafted, so nothing changed. ${error.message}`,
        { cause: error },
      );
    }
    throw error;
  }
}

/** Every field some group sees. */
const allOf = (seen: SeenBy): Seen => new Map([...seen.values()].flatMap((each) => [...each]));

/** The fields of `from` that `to` lacks, or holds as another kind, which a query names another way. */
const lacking = (from: Seen, to: Seen): string[] =>
  [...from].filter(([name, kind]) => to.get(name) !== kind).map(([name]) => name);

/** Throws when a field would disappear while something of Dipper's names it. */
async function refuseUsed(context: Context, model: readonly Located[], gone: readonly string[]) {
  const used = await Promise.all(
    gone.map(async (name) => ({ name, uses: await usesOf(context, model, name) })),
  );
  const said = used
    .filter(({ uses }) => uses.length > 0)
    .map(({ name, uses }) => `${name} can't be removed: it is used by ${uses.join(", ")}.`);
  if (said.length > 0) {
    throw new CommandError(
      "conflict",
      `${said.join(" ")} The draft stays as it was. Change what uses it first.`,
    );
  }
}

const short = (names: readonly string[]): string =>
  names.map((name) => name.slice(name.indexOf(".") + 1)).join(", ");

/** Who would see more or less of one view, with everyone's change said once. */
function audienceWarning(view: string, before: SeenBy, after: SeenBy): string[] {
  const own = (seen: Seen | undefined): Seen =>
    new Map([...(seen ?? [])].filter(([name]) => name.startsWith(`${view}.`)));
  const moved = (group: string) => ({
    gains: lacking(own(after.get(group)), own(before.get(group))),
    loses: lacking(own(before.get(group)), own(after.get(group))),
  });
  const everyone = moved(EVERYONE);
  const said = [...after.keys()]
    .filter((group) => group !== DIPPER_GROUP)
    .flatMap((group) => {
      const { gains, loses } = moved(group);
      const beyond = (names: string[], shared: string[]): string[] =>
        group === EVERYONE ? names : names.filter((name) => !shared.includes(name));
      const gained = beyond(gains, everyone.gains);
      const lost = beyond(loses, everyone.loses);
      return [
        ...(gained.length === 0 ? [] : [`${group} gains ${short(gained)}`]),
        ...(lost.length === 0 ? [] : [`${group} loses ${short(lost)}`]),
      ];
    });
  if (said.length === 0) {
    return [];
  }
  const gains = said.some((each) => each.includes(" gains "));
  return [
    `Changes who can see ${view}: ${said.join("; ")}.${gains ? " A view doesn't take its source cubes' restrictions, so check that each group may see these on the source cube, and that a personal-data field has meta: { pii: true } in the view." : ""}`,
  ];
}

/** What Cube runs of one view: each measure alone, and each other field with the first measure. */
function checksOf(view: string, seen: Seen): ViewEditPlan["checks"] {
  const of = (kind: Kind): string[] =>
    [...seen]
      .filter(([name, each]) => each === kind && name.startsWith(`${view}.`))
      .map(([name]) => name);
  const measures = of("measure");
  const dimensions = of("dimension");
  // A dimension is run with a measure, so Cube crosses the join that reaches it.
  const base: CubeQuery =
    measures[0] === undefined
      ? { dimensions: dimensions.slice(0, 1) }
      : { measures: [measures[0]] };
  const segments = measures.length + dimensions.length === 0 ? [] : of("segment");
  return [
    ...measures.map((what) => ({ what, query: { measures: [what], limit: 1 } })),
    ...dimensions.map((what) => ({ what, query: { ...base, dimensions: [what], limit: 1 } })),
    ...segments.map((what) => ({ what, query: { ...base, segments: [what], limit: 1 } })),
  ];
}

interface Sides {
  readonly before: Fields | undefined;
  readonly after: Fields | undefined;
}

/** What the draft does to one view, in words. A view beside the drafted one is named in each. */
function changesOf(view: string, { before, after }: Sides, was: Seen, now: Seen): string[] {
  if (before === undefined || after === undefined) {
    return [`${after === undefined ? "Removes" : "Adds"} the view ${view}.`];
  }
  const own = (seen: Seen): Seen =>
    new Map([...seen].filter(([name]) => name.startsWith(`${view}.`)));
  const fields = (verb: string, names: string[]): string[] =>
    names.length === 0
      ? []
      : [`${verb} the field${names.length === 1 ? "" : "s"} ${short(names)}.`];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) => !isDeepStrictEqual(before[key], after[key]),
  );
  return [
    ...fields("Adds", lacking(own(now), own(was))),
    ...fields("Removes", lacking(own(was), own(now))),
    ...(keys.length === 0 ? [] : [`Changes the view's own ${keys.join(", ")}.`]),
  ];
}

type Part = Pick<ViewEditPlan, "changes" | "uses" | "warnings" | "checks">;

interface Reading {
  readonly model: readonly Located[];
  readonly before: SeenBy;
  readonly after: SeenBy;
}

/** What the draft does to one view of the file. Nothing when it leaves the view as it was. */
async function partOf(
  context: Context,
  { model, before, after }: Reading,
  view: string,
  sides: Sides,
  beside: boolean,
): Promise<Part> {
  const now = allOf(after);
  const changes = changesOf(view, sides, allOf(before), now);
  if (changes.length === 0) {
    return { changes, uses: [], warnings: [], checks: [] };
  }
  const kept = sides.before !== undefined && sides.after !== undefined;
  const uses = kept ? await usesOfCube(context, model, view) : [];
  const checks = sides.after === undefined ? [] : checksOf(view, now);
  const unseen =
    sides.after !== undefined && checks.length === 0
      ? [`Cube shows no field of ${view} to any group, so Dipper ran nothing of it.`]
      : [];
  return {
    changes: beside && kept ? changes.map((each) => `In ${view}: ${each}`) : changes,
    uses: uses.length === 0 ? [] : [`${view} is used by ${uses.join(", ")}.`],
    warnings: [...audienceWarning(view, before, after), ...unseen],
    checks,
  };
}

/** Throws when the draft changes a cube of the file, which cube.edit checks. */
function refuseCubeChange(file: string, before: Fields, after: Fields): void {
  if (!isDeepStrictEqual(before["cubes"], after["cubes"])) {
    throw new CommandError(
      "invalid_input",
      `The draft changes a cube in ${file}. Change a cube with cube.edit, which can change a view of the same file in the same draft. The draft stays as it was.`,
    );
  }
}

/** The draft's change, read against the model as it is now. Throws when it can't be published. */
export async function planViewEdit(context: Context, draft: ViewEditDraft): Promise<ViewEditPlan> {
  const { view: name, file, text } = draft;
  const { repoDir } = context;
  const live = await liveViewFile(context, draft);
  if (text === live) {
    throw new CommandError("invalid_input", `The draft of ${name} changes nothing in ${file}.`);
  }
  const published = sideOf(file, live);
  const drafted = sideOf(file, text);
  refuseCubeChange(file, published.rest, drafted.rest);
  // A preview refuses what a publish would, so a view Dipper manages is checked here too.
  await refuseBrokenViews(repoDir, new Map([[file, text]]));
  const [model, groups, access] = await Promise.all([
    readModel(repoDir),
    modelGroups(repoDir),
    repoText(repoDir, "access.yaml"),
  ]);
  const views = [...new Set([...published.views.keys(), ...drafted.views.keys()])];
  const named = new Set(views);
  const before = await seenBy(context, context.cube, groups, named);
  const after = await seenDrafted(context, draft, groups, named);
  await refuseUsed(context, model, lacking(allOf(before), allOf(after)));
  const parts = await Promise.all(
    // The drafted view is said first.
    [name, ...views.filter((each) => each !== name)].map(async (view) =>
      partOf(
        context,
        { model, before, after },
        view,
        { before: published.views.get(view), after: drafted.views.get(view) },
        view !== name,
      ),
    ),
  );
  const outside = parts.slice(1).some(({ changes }) => changes.length > 0);
  return {
    name,
    file,
    text,
    checkedInputs: hashOf(
      JSON.stringify([draft.base, access, ...model.map(({ text: source }) => source)]),
    ),
    changes: parts.flatMap((part) => part.changes),
    uses: parts.flatMap((part) => part.uses),
    warnings: [
      ...parts.flatMap((part) => part.warnings),
      ...(outside || !isDeepStrictEqual(published.rest, drafted.rest)
        ? [`Changes ${file} outside the view ${name}.`]
        : []),
    ],
    checks: parts.flatMap((part) => part.checks),
  };
}
