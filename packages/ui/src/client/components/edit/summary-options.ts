import {
  datasetGrouping,
  placedComponents,
  readsDataset,
  withLabels,
  type DataComponent,
  type Column,
  type ScatterComponent,
} from "@dipper/core/browser";
import { seriesSpecOf } from "../../data/combo.ts";
import { columnLabel, tableTitle, titleOf } from "../../data/format.ts";
import { measuresOf } from "../../data/series.ts";
import type { Page } from "../../page.ts";
import { kpiTitle } from "../kpi.tsx";

function scatterTitle(card: ScatterComponent, fields: readonly Column[]): string | undefined {
  const columns = withLabels(fields, card.labels);
  const x = columns.find((c) => c.name === card.x);
  const y = columns.find((c) => c.name === card.y);
  return x && y ? `${columnLabel(y)} by ${columnLabel(x)}` : undefined;
}

/** Use the columns the page already has, including the labels an editor gave them. */
function automatic(
  card: Exclude<DataComponent, { type: "map" }>,
  { app, datasets }: Page,
): string | undefined {
  const load = datasets.get(card.dataset);
  if (card.type === "sankey") {
    return `Transitions (${card.unit})`;
  }
  if (load?.state !== "loaded") {
    return undefined;
  }
  const { columns } = load.value;
  if (card.type === "kpi") {
    return kpiTitle(card.field, load.value);
  }
  if (card.type === "scatter") {
    return scatterTitle(card, columns);
  }
  if (card.type === "table") {
    const dataset = app.datasets?.[card.dataset];
    return tableTitle(
      card.columns,
      dataset === undefined ? [] : datasetGrouping(dataset),
      withLabels(columns, card.labels),
    );
  }
  const spec = card.type === "combo" ? seriesSpecOf(card) : card;
  return titleOf(measuresOf(spec, columns));
}

interface Option {
  readonly id: string;
  readonly title: string;
}

/** Number repeats in the same reading order as the app, not by their generated ids. */
export function summaryOptions(page: Page): Option[] {
  const cards = placedComponents(page.app)
    .map(({ component }) => component)
    .filter(readsDataset);
  const choices = cards.map((card) => {
    if (card.type === "map") {
      return { id: card.id, kind: "map", title: card.title ?? "US metro areas" };
    }
    const kind = card.type === "kpi" ? "KPI" : card.type.replaceAll("_", " ");
    return { id: card.id, kind, title: card.title ?? automatic(card, page) ?? kind };
  });
  const groups = Map.groupBy(choices, (choice) => choice.title);
  return choices.map((choice) => {
    const { id, kind, title } = choice;
    const group = groups.get(title);
    if (!group || group.length === 1) {
      return { id, title };
    }
    const label = title === kind ? title : `${title} · ${kind}`;
    const same = group.filter((each) => each.kind === kind);
    return {
      id,
      title: same.length === 1 ? label : `${label} ${String(same.indexOf(choice) + 1)}`,
    };
  });
}
