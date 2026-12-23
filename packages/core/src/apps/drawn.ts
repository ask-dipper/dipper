// What each of an app's components would show, worked out from its dataset without a browser
// (concept/agent-runtime.md#checking-an-edit): whether it drew, came back empty, or failed and
// why, and its first rows as the page writes them. A change to an app is checked against this, so
// a component that stopped drawing is seen by whoever made the change.
import { areaCodes } from "../cubes/geo-file.ts";
import { policyNamesOf } from "../access/access.ts";
import type { Context } from "../command.ts";
import { loadMembers, type Members } from "../cube/client.ts";
import type { Column } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import {
  columnLabel,
  custom,
  formatCell,
  formatSingle,
  numberFormatOf,
  boundOf,
  formatsOf,
  datasetGrouping,
  mapChart,
  type MapComponent,
  prepareMap,
  sankey,
  prepareSankey,
  defaultDriverExpandedIds,
  driverTree,
  driverTreeDatasets,
  driverTreeDepth,
  type DriverTreeComponent,
  hasSeriesSplit,
  compareSource,
  comparedValue,
  kpi,
  percentStackProblem,
  sparklineSource,
  stackProblem,
  withLabels,
  placeholder,
  section,
  series,
  table,
  totalCells,
  totalText,
  type App,
  type Component,
  type CustomComponent,
  type DataComponent,
  type Dataset,
  readsDataset,
  type DatasetResult,
} from "@dipper/contracts";
import {
  resolveDriverTree,
  type DriverDatasetState,
  type ResolvedDriverNode,
} from "./kinds/driver-tree-math.ts";
import { driverTreeNote } from "./kinds/driver-tree-hints.ts";
import { datasetRunner, runSparkline } from "./run.ts";
import { customCards, filesIn, type CodeFiles } from "./components/code.ts";
import { compileProblem } from "./components/draw.ts";
import { cardProblems, codeNotes, unusedOptions } from "./components/review.ts";
import { checkLayout } from "./layout-review.ts";
import { checkPresentation } from "./presentation.ts";
import type { Actual, AppCheck, Drawn, Expected } from "./check-result.ts";
import { inputValues } from "./inputs.ts";
import { kpiValues, treeValues, verifyValues, type Comparison } from "./verify.ts";
import { placedComponents } from "./tree.ts";

/** The most rows and columns of a component a check writes out. */
const SAMPLE_ROWS = 3;
const SAMPLE_COLUMNS = 8;

type Loaded = { readonly result: DatasetResult } | { readonly problem: string };

/** The app's components with these ids, or all of them. An id the app doesn't have is not_found. */
function chosen(app: App, ids: readonly string[] | undefined): Component[] {
  const all = placedComponents(app).map(({ component }) => component);
  if (ids === undefined) {
    return all;
  }
  return ids.map((id) => {
    const found = all.find((component) => component.id === id);
    if (found === undefined) {
      throw new CommandError("not_found", `App ${app.id} has no component ${id}.`);
    }
    return found;
  });
}

interface SparklineReads {
  readonly load: (dataset: string) => Promise<Loaded>;
  readonly context: Context;
  readonly app: App;
  readonly inputs: Readonly<Record<string, unknown>>;
}

/** Why a KPI's sparkline can't be drawn, or undefined when it can or the component has none. */
async function sparklineOf(
  component: Component,
  reads: SparklineReads,
): Promise<string | undefined> {
  const source = sparklineSource(component);
  if (!kpi.is(component) || source === undefined) {
    return undefined;
  }
  const { load, context, app, inputs } = reads;
  const { dataset } = source;
  const { field } = component;
  const loaded = source.split
    ? await problemOr(async () => ({
        result: await runSparkline(context, { app, dataset, inputs }),
      }))
    : await load(dataset);
  if ("problem" in loaded) {
    return `Its sparkline can't be drawn: ${loaded.problem}`;
  }
  const has = loaded.result.columns.some((column) => column.name === field);
  return has ? undefined : `Its sparkline's dataset has no ${field}, so it can't draw the line.`;
}

/** The KPI's own comparison, which overrides any date comparison on its dataset. */
async function compareOf(component: Component, load: SparklineReads["load"]): Promise<Comparison> {
  const source = compareSource(component);
  if (source === undefined) {
    return {};
  }
  if ("value" in source) {
    return { value: source.value };
  }
  const { dataset, field } = source;
  const loaded = await load(dataset);
  if ("problem" in loaded) {
    return { problem: `Its comparison can't be read: ${loaded.problem}` };
  }
  const names = loaded.result.columns.map(({ name }) => name);
  return names.includes(field)
    ? {
        value: comparedValue(source, loaded.result.current.rows),
        dates: loaded.result.current.dates,
      }
    : {
        problem: `Its compare reads ${field}, which dataset ${dataset} doesn't have. Its columns are: ${names.join(", ")}.`,
      };
}

