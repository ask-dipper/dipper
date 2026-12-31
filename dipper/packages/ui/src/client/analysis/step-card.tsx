// One step of a notebook (concept/notebooks.md): what it runs, when it last ran for this person,
// and the components that show its rows. The person changes each in place.
import {
  boundOf,
  HIDDEN,
  HIDDEN_CODE,
  isDerived,
  isPython,
  readsDataset,
  type Component,
} from "@dipper/core/browser";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { CARD } from "../components/card-style.ts";
import { ROW_HEIGHT } from "../components/data-table.tsx";
import { CardMenu } from "../components/edit/menu.tsx";
import { useReportDrawn } from "../data/ready.tsx";
import { usePageChat } from "../page-chat.ts";
import { TileRestricted } from "../states/tile-states.tsx";
import { ComponentView } from "../components/kinds/component.tsx";
import { Segmented, TOGGLE } from "../components/segmented.tsx";
import { counted } from "../data/format.ts";
import { loadedValue, useDataset } from "../components/dataset.ts";
import { sinceText } from "../data/when.ts";
import { heightOf, px } from "../layout/edit/metrics.ts";
import { usePage } from "../page.ts";
import { Problem } from "../states/problem.tsx";
import { CodeBox, CodeText } from "./code-box.tsx";
import {
  drawnAs,
  hasCode,
  namesAbove,
  removeStep,
  setCode,
  SHAPES,
  showAs,
  toggleRead,
  toggleShared,
  type Shape,
} from "./step-edits.ts";
import { codeOf, isAdded, kindOf, reuseOf, type Step } from "./steps.ts";
import { useRuns, type Runs } from "./use-runs.ts";
import { useWording } from "../wording/level.tsx";
import { ANALYSIS } from "../wording/analysis.ts";

type DataStep = Extract<Step, { kind: "data" }>;

interface StepProps {
  readonly step: DataStep;
  readonly runs: Runs | undefined;
}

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

/** The steps above that Python gets as tables, each a button that gives it one or takes it away. */
function Reads({ step, runs }: { readonly step: DataStep; readonly runs: Runs }): ReactNode {
  const say = useWording(ANALYSIS);
  const { app } = usePage();
  const { name, dataset } = step;
  if (!isDerived(dataset) || !isPython(dataset) || dataset.source !== "python") {
    return null;
  }
  const read = new Map(Object.entries(dataset.tables).map(([alias, source]) => [source, alias]));
  return (
    <div role="group" aria-label={`What ${name} reads`} className="flex flex-wrap gap-1">
      <span className="self-center pr-1 text-caption text-fg-2">Reads</span>
      {namesAbove(app.datasets ?? {}, name).map((above) => {
        const op = toggleRead(name, dataset, above);
        const alias = read.get(above);
        return (
          <button
            key={above}
            type="button"
            aria-pressed={alias !== undefined}
            disabled={op === undefined}
            title={op === undefined ? say("needsStep") : undefined}
            className={`${TOGGLE} font-mono text-caption`}
            onClick={() => {
              if (op !== undefined) {
                void runs.edit(op);
              }
            }}
          >
            {alias === undefined || alias === above ? above : `${above} as ${alias}`}
          </button>
        );
      })}
    </div>
  );
}

/** The step's columns, each a button that shows it to the people the notebook is shared with. */
function Shares({ step, runs }: { readonly step: DataStep; readonly runs: Runs }): ReactNode {
  const { name, dataset } = step;
  const columns = loadedValue(useDataset(name))?.columns ?? [];
  if (!isDerived(dataset) || columns.length === 0) {
    return null;
  }
  return (
    <div role="group" aria-label={`Columns of ${name} others see`} className="flex flex-wrap gap-1">
      <span
        className="self-center pr-1 text-caption text-fg-2"
        title="Once this is published. The rest show [hidden]."
      >
        Others see
      </span>
      {columns.map((column) => (
        <button
          key={column.name}
          type="button"
          aria-pressed={dataset.shared?.includes(column.name) === true}
          className={`${TOGGLE} font-mono text-caption`}
          onClick={() => {
            const op = toggleShared(name, dataset, column.name);
            if (op !== undefined) {
              void runs.edit(op);
            }
          }}
        >
          {column.name}
        </button>
      ))}
    </div>
  );
}

