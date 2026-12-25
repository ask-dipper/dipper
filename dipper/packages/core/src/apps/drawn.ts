// What each of an app's components would show, worked out from its dataset without a browser
// (concept/agent-runtime.md#checking-an-edit): whether it drew, came back empty, or failed and
// why, and its first rows as the page writes them. A change to an app is checked against this, so
// a component that stopped drawing is seen by whoever made the change.
import { areaCodes } from "../geo/geo-file.ts";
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
  driverTree,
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
  type Settled,
  isAnalysis,
} from "@dipper/contracts";
import { figuresOf, kpiChange } from "./check-figures.ts";
import { analysisOf, extrasOf, problemOr, type DrawReads, type Loaded } from "./draw-reads.ts";
import type { LoadedLayer } from "./charts/layers.ts";
import { drawDriverTree } from "./drawn-tree.ts";
import { cardReads } from "./filter-sources.ts";
import { datasetRunner, runSparkline } from "./run.ts";
import { codeOf, customCards, type CodeFiles } from "./components/code.ts";
import { compileProblem } from "./components/draw.ts";
import { cardProblems, codeNotes, unusedOptions } from "./components/review.ts";
import { checkLayout } from "./layout-review.ts";
import { checkPresentation } from "./presentation.ts";
import type { Actual, AppCheck, Drawn, Expected, TreeSplit } from "./check-result.ts";
import { inputValues } from "./inputs.ts";
import { kpiValues, verifyValues, type Comparison } from "./verify.ts";
import { placedComponents } from "./tree.ts";

/** The most rows and columns of a component a check writes out. */
const SAMPLE_ROWS = 3;
const SAMPLE_COLUMNS = 8;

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

/** Why a KPI's sparkline can't be drawn, or undefined when it can or the component has none. */
async function sparklineOf(component: Component, reads: DrawReads): Promise<string | undefined> {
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
async function compareOf(component: Component, load: DrawReads["load"]): Promise<Comparison> {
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
  /** The code of its custom components, shared ones too, to check it as well. */
  readonly files?: CodeFiles | undefined;
  /** Whether the app is its draft, which may use function drafts. */
  readonly draft?: boolean | undefined;
  /** The viewer's input values. Missing inputs take their defaults. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** The ids of the components to check. All of them when left out. */
  readonly components?: readonly string[] | undefined;
  readonly expected?: readonly Expected[] | undefined;
  /** Whether to return the figures the page works out over the rows, which take more words. */
  readonly detail?: boolean | undefined;
  /** Whether driver trees open their collapsed branches. */
  readonly expand?: boolean | undefined;
  /** The driver tree nodes to split by a dimension, as a person does on the page. */
  readonly splits?: readonly TreeSplit[] | undefined;
}

/** Every split names a driver tree among the components checked. */
function checkSplits(components: readonly Component[], splits: readonly TreeSplit[]): void {
  for (const { component } of splits) {
    if (!components.some((each) => each.id === component && driverTree.is(each))) {
      throw new CommandError("invalid_input", `${component} isn't a driver tree this check draws.`);
    }
  }
}

interface Figured {
  readonly app: App;
  readonly detail: boolean;
  readonly actual: Actual | undefined;
  readonly levels: Settled;
  readonly layers: readonly LoadedLayer[];
}

/** What the component shows, with the figures the page works out over its rows. */
function figured(
  component: DataComponent,
  result: DatasetResult,
  { app, detail, actual, levels, layers }: Figured,
): Omit<Drawn, "id" | "type"> {
  const dataset = app.datasets?.[component.dataset];
  const drawn = noted(drawnFrom(component, result, dataset), levels.gaps);
  return withFigures(drawn, {
    ...figuresOf(component, result, dataset, { detail, levels, layers }),
    ...kpiChange(component, result, actual),
  });
}

/** What isn't drawn for want of a number, after any note the component already has. */
const noted = (
  drawn: Omit<Drawn, "id" | "type">,
  gaps: readonly string[],
): Omit<Drawn, "id" | "type"> =>
  gaps.length === 0
    ? drawn
    : { ...drawn, note: [...(drawn.note === undefined ? [] : [drawn.note]), ...gaps].join(" ") };

/** The figures beside a drawn component's rows. A note about its rows comes before one of its own. */
function withFigures(
  drawn: Omit<Drawn, "id" | "type">,
  figures: ReturnType<typeof figuresOf>,
): Omit<Drawn, "id" | "type"> {
  if (drawn.state !== "drawn") {
    return drawn;
  }
  const notes = [drawn.note, figures.note].filter((note) => note !== undefined);
  return { ...drawn, ...figures, ...(notes.length === 0 ? {} : { note: notes.join(" ") }) };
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
  const own = codeOf(files, card);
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

/** The component's check, marked when a function worked out any of what it shows. */
async function marked(
  component: Component,
  drawn: Drawn,
  { app, load }: DrawReads,
): Promise<Drawn> {
  const worked = cardReads(component)
    .map(({ name }) => name)
    .filter((name) => isAnalysis(app.datasets ?? {}, name));
  const analysis = await analysisOf(worked, load);
  return analysis === undefined ? drawn : { ...drawn, analysis };
}

/** What each component would show, in the order asked for. */
export async function drawComponents(context: Context, request: DrawRequest): Promise<AppCheck> {
  const { app, inputs, expected, detail = false, expand = false, splits = [] } = request;
  const asked = chosen(app, request.components);
  checkSplits(asked, splits);
  const values = expected === undefined ? undefined : new Map<string, Actual[]>();
  const run = datasetRunner(context, { app, inputs, draft: request.draft });
  const load = async (dataset: string): Promise<Loaded> =>
    problemOr(async () => ({ result: await run(dataset) }));
  const reads: DrawReads = { load, context, app, inputs };
  const gaps = gapsFor(context);
  const displays = new Map<string, { component: DataComponent; columns: readonly Column[] }>();
  const drawData = async (component: DataComponent): Promise<Drawn> => {
    const { id, type } = component;
    const [loaded, sparkline, compare, geography, extras] = await Promise.all([
      load(component.dataset),
      sparklineOf(component, reads),
      compareOf(component, load),
      mapProblem(component, load),
      extrasOf(component, reads),
    ]);
    if ("problem" in loaded) {
      return { id, type, state: "failed", problem: loaded.problem };
    }
    displays.set(id, { component, columns: loaded.result.columns });
    const actual = kpi.is(component) ? kpiValues(component, loaded.result, compare) : undefined;
    if (actual !== undefined) {
      values?.set(id, actual);
    }
    const drawn = figured(component, loaded.result, {
      ...{ app, detail, ...extras },
      actual: actual?.[0],
    });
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
      return drawDriverTree(component, reads, { expand, splits, detail }, values);
    }
    if (custom.is(component)) {
      return drawCustom(context, request, component, load);
    }
    if (!readsDataset(component)) {
      return { id, type, state: component.text.trim() === "" ? "empty" : "drawn" };
    }
    return drawData(component);
  };
  const drawn = await Promise.all(asked.map(async (each) => marked(each, await draw(each), reads)));
  const components = checkLayout(checkPresentation(drawn, displays), app);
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
