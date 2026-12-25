// Checks an app file's content without Cube or the file system: the schema, the layout rules,
// and the references between inputs, datasets, and components.
import { Value } from "typebox/value";
import type { Weekday } from "../dates/calendar.ts";
import { CommandError } from "../errors.ts";
import { describeErrors } from "../schema/describe.ts";
import { bindingProblems } from "./bindings.ts";
import { summarySources } from "./dynamic-sources.ts";
import { inputValues } from "./inputs.ts";
import {
  App,
  dynamicSummary,
  placementProblems,
  series,
  scaleProblems,
  type DynamicSummary,
} from "@dipper/contracts";
import { blocksOf, placedComponents } from "./tree.ts";
import { functionDatasetProblems } from "./function-datasets.ts";
import { documentProblems } from "./document.ts";
import { unsupportedParts } from "./unsupported.ts";
import { customAppProblems } from "./custom/check.ts";
import { workbookProblems } from "./workbook.ts";

export type Checked =
  | { readonly ok: true; readonly app: App }
  | { readonly ok: false; readonly problems: readonly string[] };

/** Parses an app file's value. Problems are sentences a person can act on. */
export function checkApp(value: unknown, weekStart: Weekday): Checked {
  if (!Value.Check(App, value)) {
    const unsupported = unsupportedParts(value);
    return {
      ok: false,
      problems: unsupported.length > 0 ? unsupported : [describeErrors(App, value)],
    };
  }
  const components = placedComponents(value).map(({ component }) => component);
  const badges = components.filter((component) => "homeBadge" in component);
  const problems = [
    ...(badges.length > 1 ? ["Choose only one KPI to count waiting work on Home."] : []),
    ...functionDatasetProblems(value, components),
    ...accessProblems(value),
    ...workbookProblems(value),
    ...customAppProblems(value),
    ...documentProblems(value),
    ...layoutProblems(value),
    ...calloutProblems(value),
    ...bindingProblems(value, weekStart),
    ...components
      .filter(dynamicSummary.is)
      .flatMap((summary) => summaryProblems(value, summary, weekStart)),
    ...scaleProblems(components.filter(series.is)),
  ];
  return problems.length === 0 ? { ok: true, app: value } : { ok: false, problems };
}

function summaryProblems(app: App, summary: DynamicSummary, weekStart: Weekday): string[] {
  const problems: string[] = [];
  if (Array.isArray(summary.context)) {
    const sources = new Set(summarySources(app, summary).map(({ id }) => id));
    for (const id of summary.context) {
      if (!sources.has(id)) {
        problems.push(`Summary ${summary.id}: ${id} isn't a component that reads a dataset.`);
      }
    }
  }
  if (summary.fixed !== undefined) {
    try {
      inputValues(app, summary.fixed, weekStart);
    } catch (error) {
      if (!(error instanceof CommandError && error.code === "invalid_input")) {
        throw error;
      }
      problems.push(`Summary ${summary.id}: ${error.message}`);
    }
  }
  return problems;
}

/** A workspace app is for everyone, so groups only belong on a restricted one. */
function accessProblems({ access }: App): string[] {
  if (access?.groups === undefined) {
    return [];
  }
  if (access.visibility === "workspace") {
    return [
      "Everyone who can sign in sees a workspace app, so it lists no groups. Remove groups, or make it restricted.",
    ];
  }
  return access.groups.includes("everyone")
    ? [
        "To share the app with everyone, use access: { visibility: workspace } instead of the everyone group.",
      ]
    : [];
}

function layoutProblems(app: App): string[] {
  const problems = placeProblems(app);
  const seen = new Set<string>();
  for (const { component } of placedComponents(app)) {
    if (seen.has(component.id)) {
      problems.push(`More than one component has the id ${component.id}.`);
    }
    seen.add(component.id);
  }
  return problems;
}

/** Each component on the grid needs a place, inside the 12 columns and over no other component. */
function placeProblems(app: App): string[] {
  if (!Array.isArray(app.layout)) {
    return app.layout.fill.at === undefined
      ? []
      : [`${app.layout.fill.id} fills the page, so it takes no at.`];
  }
  const unplaced = app.layout
    .filter(({ at }) => at === undefined)
    .map(({ id }) => `${id} needs an at: its x, y, w and h on the grid.`);
  return [...unplaced, ...placementProblems(blocksOf(app.layout))];
}

/** Each callout pins to a component the app has, and no two share an id. */
function calloutProblems(app: App): string[] {
  const ids = new Set(placedComponents(app).map(({ component }) => component.id));
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const { id, on } of app.callouts ?? []) {
    if (seen.has(id)) {
      problems.push(`More than one callout has the id ${id}.`);
    }
    seen.add(id);
    if (on !== undefined && !ids.has(on)) {
      problems.push(`Callout ${id} is pinned to ${on}, which isn't a component of the app.`);
    }
  }
  return problems;
}
