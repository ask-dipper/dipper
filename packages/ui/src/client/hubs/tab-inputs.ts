// A hub's shared filters on one tab (concept/apps.md#hubs). A filter takes the place of the app
// input it replaces: the tab's filter bar shows the hub's control, and the app's datasets read its
// value. The URL holds each filter by the hub's name for it, so the values carry across tabs,
// beside the values of the app's own inputs.
import {
  ALL,
  parseInput,
  type Weekday,
  type App,
  type HubFilter,
  type HubTab,
  type Input,
} from "@dipper/core/browser";
import type { Inputs } from "../api.ts";
import { inputLabel } from "../inputs/label.ts";

export type Filters = Readonly<Record<string, HubFilter>>;

export interface TabInputs {
  /** The app as the tab draws it: the hub's filters first, in place of the inputs they replace. */
  readonly app: App;
  /** What the URL holds: the hub's filters, then the app's own inputs. */
  readonly shape: Pick<App, "inputs">;
  /** The app's input values, from the URL's. A filter without a value takes the hub's default. */
  readonly valuesOf: (url: Inputs, weekStart: Weekday) => Record<string, unknown>;
  /** The URL's name for one of the app's inputs: the filter that replaces it, or its own. */
  readonly urlName: (input: string) => string;
}

/** What a filter starts as: its default, with a select's `all` and no default both cleared. */
function startOf(filter: HubFilter): unknown {
  return filter.default === undefined || filter.default === ALL ? null : filter.default;
}

/** The hub's control for a filter, as an input of the app. */
function control(name: string, filter: HubFilter, own: Input | undefined): Input {
  const label = inputLabel(name, filter);
  if (filter.type !== "select") {
    return { ...filter, label };
  }
  // Options read from Cube load through the app's own input, which input.options knows.
  const options =
    Array.isArray(filter.options) || own?.type !== "select" ? filter.options : own.options;
  if (filter.multiple === true) {
    return { ...filter, options, label };
  }
  const { default: start, ...rest } = filter;
  return {
    ...rest,
    options,
    label,
    ...(start === undefined || start === ALL ? {} : { default: start }),
  };
}

export function tabInputs(app: App, filters: Filters, tab: HubTab): TabInputs {
  const own = app.inputs ?? {};
  // In the hub's order, so the bar reads the same on every tab.
  const bound = Object.keys(filters).flatMap((filter) => {
    const input = tab.inputs[filter];
    return input === undefined || own[input]?.locked === true || own[input]?.required === true
      ? []
      : [{ filter, input }];
  });
  // Keep the hub's URL name even when this tab cannot accept its override.
  const filterOf = new Map(Object.entries(tab.inputs).map(([filter, input]) => [input, filter]));
  const protectedNames = new Set(
    Object.values(tab.inputs).filter(
      (name) => own[name]?.locked === true || own[name]?.required === true,
    ),
  );
  // Only a conflicting shared binding is read-only on this tab. An app-owned
  // required input still lets the viewer choose another value or reset it.
  const protectedInputs = Object.entries(own)
    .filter(([name]) => protectedNames.has(name))
    .map(([name, input]): [string, Input] => [name, { ...input, locked: true }]);
  const kept = Object.entries(own).filter(
    ([name]) => !filterOf.has(name) && !Object.hasOwn(filters, name),
  );
  const shared = bound.flatMap(({ filter, input }): [string, Input][] => {
    const definition = filters[filter];
    return definition === undefined ? [] : [[input, control(filter, definition, own[input])]];
  });
  const urlName = (input: string) => filterOf.get(input) ?? input;
  const defaults = Object.fromEntries(shared.map(([name, input]) => [name, startOf(input)]));
  return {
    app: { ...app, inputs: Object.fromEntries([...shared, ...protectedInputs, ...kept]) },
    shape: { inputs: { ...filters, ...Object.fromEntries(kept) } },
    valuesOf: (url, weekStart) => {
      const values: Record<string, unknown> = { ...defaults };
      // A URL can be valid for the hub but not for a grouped or SQL binding on this tab.
      for (const [name] of [...shared, ...kept]) {
        const key = urlName(name);
        const input = own[name];
        if (
          input &&
          Object.hasOwn(url, key) &&
          parseInput(app, name, input, url[key], weekStart).ok
        ) {
          values[name] = url[key];
        }
      }
      return values;
    },
    urlName,
  };
}