function Code({ step, runs }: StepProps): ReactNode {
  const { name, dataset } = step;
  const { text, sql } = codeOf(dataset);
  const [failed, setFailed] = useState(false);
  if (runs === undefined || !hasCode(dataset)) {
    return (
      <pre className="max-h-96 overflow-auto rounded-control bg-sunken px-4 py-3 font-mono text-caption leading-relaxed">
        <CodeText text={text} sql={sql} />
      </pre>
    );
  }
  return (
    <>
      <CodeBox
        name={name}
        text={text}
        sql={sql}
        keep={async (typed) => {
          const kept = await runs.edit(setCode(name, dataset, typed));
          setFailed(!kept);
          return kept;
        }}
        run={() => {
          runs.run(name);
        }}
      />
      <Reads step={step} runs={runs} />
      <Problem text={failed ? runs.refused : undefined} />
    </>
  );
}

const SHAPE_LABEL: Record<Shape, string> = {
  table: "Table",
  bar: "Bars",
  line: "Line",
  kpi: "Number",
};

/** How the step's rows are drawn, while one component shows them. The agent makes anything else. */
function ShowAs({ step, steps, runs }: StepProps & { readonly steps: readonly Step[] }): ReactNode {
  const [shown, ...more] = step.components;
  const result = loadedValue(useDataset(step.name));
  if (runs === undefined || shown === undefined || more.length > 0 || result === undefined) {
    return null;
  }
  const { columns } = result;
  const value = SHAPES.find((shape) => shape === shown.type);
  return value === undefined || columns.length === 0 ? null : (
    <div className="self-start">
      <Segmented
        look="view"
        label={`Show ${step.name} as`}
        value={value}
        choices={SHAPES.map((shape) => ({
          value: shape,
          label: SHAPE_LABEL[shape],
          off:
            drawnAs(shape, step.name, columns) === undefined
              ? "This step has no number to draw"
              : undefined,
        }))}
        onChange={(shape) => {
          const next = drawnAs(shape, step.name, columns);
          if (next !== undefined && shape !== value) {
            void runs.edit(showAs(next, steps, step));
          }
        }}
      />
    </div>
  );
}

/** Under a table's rows: the Custom calculation label, and room for a bar to scroll a wide one. */
const UNDER_ROWS = 48;

/** The component's height on the page, or less for a table whose few rows wouldn't fill it. */
function useHeight({ type, at }: Component, step: string): number {
  const rows = loadedValue(useDataset(step))?.current.rows.length;
  const height = heightOf(at?.h ?? 16);
  return type !== "table" || rows === undefined
    ? height
    : Math.min(height, (rows + 1) * (ROW_HEIGHT + 1) + UNDER_ROWS);
}

/** Whether a chart or a number draws a column kept from the person, and so would look like none. */
function useHidden(component: Component, step: string): boolean {
  const result = loadedValue(useDataset(step));
  if (result === undefined || component.type === "table" || !readsDataset(component)) {
    return false;
  }
  const shown = boundOf(component).shown(result.columns);
  return result.current.rows.some((row) => shown.some((name) => row[name] === HIDDEN));
}

/** In place of a component the person can't be shown. */
function Hidden({ id }: { readonly id: string }): ReactNode {
  useReportDrawn(id, true);
  return <TileRestricted />;
}

/** One component at its own height, under its title. The step's card is its frame. */
function Shown({
  component,
  step,
}: {
  readonly component: Component;
  readonly step: string;
}): ReactNode {
  const { id, title } = component;
  const height = useHeight(component, step);
  const { fileRows } = usePage();
  // A file can't scroll, so a table there is as tall as its rows.
  const grows = fileRows !== undefined && component.type === "table";
  const hidden = useHidden(component, step);
  const drawn = (
    <div className="flex min-w-0 flex-col gap-2">
      {title === undefined ? null : (
        <h3 className="text-body font-medium wrap-anywhere text-fg-2">{title}</h3>
      )}
      <div style={grows ? undefined : { height: px(height) }}>
        {hidden ? <Hidden id={id} /> : <ComponentView component={component} />}
      </div>
    </div>
  );
  // The table the page adds isn't in the file, so it has nothing to edit.
  return isAdded(component) ? (
    drawn
  ) : (
    <div className="relative min-w-0">
      <CardMenu id={id} title={title ?? component.type}>
        {drawn}
      </CardMenu>
    </div>
  );
}

