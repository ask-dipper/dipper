// What a check says about how an app's grid is arranged (concept/apps.md#layout): advice a reader
// would give at a glance, such as charts stacked where two would sit side by side. It reads only
// the places in the app file, never the page, and stops nothing: a layout the person chose stays.
import {
  COLUMNS,
  combo,
  mapChart,
  sankey,
  scatter,
  section,
  series,
  type App,
  type Component,
} from "@dipper/contracts";
import type { Drawn } from "./check-result.ts";

type Placed = Component & { readonly at: NonNullable<Component["at"]> };

/** A run of this many full-width charts reads as a scroll, not a page. */
const STACK = 3;

const isPlaced = (component: Component): component is Placed => component.at !== undefined;

const isChart = (component: Component): boolean =>
  series.is(component) ||
  combo.is(component) ||
  scatter.is(component) ||
  mapChart.is(component) ||
  sankey.is(component);

const byPosition = (a: Placed, b: Placed): number => a.at.y - b.at.y || a.at.x - b.at.x;

/** Each run of charts that span the page, one under another with nothing else between. */
function fullWidthRuns(placed: readonly Placed[]): Placed[][] {
  const runs: Placed[][] = [[]];
  for (const component of placed) {
    if (isChart(component) && component.at.w === COLUMNS) {
      runs.at(-1)?.push(component);
    } else {
      runs.push([]);
    }
  }
  return runs.filter((run) => run.length >= STACK);
}

function* stacked(placed: readonly Placed[]): Generator<[string, string]> {
  for (const run of fullWidthRuns(placed)) {
    const note = `One of ${String(run.length)} full-width charts stacked in a row. Keep the main trend wide and pair the others side by side at ${String(COLUMNS / 2)} columns each and the same height, unless the person asked for this layout.`;
    for (const { id } of run.slice(1)) {
      yield [id, note];
    }
  }
}

/** Both charts of an uneven pair hear of it, so a check of either one alone still says so. */
function* uneven(placed: readonly Placed[]): Generator<[string, string]> {
  const charts = placed.filter(isChart);
  for (const chart of charts) {
    const beside = charts.find(
      (other) => other.id !== chart.id && other.at.y === chart.at.y && other.at.h !== chart.at.h,
    );
    if (beside !== undefined) {
      yield [
        chart.id,
        `Sits beside ${beside.id} at a different height (h ${String(chart.at.h)} against ${String(beside.at.h)}). Give both the same h so the row lines up.`,
      ];
    }
  }
}

function* bare(placed: readonly Placed[]): Generator<[string, string]> {
  for (const [index, component] of placed.entries()) {
    const next = placed[index + 1];
    if (section.is(component) && (next === undefined || section.is(next))) {
      yield [
        component.id,
        "No card sits under this heading. Move it above the cards it names, or remove it.",
      ];
    }
  }
}

/** Advice on the grid's arrangement, by component id. Empty for a document or a page one fills. */
export function reviewLayout(app: App): Map<string, string[]> {
  const notes = new Map<string, string[]>();
  if (app.document !== undefined || !Array.isArray(app.layout)) {
    return notes;
  }
  const placed = app.layout.filter(isPlaced).toSorted(byPosition);
  for (const [id, note] of [...bare(placed), ...stacked(placed), ...uneven(placed)]) {
    notes.set(id, [...(notes.get(id) ?? []), note]);
  }
  return notes;
}

/** The check's rows with the layout's advice added to each component's warnings. */
export function checkLayout(rows: readonly Drawn[], app: App): Drawn[] {
  const notes = reviewLayout(app);
  return rows.map((row) => {
    const advice = notes.get(row.id);
    return advice === undefined ? row : { ...row, warnings: [...(row.warnings ?? []), ...advice] };
  });
}