/** An expected failure's message. Anything else is a bug, and is thrown on. */
async function problemOr<T>(run: () => T | Promise<T>): Promise<T | { readonly problem: string }> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CommandError) {
      return { problem: error.message };
    }
    throw error;
  }
}

function stackNote(
  component: DataComponent,
  result: DatasetResult,
  dataset: Dataset | undefined,
): string | undefined {
  if (
    !series.is(component) ||
    (component.type !== "stacked_bar" && component.type !== "stacked_area")
  ) {
    return undefined;
  }
  const all = labelled(component, result.columns);
  const yColumns = component.y.flatMap((name) => all.find((column) => column.name === name) ?? []);
  const grouping = dataset === undefined ? [] : datasetGrouping(dataset);
  const hasSplit = hasSeriesSplit(result.columns, grouping, component.x);
  const problem = stackProblem(yColumns, hasSplit);
  if (problem !== undefined) {
    return problem;
  }
  return component.percent === true
    ? percentStackProblem(result.current.rows, component.y)
    : undefined;
}

function drawnMap(component: MapComponent, result: DatasetResult): Omit<Drawn, "id" | "type"> {
  const level = mapChart.levelOf(component);
  const data = prepareMap(component, result, areaCodes(level));
  if ("problem" in data) {
    return { state: "failed", problem: data.problem };
  }
  if (data.markets.length === 0) {
    return { state: "empty", rows: 0 };
  }
  const columns = [component.value, ...(component.metrics ?? [])].map((name) => ({
    name,
    column: result.columns.find((col) => col.name === name),
  }));
  const sample = data.markets.slice(0, SAMPLE_ROWS).map((m) => [
    m.code,
    ...[m.value, ...m.extra].map((n, i) => {
      const field = columns[i];
      return field?.column
        ? formatCell(n, field.column, numberFormatOf(component, field.name))
        : String(n);
    }),
    ...(component.population !== undefined ? [`${m.score.toFixed(2)}×`] : []),
  ]);
  return {
    state: "drawn",
    rows: data.markets.length,
    shows: [
      [
        { metro: "CBSA", state: "State", county: "County FIPS", city: "Place FIPS" }[level],
        ...columns.map(({ name, column }) => component.labels?.[name] ?? column?.title ?? name),
        ...(component.population !== undefined ? ["Relative to population"] : []),
      ],
      ...sample,
    ],
    ...(data.unmatched
      ? { note: `${String(data.unmatched)} rows without ${level} codes excluded.` }
      : {}),
  };
}

function drawnFrom(
  component: DataComponent,
  result: DatasetResult,
  dataset: Dataset | undefined,
): Omit<Drawn, "id" | "type"> {
  if (mapChart.is(component)) {
    return drawnMap(component, result);
  }
  if (sankey.is(component)) {
    const flow = prepareSankey(component, result);
    if ("problem" in flow) {
      return { state: "failed", problem: flow.problem };
    }
    if (!flow.links.length) {
      return { state: "empty", rows: 0 };
    }
    const column = result.columns.find((col) => col.name === component.value);
    const sample = flow.links
      .slice(0, SAMPLE_ROWS)
      .map(({ stage, source, target, value }) => [
        `${component.stages[stage] ?? ""}: ${source}`,
        `${component.stages[stage + 1] ?? ""}: ${target}`,
        column
          ? formatCell(value, column, numberFormatOf(component, component.value))
          : String(value),
      ]);
    return {
      state: "drawn",
      rows: flow.links.length,
      shows: [["From", "To", component.labels?.[component.value] ?? component.unit], ...sample],
    };
  }
  return sampleDrawn(component, result, dataset);
}
function sampleDrawn(
  component: DataComponent,
  result: DatasetResult,
  dataset: Dataset | undefined,
): Omit<Drawn, "id" | "type"> {
  const bound = boundOf(component);
  const names = bound.shown(result.columns);
  const missing = names.filter((name) => !result.columns.some((column) => column.name === name));
  if (missing.length > 0) {
    const has = result.columns.map(({ name }) => name).join(", ");
    return {
      state: "failed",
      problem: `Dataset ${component.dataset} has no ${missing.join(" or ")}. Its columns are: ${has}.`,
    };
  }
  const unreadable = bound.unreadable?.(result.columns) ?? [];
  if (unreadable.length > 0) {
    return { state: "failed", problem: unreadable.join(" ") };
  }
  const { rows } = result.current;
  if (rows.length === 0) {
    return { state: "empty", rows: 0 };
  }
  // A KPI writes its one value its own way: a date and time with its clock.
  const write = kpi.is(component) ? formatSingle : formatCell;
  const formats = formatsOf(component);
  const columns = labelled(component, result.columns)
    .filter(({ name }) => names.includes(name))
    .toSorted((a, b) => names.indexOf(a.name) - names.indexOf(b.name))
    .slice(0, SAMPLE_COLUMNS);
  const sample = rows
    .slice(0, kpi.is(component) ? 1 : SAMPLE_ROWS)
    .map((row) =>
      columns.map((column) =>
        write(row[column.name], column, numberFormatOf(formats, column.name)),
      ),
    );
  const labels = columns.map(columnLabel);
  const totals = totalsRow(component, columns, result);
  const note = stackNote(component, result, dataset);
  return {
    state: "drawn",
    rows: rows.length,
    shows: [labels, ...sample],
    ...(totals === undefined ? {} : { totals }),
    ...(note === undefined ? {} : { note }),
  };
}