/** Shown on a step while it is pointed at or holds the keyboard, and always on a touch screen. */
const ON_HOVER =
  "transition-opacity group-hover/header:opacity-100 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0";

/** Asks the agent to make the step into something other work can use (concept/notebooks.md#reusing-a-step). */
function Reuse({ step }: { readonly step: DataStep }): ReactNode {
  const say = useWording(ANALYSIS);
  const ask = usePageChat()?.ask;
  const reuse = reuseOf(step, say);
  return ask === undefined || reuse === undefined ? null : (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      title="Dipper drafts it and shows you its numbers beside this step’s before anything is published."
      className={ON_HOVER}
      onClick={() => {
        ask({ text: reuse.request });
      }}
    >
      {reuse.label}
    </Button>
  );
}

interface HeaderProps extends StepProps {
  /** Whether the step shows what it runs. Undefined for someone who may not see that. */
  readonly open: boolean | undefined;
  readonly onOpen: () => void;
}

function Header({ step, runs, open, onOpen }: HeaderProps): ReactNode {
  const say = useWording(ANALYSIS);
  const { name, dataset } = step;
  const status = useStatus(name);
  const Chevron = open === true ? ChevronDownIcon : ChevronRightIcon;
  const label = <span className="truncate font-mono font-medium">{name}</span>;
  return (
    <header className="group/header flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label">
      {open === undefined ? (
        label
      ) : (
        <button
          type="button"
          aria-expanded={open}
          title={open ? "Hide what it runs" : "Show what it runs"}
          onClick={onOpen}
          className="flex min-w-0 items-center gap-1.5 rounded-control hover:text-foreground"
        >
          <Chevron aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
          {label}
        </button>
      )}
      <span className="text-fg-2">{kindOf(dataset, say)}</span>
      {/* Before the status, so there is no gap beside it while they are out of sight. */}
      <div className="ml-auto flex items-center">
        {runs === undefined ? null : (
          <>
            <Reuse step={step} />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove ${name}`}
              title="Remove this step. Undo puts it back."
              className={ON_HOVER}
              onClick={() => void runs.edit(removeStep(step))}
            >
              <Trash2Icon />
            </Button>
          </>
        )}
      </div>
      <span className="text-caption text-fg-2">{status.text}</span>
      {runs === undefined ? null : <RunStep name={name} runs={runs} />}
    </header>
  );
}

interface StepCardProps {
  readonly step: DataStep;
  /** Every step on the page, among which this one keeps its place. */
  readonly steps: readonly Step[];
}

export function StepCard({ step, steps }: StepCardProps): ReactNode {
  const { name, components } = step;
  const [unfolded, setOpen] = useState(true);
  const { ran } = useStatus(name);
  const runs = useRuns();
  const open = codeOf(step.dataset).text === HIDDEN_CODE ? undefined : unfolded;
  return (
    <section aria-label={name} className={`flex min-w-0 flex-col gap-3 p-4 ${CARD}`}>
      <Header
        step={step}
        runs={runs}
        open={open}
        onOpen={() => {
          setOpen(!unfolded);
        }}
      />
      {open === true ? <Code step={step} runs={runs} /> : null}
      <Problem
        text={runs?.problem?.step === name ? runs.problem.text : undefined}
        className="whitespace-pre-wrap"
      />
      {ran ? (
        <>
          <ShowAs step={step} steps={steps} runs={runs} />
          {components.map((component) => (
            <Shown key={component.id} component={component} step={name} />
          ))}
          {runs === undefined ? null : <Shares step={step} runs={runs} />}
        </>
      ) : null}
    </section>
  );
}
