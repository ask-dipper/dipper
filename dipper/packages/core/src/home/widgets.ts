// Home may bind only the inputs a published component really uses. The app still controls
// which datasets use them, including through a chain of derived datasets.
import { widgetTitle } from "./widget-title.ts";
import { rootDatasetsOf } from "../apps/recipes/copy-component.ts";
import {
  custom,
  inputsRead,
  readsDataset,
  type App,
  type Component,
  type Input,
} from "@dipper/contracts";
import { placedComponents } from "../apps/tree.ts";
import { parseInput } from "../apps/inputs.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { HomeRange } from "../model/metric-result.ts";
import type { HomeBinding, HomeComponent, HomeLayout } from "./layout.ts";

export function widgetComponents(app: App): Component[] {
  if (app.workbook !== undefined || app.custom !== undefined || app.slides !== undefined) {
    return [];
  }
  return placedComponents(app)
    .map(({ component }) => component)
    .filter((each) => readsDataset(each) || each.type === "custom");
}

export function widgetDatasets(component: Component): string[] {
  return custom.is(component) ? custom.datasets(component) : rootDatasetsOf(component);
}

function definitions(app: App, component: Component): Record<string, Input> {
  // An interactive custom card also receives the inputs it can set. For example, picking a
  // channel on a chart showing all channels should carry that selection into the opened app.
  const used = new Set([
    ...widgetDatasets(component).flatMap((name) => inputsRead(app.datasets ?? {}, name)),
    ...(custom.is(component) ? (component.sets ?? []) : []),
  ]);
  return Object.fromEntries(
    Object.entries(app.inputs ?? {}).filter(
      ([name, input]) => used.has(name) && input.locked !== true,
    ),
  );
}

interface Source {
  readonly app: App;
  readonly tile: HomeComponent;
  readonly inputs: Record<string, Input>;
  readonly title: string;
}

function sources(
  layout: HomeLayout,
  apps: ReadonlyMap<string, App>,
  titles: ReadonlyMap<string, string> = new Map(),
): Source[] {
  return layout.items.flatMap((tile): Source[] => {
    if (tile.kind !== "component") {
      return [];
    }
    const app = apps.get(tile.app);
    if (app === undefined) {
      return [];
    }
    const component = widgetComponents(app).find((each) => each.id === tile.component);
    if (component === undefined) {
      return [];
    }
    return [
      {
        app,
        tile,
        inputs: definitions(app, component),
        title: widgetTitle(app, component, titles),
      },
    ];
  });
}

type Values = Record<string, unknown>;
interface Filters {
  readonly shared: Values;
  readonly names: ReadonlySet<string>;
  readonly dates: HomeRange;
  readonly strict: boolean;
}

/**
 * One unambiguous date input can follow Home, unless Home covers all dates and the input requires
 * some. Explicit per-widget values take priority.
 */
function appliedValues({ inputs, tile }: Source, { shared, dates }: Filters): Values {
  const dateNames = Object.keys(inputs).filter((name) => inputs[name]?.type === "date_range");
  const inherited = Object.entries(shared).filter(([name]) => Object.hasOwn(inputs, name));
  const [date] = dateNames;
  const period =
    dateNames.length === 1 &&
    date !== undefined &&
    (dates !== null || inputs[date]?.required !== true)
      ? { [date]: dates }
      : {};
  return { ...period, ...Object.fromEntries(inherited), ...tile.inputs };
}

function checked(context: Context, source: Source, values: Values): string | undefined {
  for (const [name, value] of Object.entries(values)) {
    const input = source.inputs[name];
    if (input === undefined || !Object.hasOwn(source.inputs, name)) {
      return `This widget has no filter named ${name}.`;
    }
    const parsed = parseInput(source.app, name, input, value, context.weekStart);
    if (!parsed.ok) {
      return parsed.problem;
    }
  }
  return undefined;
}

function binding(context: Context, source: Source, filters: Filters): HomeBinding {
  const { tile, inputs, title } = source;
  // Even a value hidden by a widget override must work when that override is cleared.
  if (filters.strict && tile.inputs !== undefined) {
    const inherited = Object.fromEntries(
      Object.entries(filters.shared).filter(([name]) => Object.hasOwn(inputs, name)),
    );
    const invalid = checked(context, source, inherited);
    if (invalid !== undefined) {
      throw new CommandError("invalid_input", invalid);
    }
  }
  const values = appliedValues(source, filters);
  const problem = checked(context, source, values);
  if (problem !== undefined && filters.strict) {
    throw new CommandError("invalid_input", problem);
  }
  const own = tile.inputs ?? {};
  const applied = Object.keys(values).filter((name) => !Object.hasOwn(own, name));
  const ignored = Object.keys(filters.shared).filter((name) => !applied.includes(name));
  if (!applied.some((name) => inputs[name]?.type === "date_range")) {
    ignored.unshift("Dates");
  }
  return {
    id: tile.id,
    title,
    inputs,
    values,
    applied,
    shared: Object.keys(inputs).filter((name) => filters.names.has(name)),
    ignored,
    ...(problem === undefined ? {} : { problem }),
  };
}

/** Share a name only when its definitions agree on the kind and available choices.
 * In particular, two different lists named "region" don't become a single control. */
function shareable(available: Source[]): Set<string> {
  const kinds = new Map<string, Set<string>>();
  for (const { inputs } of available) {
    for (const [name, input] of Object.entries(inputs)) {
      const signatures = kinds.get(name) ?? new Set<string>();
      const shape =
        input.type === "select"
          ? [
              input.type,
              input.multiple === true,
              input.multiple === true && input.segments === true,
              input.options,
            ]
          : [input.type];
      signatures.add(JSON.stringify(shape));
      if (input.type === "date_range") {
        signatures.add("Dates");
      }
      kinds.set(name, signatures);
    }
  }
  return new Set([...kinds].flatMap(([name, shapes]) => (shapes.size === 1 ? [name] : [])));
}

/** A global input belongs to the desk only as long as some component reads it. */
export function availableFilters(layout: HomeLayout, apps: ReadonlyMap<string, App>): Values {
  const used = shareable(sources(layout, apps));
  return Object.fromEntries(Object.entries(layout.filters).filter(([name]) => used.has(name)));
}

export function homeBindings(
  context: Context,
  layout: HomeLayout,
  access: { apps: ReadonlyMap<string, App>; titles: ReadonlyMap<string, string> },
  dates: HomeRange,
  strict = false,
): HomeBinding[] {
  const available = sources(layout, access.apps, access.titles);
  const shared = layout.filters;
  const names = shareable(available);
  for (const name of Object.keys(shared)) {
    if (strict && !names.has(name)) {
      throw new CommandError("invalid_input", `No compatible widgets share the filter ${name}.`);
    }
  }
  const filters = { shared, names, dates, strict };
  return available.map((source) => binding(context, source, filters));
}