/** The dataset's columns, under the labels a table or a chart gives them. */
const labelled = (component: DataComponent, columns: readonly Column[]): Column[] =>
  withLabels(columns, "labels" in component ? component.labels : undefined);

/** A table's totals row, written as the page writes it. */
function totalsRow(
  component: DataComponent,
  columns: readonly Column[],
  result: DatasetResult,
): string[] | undefined {
  if (!table.is(component) || component.totals === undefined) {
    return undefined;
  }
  const data = { ...result.current, totals: result.totals };
  return totalCells(component.totals, columns, data).map((cell, index) => {
    const column = columns[index];
    return cell === undefined || column === undefined ? "" : totalText(cell, column, component);
  });
}

/**
 * The members of a placeholder's `wants` the person's groups can't see, the model's own missing
 * ones among them. The model is read once, and only when some placeholder wants a member.
 */
function gapsFor(context: Context): (wants: readonly string[]) => Promise<string[]> {
  let members: Promise<Members> | undefined;
  return async (wants) => {
    if (wants.length === 0) {
      return [];
    }
    members ??= loadMembers(context.cube, policyNamesOf(context.person));
    const visible = await members;
    return wants.filter((member) => !visible.has(member));
  };
}

/** What the component shows, failed instead when something drawn beside its rows can't be. */
function withProblem(
  drawn: Omit<Drawn, "id" | "type">,
  problem: string | undefined,
): Omit<Drawn, "id" | "type"> {
  return problem === undefined || drawn.state === "failed" ? drawn : { state: "failed", problem };
}

export interface DrawRequest {
  readonly app: App;
  /** The code of its custom components, to check it too. */
  readonly files?: CodeFiles | undefined;
  /** The viewer's input values. Missing inputs take their defaults. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** The ids of the components to check. All of them when left out. */
  readonly components?: readonly string[] | undefined;
  readonly expected?: readonly Expected[] | undefined;
}

function collectResolvedNodes(node: ResolvedDriverNode, out: ResolvedDriverNode[]): void {
  out.push(node);
  for (const child of node.children) {
    collectResolvedNodes(child, out);
  }
}

async function driverTreeSparklineProblem(
  visible: readonly ResolvedDriverNode[],
  reads: SparklineReads,
): Promise<string | undefined> {
  const { context, app, inputs } = reads;
  for (const { id, node, isSynthetic } of visible) {
    if (isSynthetic === true || node.sparkline !== true) {
      continue;
    }
    const loaded = await problemOr(async () => ({
      result: await runSparkline(context, { app, dataset: node.dataset, inputs }),
    }));
    if ("problem" in loaded) {
      return `Node ${id}'s sparkline can't be drawn: ${loaded.problem}`;
    }
    if (!loaded.result.columns.some((column) => column.name === node.field)) {
      return `Node ${id}'s sparkline dataset has no ${node.field}.`;
    }
  }
  return undefined;
}

function formatDriverNumber(node: ResolvedDriverNode, value: number | null): string {
  if (value === null) {
    return "–";
  }
  return node.column !== undefined ? formatSingle(value, node.column, node.format) : String(value);
}

