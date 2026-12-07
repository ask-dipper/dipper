import { SankeyChart } from "@dipper/charts";
import {
  prepareSankey,
  formatCell,
  numberFormatOf,
  type DatasetResult,
  type SankeyLink,
  type SankeyComponent,
} from "@dipper/core/browser";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Loaded } from "../../states/loaded.tsx";
import { TileEmpty, TileError } from "../../states/tile-states.tsx";
import { useReportDrawn } from "../../data/ready.tsx";
import { useDataset } from "../dataset.ts";
import { Frame } from "../frame.tsx";
import { ChartTable } from "../lazy-chart-table.ts";
import { ChartSkeleton } from "../../states/skeleton.tsx";
import type { Drawing } from "./drawing.ts";
function TransitionTable({
  stages,
  links,
  unit,
  write,
}: {
  stages: string[];
  links: SankeyLink[];
  unit: string;
  write: (n: number) => string;
}): ReactNode {
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-left text-sm [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1">
        <caption className="sr-only">Observed transitions</caption>
        <thead>
          <tr>
            <th>From</th>
            <th>To</th>
            <th className="text-right">{unit}</th>
          </tr>
        </thead>
        <tbody>
          {links.map(({ stage, source, target, value }) => (
            <tr key={JSON.stringify([stage, source, target])}>
              <td>
                {stages[stage]}: {source}
              </td>
              <td>
                {stages[stage + 1]}: {target}
              </td>
              <td
                className="text-right tabular-nums"
                title={String(value)}
                aria-label={String(value)}
              >
                {write(value)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function SankeyContent({
  component: c,
  result,
}: {
  component: SankeyComponent;
  result: DatasetResult;
}): ReactNode {
  const flow = prepareSankey(c, result);
  if (result.current.truncated) {
    return (
      <>
        <p>Partial transition counts. Aggregate before drawing.</p>
        <ChartTable result={result} formats={c} />
      </>
    );
  }
  if ("problem" in flow) {
    return (
      <div data-flow-settled>
        <TileError message={flow.problem} />
      </div>
    );
  }
  if (!flow.links.length) {
    return (
      <div data-flow-settled>
        <TileEmpty />
      </div>
    );
  }
  return <CompleteFlow c={c} links={flow.links} result={result} />;
}
function CompleteFlow({
  c,
  links,
  result,
}: {
  c: SankeyComponent;
  links: SankeyLink[];
  result: DatasetResult;
}): ReactNode {
  const [table, setTable] = useState(false);
  const column = result.columns.find((col) => col.name === c.value);
  const write = (n: number) =>
    column ? formatCell(n, column, numberFormatOf(c, c.value)) : String(n);
  const rows = (
    <TransitionTable
      stages={c.stages}
      links={links}
      unit={c.labels?.[c.value] ?? c.unit}
      write={write}
    />
  );
  return (
    <div className="flex h-full flex-col has-[[data-flow-fallback]]:[&>button]:hidden">
      <div className="min-h-0 flex-1 overflow-auto">
        {table ? (
          rows
        ) : (
          <SankeyChart
            stages={c.stages}
            links={links}
            unit={c.unit}
            fallback={
              <>
                <p data-flow-fallback className="mb-2 text-xs text-fg-2">
                  Not enough space to draw every transition. Showing counts instead.
                </p>
                {rows}
              </>
            }
          />
        )}
      </div>
      <button
        type="button"
        className="self-start text-xs text-fg-2 underline"
        onClick={() => {
          setTable(!table);
        }}
      >
        {table ? "Show as chart" : "Show as table"}
      </button>
    </div>
  );
}
function SankeyView({ component }: { component: SankeyComponent }): ReactNode {
  const load = useDataset(component.dataset);
  const body = useRef<HTMLDivElement>(null);
  const painted = useCallback(
    () =>
      load.state === "failed" ||
      Boolean(
        body.current?.querySelector(
          'svg[aria-label="Transitions between stages"], table, [role="table"], [data-flow-settled]',
        ),
      ),
    [load.state],
  );
  useReportDrawn(component.id, load.state !== "loading", painted);
  return (
    <Frame
      id={component.id}
      title={component.title ?? `Transitions (${component.unit})`}
      dataset={component.dataset}
    >
      <div ref={body} className="h-full">
        <Loaded load={load} tile={{ skeleton: <ChartSkeleton plot={null} /> }}>
          {(result) => <SankeyContent component={component} result={result} />}
        </Loaded>
      </div>
    </Frame>
  );
}
export const drawSankey = (component: SankeyComponent): Drawing => ({
  view: <SankeyView component={component} />,
  answerHeight: "h-72",
});
