// A notebook's steps down the page (concept/notebooks.md): text as text, and each dataset as a card
// with what it runs, when it last ran for this person, and the components that show its rows.
import type { Component } from "@dipper/core/browser";
import { ChevronDownIcon, ChevronRightIcon, LoaderCircleIcon, PlayIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { CARD } from "../components/card-style.ts";
import { DrawnProvider } from "../components/draw-in.tsx";
import { ComponentView } from "../components/kinds/component.tsx";
import { MarkdownText } from "../components/markdown.tsx";
import { SharedScalesProvider } from "../components/shared-scales.tsx";
import { SqlText } from "../components/sql-text.tsx";
import { counted } from "../data/format.ts";
import { sinceText } from "../data/when.ts";
import { heightOf, px } from "../layout/edit/metrics.ts";
import { TilePageProvider, usePage, type Page } from "../page.ts";
import { Problem } from "../states/problem.tsx";
import { codeOf, kindOf, stepsOf, type Step } from "./steps.ts";
import { useRuns, type Runs } from "./use-runs.ts";

type DataStep = Extract<Step, { kind: "data" }>;

/** When the step last ran, and how many rows it gave, or that its rows are out of date. */
function useStatus(name: string): { readonly text: string; readonly ran: boolean } {
  const { datasets, timezone } = usePage();
  const load = datasets.get(name);
  if (load?.state !== "loaded") {
    return { text: "", ran: true };
  }
  const { ran, current } = load.value;
  if (ran?.at === null || ran === undefined) {
    return { text: "Not run yet", ran: false };
  }
  const since = sinceText(ran.at, new Date(), timezone);
  const rows = counted(current.rows.length, "row");
  return {
    text: ran.changed ? `${rows}, ran ${since}. Changed since.` : `${rows}, ran ${since}`,
    ran: true,
  };
}

function RunStep({ name, runs }: { readonly name: string; readonly runs: Runs }): ReactNode {
  const { running, run } = runs;
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label={`Run ${name}`}
      title="Run this step, and any it reads that changed"
      disabled={running !== undefined}
      onClick={() => {
        run(name);
      }}
    >
      {running === name ? <LoaderCircleIcon className="motion-safe:animate-spin" /> : <PlayIcon />}
    </Button>
  );
}

function Code({ step }: { readonly step: DataStep }): ReactNode {
  const { text, sql } = codeOf(step.dataset);
  return (
    <pre className="max-h-96 overflow-auto rounded-control bg-sunken px-4 py-3 font-mono text-caption leading-relaxed">
      <code>{sql ? <SqlText sql={text} /> : text}</code>
    </pre>
  );
}

/** One component at its own height, under its title. The step's card is its frame. */
function Shown({ component }: { readonly component: Component }): ReactNode {
  const { title, at } = component;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {title === undefined ? null : (
        <h3 className="text-body font-medium wrap-anywhere text-fg-2">{title}</h3>
      )}
      <div style={{ height: px(heightOf(at?.h ?? 16)) }}>
        <ComponentView component={component} />
      </div>
    </div>
  );
}

function StepCard({ step }: { readonly step: DataStep }): ReactNode {
  const { name, dataset, components } = step;
  const [open, setOpen] = useState(true);
  const status = useStatus(name);
  const runs = useRuns();
  const problem = runs?.problem?.step === name ? runs.problem.text : undefined;
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <section aria-label={name} className={`flex min-w-0 flex-col gap-3 p-4 ${CARD}`}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label">
        <button
          type="button"
          aria-expanded={open}
          title={open ? "Hide what it runs" : "Show what it runs"}
          onClick={() => {
            setOpen(!open);
          }}
          className="flex min-w-0 items-center gap-1.5 rounded-control hover:text-foreground"
        >
          <Chevron aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          <span className="truncate font-mono font-medium">{name}</span>
        </button>
        <span className="text-fg-2">{kindOf(dataset)}</span>
        <span className="ml-auto text-caption text-fg-2">{status.text}</span>
        {runs === undefined ? null : <RunStep name={name} runs={runs} />}
      </header>
      {open ? <Code step={step} /> : null}
      <Problem text={problem} className="whitespace-pre-wrap" />
      {status.ran
        ? components.map((component) => <Shown key={component.id} component={component} />)
        : null}
    </section>
  );
}

type Datasets = Page["datasets"];

/** The rows as they were, for the datasets being read again. */
const withLast = (now: Datasets, last: Datasets): Datasets =>
  new Map(
    [...now].map(([name, load]) => [
      name,
      load.state === "loading" ? (last.get(name) ?? load) : load,
    ]),
  );

/** After a run the page reads every step again. Each shows what it had until its answer comes. */
function useLastRows(datasets: Datasets): Datasets {
  const [seen, setSeen] = useState(datasets);
  const [shown, setShown] = useState(datasets);
  if (seen !== datasets) {
    setSeen(datasets);
    setShown(withLast(datasets, shown));
  }
  return shown;
}

function Text({ component }: { readonly component: Component }): ReactNode {
  return component.type === "markdown" ? (
    <div className="flex min-w-0 flex-col gap-2">
      {component.title === undefined ? null : (
        <h2 className="text-title font-semibold tracking-tight">{component.title}</h2>
      )}
      <MarkdownText text={component.text} className="text-lead leading-7" />
    </div>
  ) : (
    <ComponentView component={component} />
  );
}

export function StepList(): ReactNode {
  const page = usePage("app");
  const datasets = useLastRows(page.datasets);
  const steps = useMemo(() => stepsOf(page.app), [page.app]);
  const framed = useMemo(() => ({ ...page, datasets, embedded: true }), [page, datasets]);
  const runs = useRuns();
  const stopped = runs?.problem?.step === undefined ? runs?.problem?.text : undefined;
  return (
    <TilePageProvider value={framed}>
      <SharedScalesProvider>
        <DrawnProvider>
          <div className="flex min-w-0 flex-col gap-5">
            <p className="text-label text-fg-2">
              Steps run only when you run them, and only you see what they return. Numbers from
              warehouse tables and Python aren’t checked like your metrics.
            </p>
            <Problem text={stopped} />
            {steps.map((step) =>
              step.kind === "text" ? (
                <Text key={step.component.id} component={step.component} />
              ) : (
                <StepCard key={step.name} step={step} />
              ),
            )}
          </div>
        </DrawnProvider>
      </SharedScalesProvider>
    </TilePageProvider>
  );
}
