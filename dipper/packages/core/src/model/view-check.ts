// Access and source dependencies of Dipper-managed Cube views (concept/metrics.md#managing-cube-views).
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { accessNames } from "../access/access.ts";
import { CommandError } from "../errors.ts";
import { listed } from "../listed.ts";
import { repoText, type FileReport } from "../repo/files.ts";
import { checkYaml } from "../parse.ts";
import { describeErrors } from "../schema/describe.ts";
import {
  modelFiles,
  readableModel,
  readModel,
  VIEWS_DIR,
  type Located,
  type ModelCube,
  type ModelEdits,
} from "./model.ts";
import { isPersonal, sees } from "./policy.ts";
import { relationshipOf } from "./relationship.ts";

const Name = Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*$" });
const Listed = { minItems: 1, uniqueItems: true };
const Exact = { additionalProperties: false };
const Mark = Type.Object({ made_in_dipper: Type.Literal(true) });
const ViewFile = Type.Object({
  views: Type.Optional(
    Type.Array(
      Type.Object({ name: Type.Optional(Type.String()), meta: Type.Optional(Type.Unknown()) }),
    ),
  ),
});
/** A personal source field carries its flag onto the view, so masking holds there too. */
const Flag = Type.Object({ pii: Type.Literal(true) }, Exact);
const Include = Type.Union([
  Name,
  Type.Object({ name: Name, alias: Type.Optional(Name), meta: Type.Optional(Flag) }, Exact),
]);
const Path = Type.Object(
  {
    join_path: Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$" }),
    includes: Type.Array(Include, Listed),
  },
  Exact,
);
const Derived = Type.Object(
  {
    name: Name,
    description: Type.String({ minLength: 1 }),
    type: Type.Literal("number"),
    multi_stage: Type.Literal(true),
    format: Type.Optional(Type.Union([Type.Literal("percent"), Type.Literal("currency")])),
    sql: Type.String(),
  },
  Exact,
);
const View = Type.Object(
  {
    name: Name,
    title: Type.Optional(Type.String()),
    description: Type.Optional(Type.String()),
    meta: Type.Object({
      ...Mark.properties,
      // How many of the paths, from the first, are facts.
      dipper_multi_fact: Type.Optional(Type.Integer({ minimum: 2 })),
    }),
    cubes: Type.Array(Path, Listed),
    measures: Type.Optional(Type.Array(Derived, Listed)),
    access_policy: Type.Array(
      Type.Object(
        {
          group: Type.String(),
          member_level: Type.Object({ includes: Type.Array(Name, Listed) }, Exact),
        },
        Exact,
      ),
      Listed,
    ),
  },
  Exact,
);
export type ManagedView = Static<typeof View>;
type View = ManagedView;
type Path = Static<typeof Path>;

const ManagedFile = Type.Object({ views: Type.Tuple([View]) }, Exact);

/** A YAML model file that already defines this view, apart from its managed file. */
export async function otherViewFile(
  repoDir: string,
  name: string,
  own: string,
): Promise<string | undefined> {
  return (await modelFiles(repoDir, "model")).find(({ file, text }) => {
    if (file === own) {
      return false;
    }
    const parsed = checkYaml(ViewFile, text, {});
    return "value" in parsed && parsed.value.views?.some((view) => view.name === name) === true;
  })?.file;
}

/** Only a file that holds one managed view can be edited from Dipper. */
export function managedViewIn(text: string, name: string): ManagedView | undefined {
  const checked = checkYaml(ManagedFile, text);
  if ("problems" in checked) {
    return undefined;
  }
  const [view] = checked.value.views;
  return view.name === name ? view : undefined;
}

// Unknown policy keys (including row filters and conditions) are not safe to reason about.
const SourcePolicy = Type.Array(
  Type.Object(
    {
      group: Type.String({ pattern: "^[^*]+$" }),
      member_level: Type.Optional(
        Type.Object(
          {
            includes: Type.Optional(Type.Union([Type.Literal("*"), Type.Array(Type.String())])),
            excludes: Type.Optional(Type.Array(Type.String())),
          },
          Exact,
        ),
      ),
    },
    Exact,
  ),
);

const includes = (path: Path) =>
  path.includes.map((item) =>
    typeof item === "string"
      ? { name: item, alias: item, personal: false }
      : { name: item.name, alias: item.alias ?? item.name, personal: item.meta?.pii === true },
  );

export function viewFieldNames({ cubes, measures }: Pick<View, "cubes" | "measures">): string[] {
  return [
    ...cubes.flatMap((path) => includes(path).map(({ alias }) => alias)),
    ...(measures ?? []).map(({ name }) => name),
  ];
}

