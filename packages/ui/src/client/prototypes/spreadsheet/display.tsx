// Storybook only. Can we keep Q1 results visible as a modeler types?
// Compare ?variant=A beside the sheet, B stacked with it, or C as a separate full tab.
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  Columns2,
  Maximize2,
  Rows2,
  Sheet,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { DataToggle, difference, Trend, Values } from "./display-chart.tsx";
import { BlockPreview, DisplayCanvas } from "./display-canvas.tsx";
import { multipleLines, type Canvas } from "./display-block.ts";
import { FullTab, SideBySide, Stacked } from "./display-layout.tsx";
import { VisualPreview } from "./display-preview.tsx";
import { sources, type Sources } from "./display-series.ts";
import type { Snapshot } from "./draft.tsx";
import { Spreadsheet, type SheetProps } from "./grid.tsx";
import { model } from "./plan.ts";
import { cells } from "./ranges.ts";

export { displaySample } from "./display-series.ts";
export const displayNames = { A: "Side by side", B: "Stacked", C: "Full tab" };
type View = keyof typeof displayNames;
const defaults = ["forecast_revenue", "gross_profit", "contribution"];
interface WorkspaceProps {
  grid: SheetProps;
  view: View;
  show: (view: View) => void;
  published: Snapshot;
}

interface OutlookProps {
  saved: string[];
  selected: string;
  select: (id: string) => void;
  current: Sources;
  baseline: Sources;
  jump: (sheet: string, ref: string) => void;
  view: View;
  data: boolean;
  change: (d: boolean) => void;
  controls: ReactNode;
}

