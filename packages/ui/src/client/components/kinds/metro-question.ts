import type { BarSelection } from "@dipper/agent/browser";
import { mapChart, formatCell, type DatasetResult, type MapComponent } from "@dipper/core/browser";
import type { Page } from "../../page.ts";
import type { PageChat } from "../../page-chat.ts";
import { datesLabel } from "../../data/periods.ts";
import { chartCanSelect, derivedInputs } from "./bar-selection.ts";
import type { Linked, Metro } from "./metro-data.ts";

export type MetroQuestion = (metro: Metro, link: Linked) => { ask: () => void; average: string };

function comparison(c: MapComponent, metro: Metro, { main, fields, metros }: Linked) {
  const markets = metros.length;
  const name = metro.full;
  if (main.key === "$index" && c.population !== undefined && metro.population !== undefined) {
    const index = { population: c.population, residents: metro.population, score: metro.score };
    return {
      metric: c.value,
      caption: `${fields[1]?.label ?? c.value} per resident`,
      metro: { name, markets, value: metro.value, index },
      average: "1×",
    };
  }
  const average = metros.reduce((sum, m) => sum + main.read(m), 0) / markets;
  return {
    metric: main.key,
    caption: main.label,
    metro: { name, markets, value: main.read(metro), average },
    average: formatCell(average, main.column, main.format),
  };
}

// Freeze the displayed period and full mapped set, not just a filter on one CBSA.
export function metroQuestion(
  page: Page,
  c: MapComponent,
  result: DatasetResult,
  choose: PageChat["askAboutBar"],
): MetroQuestion | undefined {
  const { app } = page;
  const cube = app.datasets?.[c.dataset];
  if (!choose || page.changed !== undefined || !cube || !chartCanSelect(cube)) {
    return undefined;
  }
  const inputs = derivedInputs(app, c.dataset, page.inputs, result);
  if (!inputs) {
    return undefined;
  }
  const period =
    cube.source === "derived"
      ? { derivedPeriod: "current" as const }
      : cube.timeDimension
        ? { dateMember: cube.timeDimension.dimension }
        : {};
  const dates = result.current.dates;
  return (market, link) => {
    const { caption, metric, metro, average } = comparison(c, market, link);
    const selection: BarSelection = {
      app: app.id,
      component: c.id,
      dataset: c.dataset,
      inputs,
      dates,
      ...period,
      metric,
      metro: {
        ...metro,
        ...(link.level === "metro" ? {} : { level: link.level }),
        ...(link.state !== undefined ? { state: link.state } : {}),
      },
      categories: [{ member: mapChart.fieldOf(c), value: market.code }],
      label: [
        `${link.level === "county" ? market.full : market.name} · ${caption} · ${link.main.write(market)}`,
        dates === null ? undefined : datesLabel(dates),
      ]
        .filter(Boolean)
        .join("\n"),
    };
    return {
      average,
      ask: () => {
        choose(selection);
      },
    };
  };
}