function driverTreeRows(nodes: readonly ResolvedDriverNode[]): { shows: string[][] } {
  const sample = nodes.slice(0, SAMPLE_ROWS + 1);
  const showDelta = sample.some((item) => item.delta !== null);
  const header = showDelta ? ["Node", "Value", "Change"] : ["Node", "Value"];
  const rows = sample.map((item) => {
    const label = item.node.label ?? (item.column ? columnLabel(item.column) : item.id);
    const val = formatDriverNumber(item, item.current);
    if (!showDelta) {
      return [label, val];
    }
    const prefix = item.delta !== null && item.delta > 0 ? "+" : "";
    return [label, val, `${prefix}${formatDriverNumber(item, item.delta)}`];
  });
  return { shows: [header, ...rows] };
}

async function drawDriverTree(
  component: DriverTreeComponent,
  reads: SparklineReads,
  values: Map<string, Actual[]> | undefined,
): Promise<Drawn> {
  const { id, type } = component;
  const treeDepth = driverTreeDepth(component);
  const expanded = defaultDriverExpandedIds(component.root);
  const names = driverTreeDatasets(component, expanded);
  const entries = await Promise.all(
    names.map(async (name): Promise<readonly [string, DriverDatasetState]> => {
      const loaded = await reads.load(name);
      return "problem" in loaded
        ? [name, { status: "error", message: loaded.problem }]
        : [name, { status: "ready", result: loaded.result }];
    }),
  );
  const states = new Map(entries);
  const resolved = resolveDriverTree(
    component.root,
    states,
    expanded,
    component.format,
    reads.app.datasets,
  );
  const visible: ResolvedDriverNode[] = [];
  collectResolvedNodes(resolved, visible);
  const failedNode = visible.find((item) => item.status === "error");
  if (failedNode !== undefined) {
    const detail = failedNode.errorMessage ?? "Unknown error";
    const problem =
      failedNode.id === resolved.id ? detail : `Node ${failedNode.id} failed: ${detail}`;
    return { id, type, state: "failed", problem, treeDepth };
  }
  const sparklineProblem = await driverTreeSparklineProblem(visible, reads);
  if (sparklineProblem !== undefined) {
    return { id, type, state: "failed", problem: sparklineProblem, treeDepth };
  }
  if (resolved.current === null) {
    return { id, type, state: "empty", rows: 0, treeDepth };
  }
  values?.set(id, treeValues(visible, states));
  const note = driverTreeNote(resolved);
  return {
    id,
    type,
    state: "drawn",
    rows: visible.length,
    treeDepth,
    ...(note === undefined ? {} : { note }),
    ...driverTreeRows(visible),
  };
}

async function mapProblem(component: DataComponent, load: (name: string) => Promise<Loaded>) {
  if (!mapChart.is(component)) {
    return undefined;
  }
  for (const { level, component: layer } of mapChart.layers(component)) {
    const loaded = await load(layer.dataset);
    if ("problem" in loaded) {
      return loaded.problem;
    }
    const result = prepareMap(
      layer,
      loaded.result,
      areaCodes(level),
      level,
      level === "county" ? "each" : undefined,
    );
    if ("problem" in result) {
      return `${layer.dataset}: ${result.problem}`;
    }
  }
  return undefined;
}

/** The type checker's notes. It refuses the files that the compiler does, whose problem says why. */
async function typeNotes(
  { checkCode }: Context,
  files: Readonly<Record<string, string>>,
): Promise<readonly string[]> {
  try {
    return (await checkCode?.(files)) ?? [];
  } catch (error) {
    if (error instanceof CommandError) {
      return [];
    }
    throw error;
  }
}

/** Whether a custom component's settings suit its code and the code compiles, and what its author may want to change. */
async function reviewCode(
  context: Context,
  { app, files }: Pick<DrawRequest, "app" | "files">,
  component: CustomComponent,
): Promise<{ readonly problem?: string | undefined; readonly warnings: string[] }> {
  const card = customCards(app).find((each) => each.card.id === component.id);
  if (files === undefined || card === undefined) {
    return { warnings: [] };
  }
  const own = filesIn(files, card.folder);
  const [setting] = cardProblems(app, card.card, own);
  const [uncompiled, types] = await Promise.all([
    compileProblem(context, app, card, files),
    typeNotes(context, own),
  ]);
  return {
    problem: setting ?? uncompiled,
    warnings: [...unusedOptions(card.card, own), ...types, ...codeNotes(own)],
  };
}