function Outlook({
  saved,
  selected,
  select,
  current,
  baseline,
  jump,
  view,
  data,
  change,
  controls,
}: OutlookProps) {
  const source = current.find(selected);
  const series = source?.series;
  const live = baseline.find(selected)?.series;
  const prior =
    series &&
    live &&
    series.labels === live.labels &&
    series.points.some((point, i) => point.value !== live.points[i]?.value)
      ? live
      : undefined;
  const stacked = view === "B";
  return (
    <section
      aria-label="Q1 outlook"
      className="@container/outlook min-h-0 min-w-0 overflow-auto bg-card"
    >
      <header className="sticky top-0 z-10 flex h-10 items-center gap-2 border-b bg-card px-4 text-sm">
        <ChartNoAxesCombined size={16} className="text-info" />
        <h2 className="font-semibold">Q1 outlook</h2>
        {prior && (
          <span className="rounded bg-warning-bg px-1.5 py-0.5 text-xs text-warning">Draft</span>
        )}
        <div className="ml-auto flex items-center gap-1">{controls}</div>
      </header>
      <div
        className={cn(
          "mx-auto max-w-5xl px-5 pt-5 pb-16 @max-[404px]/outlook:px-3",
          stacked && "grid grid-cols-[minmax(200px,28%)_minmax(0,1fr)] gap-8 pt-3",
          view === "C" && "md:px-12 md:pt-8",
        )}
      >
        <div
          className={cn(
            "mb-6 flex min-w-0 flex-wrap gap-2",
            stacked && "flex-col flex-nowrap self-start",
          )}
        >
          {saved.map((id) => {
            const match = current.find(id);
            const row = match?.series;
            return (
              <button
                type="button"
                key={id}
                aria-pressed={id === selected}
                onClick={() => {
                  select(id);
                }}
                className={cn(
                  "flex min-w-27 flex-1 flex-col items-start gap-1 rounded-lg border border-transparent px-3 py-2 text-left hover:bg-hover aria-pressed:border-water-deep/40 aria-pressed:bg-selected",
                  "@max-[404px]/outlook:px-2",
                  stacked && "flex-row items-center justify-between py-3",
                )}
              >
                <span className="text-xs font-medium text-fg-2">
                  {row?.title ?? match?.area.name ?? "Missing range"}
                </span>
                <span className={cn("text-base font-semibold", view === "C" && "md:text-xl")}>
                  {row ? row.format(row.amount) : "Check source"}
                </span>
              </button>
            );
          })}
        </div>
        {source && series ? (
          <div className="min-w-0">
            <div
              className={cn(
                "mb-4 flex flex-wrap items-center justify-between gap-3",
                stacked && "mb-2",
              )}
            >
              <div>
                <h3 className="text-sm font-semibold">{series.title} by month</h3>
                <div className="mt-1 text-xs text-fg-2" aria-live="polite">
                  {prior ? (
                    <>
                      <strong className="font-semibold text-info">
                        {difference(series, series.amount - prior.amount)}
                      </strong>{" "}
                      vs. published {series.rate ? `in ${series.summary}` : "total"}
                    </>
                  ) : (
                    `${series.points[0]?.label ?? ""} – ${series.points.at(-1)?.label ?? ""}`
                  )}
                </div>
              </div>
              <DataToggle data={data} change={change} />
            </div>
            {data ? (
              <div className="overflow-auto">
                <Values series={series} prior={prior} />
              </div>
            ) : (
              <Trend series={series} prior={prior} compact={stacked} />
            )}
            <div
              className={cn(
                "mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs text-fg-2",
                stacked && "mt-3 pt-2",
              )}
            >
              <div className="truncate">
                <span className="font-medium">{source.area.name}</span> · {source.sheet}!
                {source.area.ref}
              </div>
              <button
                type="button"
                className="flex items-center gap-1 font-medium text-info hover:underline"
                onClick={() => {
                  jump(source.sheet, source.area.ref);
                }}
              >
                Go to source <ArrowUpRight size={14} />
              </button>
            </div>
          </div>
        ) : (
          <div className="text-sm text-fg-2">
            Check that the source range still contains numbers and has a month above each value.
            {source && (
              <Button
                size="sm"
                variant="link"
                onClick={() => {
                  jump(source.sheet, source.area.ref);
                }}
              >
                Go to source
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function DisplayWorkspace({ grid, view, show, published }: WorkspaceProps): ReactNode {
  const [canvases, setCanvases] = useState<Canvas[]>([]);
  const [active, setActive] = useState("");
  const canvas = canvases.find((item) => item.id === active);
  function updateCanvas(next: Canvas) {
    setCanvases((items) =>
      items.some((item) => item.id === next.id)
        ? items.map((item) => (item.id === next.id ? next : item))
        : [...items, next],
    );
  }
  const [saved, setSaved] = useState(defaults);
  const [selected, select] = useState(defaults[0] ?? "");
  const [data, setData] = useState(false);
  const [preview, open] = useState(false);
  const [single, setSingle] = useState<"sheet" | "display">("display");
  const [small, setSmall] = useState(() => window.innerWidth < 900);
  useEffect(() => {
    const query = window.matchMedia("(width < 900px)");
    const update = () => {
      setSmall(query.matches);
    };
    query.addEventListener("change", update);
    return () => {
      query.removeEventListener("change", update);
    };
  }, []);
  const layout = small ? "C" : view;
  const results = single === "display";
  const current = sources(grid.plan.book, grid.sheets);
  const baseline = sources(model(published.inputs, published.refreshed), published.sheets);
  function full(next: "sheet" | "display") {
    setSingle(next);
    show("C");
  }
  function goToSource(name: string, ref: string) {
    grid.activate(name, cells(ref));
    grid.inspect(false);
    if (layout === "C") {
      full("sheet");
    }
    requestAnimationFrame(() => {
      const source = document.querySelector('[role="grid"] [data-selection]');
      source?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }
  function beside() {
    setSingle("display");
    show("A");
  }
  const openBeside = !small && (
    <Button variant="ghost" size="sm" onClick={beside}>
      <Columns2 />
      Open beside
    </Button>
  );
  const sheet = (
    <div className="min-h-0 min-w-0">
      <Spreadsheet
        {...grid}
        displayTools={
          <Button
            variant="ghost"
            size="sm"
            className="text-info"
            onClick={() => {
              open(true);
            }}
          >
            <ChartNoAxesCombined />
            Visualize
          </Button>
        }
      />
    </div>
  );
  const controls =
    layout === "C" ? (
      openBeside
    ) : (
      <>
        <Button
          variant="ghost"
          size="icon-sm"
          title={layout === "A" ? "Stack vertically" : "Show side by side"}
          aria-label={layout === "A" ? "Stack vertically" : "Show side by side"}
          onClick={() => {
            show(layout === "A" ? "B" : "A");
          }}
        >
          {layout === "A" ? <Rows2 /> : <Columns2 />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Expand display"
          aria-label="Expand display"
          onClick={() => {
            full("display");
          }}
        >
          <Maximize2 />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Close split"
          aria-label="Close split"
          onClick={() => {
            full("sheet");
          }}
        >
          <X />
        </Button>
      </>
    );
  const display = canvas ? (
    <DisplayCanvas
      key={canvas.id}
      canvas={canvas}
      current={current}
      baseline={baseline}
      controls={controls}
      jump={goToSource}
      update={updateCanvas}
    />
  ) : (
    <Outlook
      saved={saved}
      selected={selected}
      select={select}
      current={current}
      baseline={baseline}
      view={layout}
      data={data}
      change={setData}
      jump={goToSource}
      controls={controls}
    />
  );
  return (
    <div className="flex h-full flex-col">
      {layout === "A" && <SideBySide sheet={sheet} display={display} />}
      {layout === "B" && <Stacked sheet={sheet} display={display} />}
      {layout === "C" && <FullTab sheet={sheet} display={display} results={results} />}
      <footer className="flex h-10 shrink-0 items-center overflow-x-auto border-t bg-card text-xs whitespace-nowrap text-fg-2">
        <nav className="flex h-full min-w-0 shrink-0" aria-label="Worksheets">
          {grid.sheets.map((item) => (
            <button
              key={item.name}
              type="button"
              aria-pressed={item.name === grid.sheet.name && (layout !== "C" || !results)}
              className="flex h-full items-center gap-1.5 border-b-2 border-transparent px-3 max-sm:px-1.5 font-medium hover:bg-hover aria-pressed:border-water-deep aria-pressed:bg-selected aria-pressed:text-info"
              onClick={() => {
                grid.activate(item.name);
                if (layout === "C") {
                  setSingle("sheet");
                }
              }}
            >
              <Sheet size={13} className="max-sm:hidden" />
              {item.name}
            </button>
          ))}
        </nav>
        <button
          type="button"
          className="flex h-full shrink-0 items-center gap-1.5 border-b-2 border-l border-b-transparent px-3 max-sm:px-1.5 font-semibold hover:bg-hover aria-pressed:border-b-water-deep aria-pressed:bg-selected aria-pressed:text-info"
          aria-pressed={!canvas && (layout !== "C" || results)}
          onClick={() => {
            setActive("");
            full("display");
          }}
        >
          <ChartNoAxesCombined size={15} />
          Q1 outlook
        </button>
        {canvases.map((item) => (
          <button
            key={item.id}
            type="button"
            className="flex h-full shrink-0 items-center gap-1.5 border-b-2 border-l border-b-transparent px-3 font-semibold hover:bg-hover aria-pressed:border-b-water-deep aria-pressed:bg-selected aria-pressed:text-info"
            aria-pressed={canvas?.id === item.id && (layout !== "C" || results)}
            onClick={() => {
              setActive(item.id);
              if (layout === "C") {
                setSingle("display");
              }
            }}
          >
            <ChartNoAxesCombined size={15} />
            {item.title}
          </button>
        ))}
        <div className="ml-auto flex items-center pr-3 pl-4 max-md:hidden">
          {layout === "C" && !results ? (
            openBeside
          ) : (
            <span className="text-fg-3">
              {layout === "C"
                ? "Display tab"
                : `Editing ${grid.sheet.name} · Viewing ${canvas?.title ?? "Q1 outlook"}`}
            </span>
          )}
        </div>
      </footer>
      {preview && multipleLines(grid.selection) && (
        <BlockPreview
          grid={grid}
          current={current}
          canvases={canvases}
          close={() => {
            open(false);
          }}
          add={(next) => {
            updateCanvas(next);
            setActive(next.id);
            open(false);
            setSingle("display");
          }}
        />
      )}
      {preview && !multipleLines(grid.selection) && (
        <VisualPreview
          grid={grid}
          current={current}
          saved={saved}
          close={() => {
            open(false);
          }}
          add={(id) => {
            setSaved((list) => (list.includes(id) ? list : [...list, id]));
            select(id);
            setActive("");
            setData(false);
            open(false);
            if (layout === "C") {
              setSingle("display");
            }
          }}
        />
      )}
    </div>
  );
}
