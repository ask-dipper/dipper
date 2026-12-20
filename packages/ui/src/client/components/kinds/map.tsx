import {
  prepareMap,
  type MapComponent,
  type DatasetResult,
  type Column,
  type MetroMap,
} from "@dipper/core/browser";
import { ChevronDownIcon, Table2Icon, MapIcon } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from "../../../vendor/shadcn/dropdown-menu.tsx";
import { formatCount } from "../../data/format.ts";
import { usePage } from "../../page.ts";
import { useReadingChat } from "../../page-chat.ts";
import { metroQuestion, type MetroQuestion } from "./metro-question.ts";
import { useReportDrawn } from "../../data/ready.tsx";
import { Loaded } from "../../states/loaded.tsx";
import { ChartSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty, TileError } from "../../states/tile-states.tsx";
import { DataTable } from "../data-table.tsx";
import { useDataset } from "../dataset.ts";
import { Frame } from "../frame.tsx";
import { MENU_ITEM } from "../more-menu.tsx";
import type { Drawing } from "./drawing.ts";
import {
  mapMetrics,
  scaleOf,
  shapes,
  tableData,
  withShape,
  type Selection,
  type Linked,
  type Metric,
} from "./metro-data.ts";
import { comparisonColumns, MetroComparison } from "./metro-comparison.tsx";
import { MetroPlot } from "./metro-plot.tsx";

function MapHeader({
  main,
  metrics,
  choose,
  table,
  toggle,
}: {
  main: Metric;
  metrics: Metric[];
  choose: (metric: Metric) => void;
  table: boolean;
  toggle: () => void;
}): ReactNode {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2">
      {metrics.length > 1 && !table ? (
        <DropdownMenu>
          <DropdownMenuTrigger className="inline-flex min-w-0 items-center gap-1.5 rounded-md text-left text-sm font-semibold hover:text-fg-2">
            <span className="truncate">{main.title}</span>
            <ChevronDownIcon className="size-4 shrink-0 text-fg-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {metrics.map((k) => (
              <DropdownMenuItem
                className={MENU_ITEM}
                key={k.key}
                onSelect={() => {
                  choose(k);
                }}
              >
                {k.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className="truncate text-sm font-semibold">
          {table ? "Metro comparison" : main.title}
        </span>
      )}
      <button
        type="button"
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-fg-2 hover:bg-hover"
        onClick={toggle}
      >
        {table ? <MapIcon className="size-4" /> : <Table2Icon className="size-4" />}
        {table ? "Map" : "Table"}
      </button>
    </div>
  );
}

function useColumns() {
  const ref = useRef<HTMLDivElement>(null);
  const [count, set] = useState(3);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") {
      return;
    }
    const measure = () => {
      if (el.clientWidth > 0) {
        set(comparisonColumns(el.clientWidth));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { ref, count };
}

const narrowTable = { cells: { $name: { width: 164 } } };

function FullTable({
  link,
  narrow,
  population,
}: {
  link: Linked;
  narrow: boolean;
  population: Column | undefined;
}): ReactNode {
  const ranked = link.metros.toSorted((a, b) => link.main.read(b) - link.main.read(a));
  const result = tableData(ranked, link.fields, population);
  const formats = Object.fromEntries(link.fields.map((f) => [f.key, f.format]));
  return (
    <DataTable result={result} formats={{ formats }} painted={narrow ? narrowTable : undefined} />
  );
}

function Footer({
  unmatched,
  link,
  table,
}: {
  unmatched: number;
  link: Linked;
  table: boolean;
}): ReactNode {
  const indexed = table ? link.fields.some((f) => f.key === "$index") : link.main.key === "$index";
  return (
    <footer className="flex flex-wrap justify-between gap-x-2 text-xs text-fg-3">
      <span>
        {indexed ? "1× = average per resident across " : ""}
        {formatCount(link.metros.length)} mapped metros
        {unmatched > 0 && ` · Rows without a metro: ${formatCount(unmatched)} (excluded)`}
      </span>
      <span className="hidden @[648px]/map:block">US Census Bureau · 2024 boundaries</span>
    </footer>
  );
}

function useSelection(question: MetroQuestion | undefined) {
  const [hover, show] = useState<Selection>();
  const [fixed, setFixed] = useState<Selection>();
  const pin = (hit: Selection) => {
    show(undefined);
    setFixed((last) => (last?.code === hit.code ? undefined : hit));
  };
  const clear = () => {
    show(undefined);
    setFixed(undefined);
  };
  // A pinned action stays put as the pointer crosses another metro on the way to it.
  const active = question ? (fixed ?? hover) : (hover ?? fixed);
  return { active, show, pin, pinned: fixed?.code, clear };
}

interface MarketsProps {
  component: MapComponent;
  data: MetroMap;
  columns: Column[];
  question: MetroQuestion | undefined;
}

function Markets({ component: c, data, columns, question }: MarketsProps): ReactNode {
  const { ref, count } = useColumns();
  const [table, open] = useState(false);
  const [key, setKey] = useState<string>();
  const selection = useSelection(question);
  const metrics = useMemo(() => mapMetrics(c, columns), [c, columns]);
  const metros = useMemo(() => data.markets.map(withShape), [data]);
  const main = metrics.find((m) => m.key === key) ?? metrics[0];
  if (!main) {
    return <TileEmpty />;
  }
  const scale = scaleOf(main, metros);
  const fields = [main, ...metrics.filter((m) => m.key !== main.key)];
  const link = { ...selection, metros, main, fields, fill: scale.fill };
  const choose = (m: Metric) => {
    setKey(m.key);
    selection.clear();
  };
  const toggle = () => {
    open(!table);
    selection.clear();
  };
  return (
    <div
      ref={ref}
      className="@container/map flex h-full min-w-0 flex-col gap-2"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          selection.clear();
        }
      }}
    >
      <MapHeader main={main} metrics={metrics} choose={choose} toggle={toggle} table={table} />
      {table ? (
        <div className="min-h-0 flex-1">
          <FullTable
            narrow={count === 0}
            link={link}
            population={columns.find((col) => col.name === c.population)}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-5">
          <MetroPlot link={link} scale={scale} question={question} />
          {count > 0 && c.sidebar !== false && (
            <MetroComparison key={JSON.stringify([main.key, count])} link={link} count={count} />
          )}
        </div>
      )}
      <Footer unmatched={data.unmatched} link={link} table={table} />
    </div>
  );
}

export function MapContent({
  component,
  result,
  question,
}: {
  component: MapComponent;
  result: DatasetResult;
  question?: MetroQuestion | undefined;
}): ReactNode {
  const data = prepareMap(component, result, shapes);
  if ("problem" in data) {
    return <TileError message={data.problem} />;
  }
  if (!data.markets.length) {
    return <TileEmpty />;
  }
  return <Markets component={component} data={data} columns={result.columns} question={question} />;
}

function MapView({ component }: { component: MapComponent }): ReactNode {
  const load = useDataset(component.dataset);
  const page = usePage();
  const choose = useReadingChat()?.askAboutBar;
  useReportDrawn(component.id, load.state !== "loading");
  return (
    <Frame
      id={component.id}
      title={component.title ?? "US metro areas"}
      dataset={component.dataset}
    >
      <Loaded load={load} tile={{ skeleton: <ChartSkeleton plot={null} /> }}>
        {(result) => (
          <MapContent
            component={component}
            result={result}
            question={metroQuestion(page, component, result, choose)}
          />
        )}
      </Loaded>
    </Frame>
  );
}
export const drawMap = (component: MapComponent): Drawing => ({
  view: <MapView component={component} />,
  answerHeight: "h-96",
});