function factPaths(view: Pick<View, "cubes" | "meta">): Path[] {
  return view.cubes.slice(0, view.meta.dipper_multi_fact ?? 1);
}

/** The source fact of each selected measure, keyed by its public name in the view. */
export function viewMeasureOrigins(
  view: Pick<View, "cubes" | "meta">,
  model: ReadonlyMap<string, ModelCube>,
): Map<string, string> {
  return new Map(
    factPaths(view).flatMap((path) => {
      const measures = new Set(model.get(path.join_path)?.measures?.map(({ name }) => name));
      return includes(path)
        .filter(({ name }) => measures.has(name))
        .map(({ alias }) => [alias, path.join_path]);
    }),
  );
}

const VIEW_MEASURE = /\{CUBE\.([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** The view measures a derived measure's SQL names, as {CUBE.name}. */
const viewMeasuresIn = (sql: string): string[] =>
  [...sql.matchAll(VIEW_MEASURE)].map(([, name = ""]) => name);

/** The words a derived measure's SQL may hold besides the view measures it names. */
const WORDS = new Set(
  "COALESCE NULLIF ABS ROUND GREATEST LEAST CASE WHEN THEN ELSE END AND OR NOT NULL IS".split(" "),
);

/**
 * Whether the rest of a derived measure's SQL is numbers, arithmetic, and those words: never a
 * column, a string, a comment, or a query.
 */
function isPlain(rest: string): boolean {
  if (!/^[\s\w.+\-*/(),<>=]*$/.test(rest) || /--|\/\*/.test(rest)) {
    return false;
  }
  return (rest.match(/[A-Za-z_]\w*/g) ?? []).every((word) => WORDS.has(word.toUpperCase()));
}

function derivedProblems(view: View, model: ReadonlyMap<string, ModelCube>): string[] {
  const measures = view.measures ?? [];
  if (measures.length === 0) {
    return [];
  }
  if (view.meta.dipper_multi_fact === undefined) {
    return ["A view's own measures need two or more fact cubes."];
  }
  const origins = viewMeasureOrigins(view, model);
  return measures.flatMap(({ name, sql }) => {
    const named = viewMeasuresIn(sql);
    const rest = sql.replace(VIEW_MEASURE, "0");
    return named.length > 0 && named.every((each) => origins.has(each)) && isPlain(rest)
      ? []
      : [
          `${name} must calculate from the facts' selected measures, named in braces by their names in the view, with numbers, arithmetic, and functions such as COALESCE and NULLIF.`,
        ];
  });
}

function sourceProblem(cube: ModelCube): string[] {
  const { name, extends: inherited, access_policy: policy } = cube;
  if (cube.public === false) {
    return [`The source cube ${name} is hidden.`];
  }
  if (inherited !== undefined || (policy !== undefined && !Value.Check(SourcePolicy, policy))) {
    return [`Dipper can't check the source policy of ${name}.`];
  }
  return [];
}

type FieldKind = "measure" | "dimension" | "both";

function missingFieldProblem(cube: ModelCube, name: string, kind: FieldKind): string {
  const full = `${cube.name}.${name}`;
  if (kind === "measure" && (cube.dimensions ?? []).some((dimension) => dimension.name === name)) {
    return `${full} is a dimension on ${cube.name} only. A multi-fact view can only include dimensions from shared dimension cubes that every fact joins.`;
  }
  return `${full} is not a selectable field.`;
}

function fieldProblems(
  cube: ModelCube,
  path: Path,
  audience: readonly string[],
  kind: FieldKind,
): string[] {
  const fields = [
    ...(kind === "dimension" ? [] : (cube.measures ?? [])),
    ...(kind === "measure" ? [] : (cube.dimensions ?? [])),
  ];
  return includes(path).flatMap(({ name, personal }) => {
    const full = `${cube.name}.${name}`;
    const member = fields.find((field) => field.name === name);
    if (member === undefined) {
      return [missingFieldProblem(cube, name, kind)];
    }
    const publicField = member.public ?? member.primary_key !== true;
    if (!publicField) {
      return [`${full} is hidden.`];
    }
    if (isPersonal(member.meta) && !personal) {
      return [`${full} is personal data, so the view must flag it with meta: { pii: true }.`];
    }
    return audience
      .filter((group) => !sees(cube, group, name))
      .map((group) => `${group} can't query ${full} on its source cube.`);
  });
}

/** Joins a view may follow: each row of the cube meets at most one row of the next. */
const SINGLE = new Set(["many_to_one", "one_to_one"]);

function hopProblems(from: ModelCube, to: string): string[] {
  return (from.joins ?? []).some(
    ({ name, relationship }) => name === to && SINGLE.has(relationshipOf(relationship) ?? ""),
  )
    ? []
    : [`${from.name} no longer joins ${to} as many-to-one or one-to-one.`];
}

function pathProblems(
  path: Path,
  model: ReadonlyMap<string, ModelCube>,
  audience: string[],
  kind: FieldKind,
): string[] {
  const names = path.join_path.split(".");
  if (new Set(names).size !== names.length) {
    return [`${path.join_path} repeats a cube.`];
  }
  return names.flatMap((name, index) => {
    const cube = model.get(name);
    if (cube === undefined) {
      return [`The path ${path.join_path} names missing source cube ${name}.`];
    }
    const next = names[index + 1];
    const policy = sourceProblem(cube);
    const problems =
      next === undefined ? fieldProblems(cube, path, audience, kind) : hopProblems(cube, next);
    return [...policy, ...problems];
  });
}

function rootProblems(paths: readonly Path[], model: ReadonlyMap<string, ModelCube>): string[] {
  const [root] = paths;
  if (
    root === undefined ||
    paths.some(({ join_path }) => join_path.split(".")[0] !== root.join_path)
  ) {
    return ["List the fact cube first and start every path at that cube."];
  }
  const measures = model.get(root.join_path)?.measures ?? [];
  return includes(root).some(({ name }) => measures.some((measure) => measure.name === name))
    ? []
    : ["Select at least one measure from the fact cube."];
}

function multiFactProblems(view: View, model: ReadonlyMap<string, ModelCube>): string[] {
  const facts = factPaths(view);
  const dimensions = view.cubes.slice(facts.length);
  if (facts.length < (view.meta.dipper_multi_fact ?? 2) || dimensions.length === 0) {
    return [
      `List ${String(view.meta.dipper_multi_fact ?? 2)} fact cubes and at least one shared dimension cube.`,
    ];
  }
  if (view.cubes.some(({ join_path }) => join_path.includes("."))) {
    return ["Use standalone cube names for facts and shared dimensions."];
  }
  return facts.flatMap(({ join_path }) => {
    const fact = model.get(join_path);
    return fact === undefined
      ? []
      : dimensions.flatMap((path) => hopProblems(fact, path.join_path));
  });
}

function shapeProblems(view: View, model: ReadonlyMap<string, ModelCube>): string[] {
  const names = viewFieldNames(view);
  const paths = view.cubes.map(({ join_path }) => join_path);
  const topology =
    view.meta.dipper_multi_fact !== undefined
      ? multiFactProblems(view, model)
      : rootProblems(view.cubes, model);
  return [
    ...topology,
    ...derivedProblems(view, model),
    ...(new Set(names).size === names.length ? [] : ["View field names must be unique."]),
    ...(new Set(paths).size === paths.length ? [] : ["List each join path only once."]),
    ...(model.has(view.name) ? ["A source cube already has this view's name."] : []),
  ];
}

function audienceProblems(view: View, groups: ReadonlySet<string>): string[] {
  const names = new Set(viewFieldNames(view));
  return view.access_policy.flatMap(({ group, member_level: { includes: allowed } }) => [
    ...(groups.has(group) ? [] : [`${group} is not a group in access.yaml.`]),
    ...(allowed.length === names.size && allowed.every((name) => names.has(name))
      ? []
      : [`${group} must have access to exactly the view's selected fields.`]),
  ]);
}

function problemsOf(
  view: View,
  model: ReadonlyMap<string, ModelCube>,
  groups: ReadonlySet<string>,
): string[] {
  const audience = view.access_policy.map(({ group }) => group);
  const multiFact = view.meta.dipper_multi_fact !== undefined;
  const facts = new Set(factPaths(view));
  const kindOf = (path: Path): FieldKind =>
    facts.has(path) ? (multiFact ? "measure" : "both") : "dimension";
  return [
    ...new Set([
      ...shapeProblems(view, model),
      ...audienceProblems(view, groups),
      ...view.cubes.flatMap((path) => pathProblems(path, model, audience, kindOf(path))),
    ]),
  ].map((problem) => `View ${view.name}: ${problem}`);
}

async function readViews(repoDir: string, edits?: ModelEdits) {
  const files = await modelFiles(repoDir, VIEWS_DIR, edits);
  return files.flatMap<{ file: string; views: unknown[]; problems: readonly string[] }>(
    ({ file, text }) => {
      const parsed = checkYaml(ViewFile, text, {});
      if ("problems" in parsed) {
        return /\bmade_in_dipper\b/.test(text)
          ? [{ file, views: [], problems: parsed.problems }]
          : [];
      }
      const views = (parsed.value.views ?? []).filter(({ meta }) => Value.Check(Mark, meta));
      return views.length === 0 ? [] : [{ file, views, problems: [] }];
    },
  );
}

/** Check the managed views against the published model or a proposed model edit. */
export async function viewReports(repoDir: string, edits?: ModelEdits): Promise<FileReport[]> {
  const files = await readViews(repoDir, edits);
  if (files.length === 0) {
    return [];
  }
  const [cubes, access] = await Promise.all([
    readModel(repoDir, edits),
    accessText(repoDir, edits),
  ]);
  const model = new Map(cubes.map(({ cube }) => [cube.name, cube]));
  const groups = groupsIn(access);
  return files.map(({ file, views, problems }) => ({
    file,
    problems: [
      ...problems,
      ...views.flatMap((view) =>
        Value.Check(View, view) ? problemsOf(view, model, groups) : [invalidView(view)],
      ),
    ],
  }));
}

/** access.yaml as the edits leave it. */
const accessText = async (repoDir: string, edits?: ModelEdits): Promise<string | undefined> =>
  edits?.has("access.yaml") === true ? edits.get("access.yaml") : repoText(repoDir, "access.yaml");

const invalidView = (view: unknown): string =>
  `Invalid managed Cube view: ${describeErrors(View, view)}`;

const groupsIn = (access: string | undefined): ReadonlySet<string> =>
  new Set(access === undefined ? [] : accessNames(access).carried.keys());

/**
 * viewReports beside a broken cube file, over the cubes in the other files. A view that reads a cube
 * they lack may be right, so it only warns. Never let an edit to the model through on this: that
 * needs the whole model.
 */
export async function viewReportsBesideBroken(
  repoDir: string,
  readable: readonly Located[],
  edits?: ModelEdits,
): Promise<FileReport[]> {
  const files = await readViews(repoDir, edits);
  const model = new Map(readable.map(({ cube }) => [cube.name, cube]));
  const groups = groupsIn(await accessText(repoDir, edits));
  return files.map(({ file, views, problems }) => {
    const found = views.map((view) => {
      if (!Value.Check(View, view)) {
        return { problems: [invalidView(view)], warnings: [] };
      }
      const missing = [
        ...new Set(view.cubes.flatMap(({ join_path }) => join_path.split("."))),
      ].filter((name) => !model.has(name));
      return missing.length === 0
        ? { problems: problemsOf(view, model, groups), warnings: [] }
        : {
            problems: audienceProblems(view, groups).map((each) => `View ${view.name}: ${each}`),
            warnings: [
              `View ${view.name} isn't fully checked: no cube file Dipper can read defines ${listed(missing)}.`,
            ],
          };
    });
    const warnings = found.flatMap((each) => each.warnings);
    return {
      file,
      problems: [...problems, ...found.flatMap((each) => each.problems)],
      ...(warnings.length === 0 ? {} : { warnings }),
    };
  });
}

/**
 * What checks the views for an edit. An edit to access.yaml alone changes only which groups there
 * are, which each view's own file is enough to check. So a broken cube file never holds up taking
 * a person out of a group, or out of the workspace.
 */
async function checkerFor(repoDir: string, edits: ModelEdits) {
  if ([...edits.keys()].every((file) => !file.startsWith("model/"))) {
    const { model, unreadable } = await readableModel(repoDir);
    if (unreadable.some(({ broken }) => broken)) {
      return async (proposed?: ModelEdits) => viewReportsBesideBroken(repoDir, model, proposed);
    }
  }
  return async (proposed?: ModelEdits) => viewReports(repoDir, proposed);
}

/** Refuse regressions, while still letting people repair a model with existing problems. */
export async function refuseBrokenViews(repoDir: string, edits: ModelEdits): Promise<void> {
  if (
    ![...edits.keys()].some(
      (file) => file === "access.yaml" || /^model\/(cubes|views)\/.*\.ya?ml$/.test(file),
    )
  ) {
    return;
  }
  const check = await checkerFor(repoDir, edits);
  const after = (await check(edits)).filter(({ problems }) => problems.length > 0);
  if (after.length === 0) {
    return;
  }
  const before = new Map((await check()).map(({ file, problems }) => [file, new Set(problems)]));
  const broken = after.flatMap(({ file, problems }) =>
    problems.filter((problem) => before.get(file)?.has(problem) !== true),
  );
  if (broken.length > 0) {
    throw new CommandError(
      "conflict",
      `${broken.join(" ")} Fix the affected views before making this change.`,
    );
  }
}