const CODE_NOTE =
  "Its code compiles, and shows is the data the code is given. Only a picture says what it draws: view.screenshot with draft: true.";

/** The rows a custom component's code is given. Only a picture says what it draws from them. */
async function drawCustom(
  context: Context,
  request: DrawRequest,
  component: CustomComponent,
  load: (name: string) => Promise<Loaded>,
): Promise<Drawn> {
  const { id, type, dataset } = component;
  const [review, ...loads] = await Promise.all([
    reviewCode(context, request, component),
    ...custom.datasets(component).map(load),
  ]);
  const warnings = review.warnings.length === 0 ? {} : { warnings: review.warnings };
  const failed = loads.find((each) => "problem" in each);
  const problem =
    review.problem ?? (failed !== undefined && "problem" in failed ? failed.problem : undefined);
  if (problem !== undefined) {
    return { id, type, state: "failed", problem, ...warnings };
  }
  const [main] = loads;
  if (dataset === undefined || main === undefined || "problem" in main) {
    return { id, type, state: "drawn", note: CODE_NOTE, ...warnings };
  }
  const { rows } = main.result.current;
  const columns = main.result.columns.slice(0, SAMPLE_COLUMNS);
  const sample = rows
    .slice(0, SAMPLE_ROWS)
    .map((row) => columns.map((column) => formatCell(row[column.name], column)));
  return {
    id,
    type,
    state: "drawn",
    note: CODE_NOTE,
    rows: rows.length,
    shows: [columns.map(columnLabel), ...sample],
    ...warnings,
  };
}

/** What each component would show, in the order asked for. */
export async function drawComponents(context: Context, request: DrawRequest): Promise<AppCheck> {
  const { app, inputs, expected } = request;
  const values = expected === undefined ? undefined : new Map<string, Actual[]>();
  const run = datasetRunner(context, { app, inputs });
  const load = async (dataset: string): Promise<Loaded> =>
    problemOr(async () => ({ result: await run(dataset) }));
  const gaps = gapsFor(context);
  const displays = new Map<string, { component: DataComponent; columns: readonly Column[] }>();
  const drawData = async (component: DataComponent): Promise<Drawn> => {
    const { id, type } = component;
    const [loaded, sparkline, compare, geography] = await Promise.all([
      load(component.dataset),
      sparklineOf(component, { load, context, app, inputs }),
      compareOf(component, load),
      mapProblem(component, load),
    ]);
    if ("problem" in loaded) {
      return { id, type, state: "failed", problem: loaded.problem };
    }
    displays.set(id, { component, columns: loaded.result.columns });
    const drawn = drawnFrom(component, loaded.result, app.datasets?.[component.dataset]);
    if (kpi.is(component)) {
      values?.set(id, kpiValues(component, loaded.result, compare));
    }
    return { id, type, ...withProblem(drawn, geography ?? sparkline ?? compare.problem) };
  };
  const draw = async (component: Component): Promise<Drawn> => {
    const { id, type } = component;
    // Checking a draft never spends AI tokens or starts a render.
    if (section.is(component) || type === "dynamic_summary") {
      return { id, type, state: "drawn" };
    }
    if (placeholder.is(component)) {
      const missing = await gaps(component.placeholder.wants ?? []);
      return { id, type, state: "placeholder", ...(missing.length > 0 ? { missing } : {}) };
    }
    if (driverTree.is(component)) {
      return drawDriverTree(component, { load, context, app, inputs }, values);
    }
    if (custom.is(component)) {
      return drawCustom(context, request, component, load);
    }
    if (!readsDataset(component)) {
      return { id, type, state: component.text.trim() === "" ? "empty" : "drawn" };
    }
    return drawData(component);
  };
  const components = checkLayout(
    checkPresentation(await Promise.all(chosen(app, request.components).map(draw)), displays),
    app,
  );
  return expected === undefined || values === undefined
    ? { components }
    : { components, verification: await verified(context, request, expected, components, values) };
}

async function verified(
  context: Context,
  { app, inputs }: DrawRequest,
  expected: NonNullable<DrawRequest["expected"]>,
  components: Drawn[],
  values: Map<string, Actual[]>,
): Promise<NonNullable<AppCheck["verification"]>> {
  return {
    timezone: context.timezone,
    ...(await problemOr(() => ({ inputs: inputValues(app, inputs, context.weekStart) }))),
    checks: verifyValues(expected, components, values),
  };
}
