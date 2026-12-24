// Hover stays with Bklit. Click or use the keyboard to pin a bucket, then explicitly choose
// what to ask, and of which series when several have values there. Nothing is sent until the
// person sends their question in chat.
import { COMPARISON } from "@dipper/core/browser";
import type { BarSelection } from "@dipper/agent/browser";
import {
  ChartTooltip,
  nearestIndex,
  TooltipContent,
  useChart,
  useChartStable,
  type LineConfig,
  type TooltipRow,
} from "@dipper/charts";
import type { AskAboutSelection } from "../page-chat.ts";
import { AskActions } from "./ask-actions.tsx";
import { XIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Popover, PopoverAnchor, PopoverContent } from "../../vendor/shadcn/popover.tsx";

interface Props {
  readonly choose: AskAboutSelection;
  readonly selectionFor: (index: number, key: string) => BarSelection | undefined;
  readonly count: number;
  readonly children: ReactNode;
}
interface Actions {
  readonly choose: Props["choose"];
  readonly selectionFor: Props["selectionFor"];
  readonly index: number | undefined;
  /** The series to ask about, by key. It stays as the arrow keys move between dates. */
  readonly series: string | undefined;
  readonly pin: (index: number | undefined, series?: string) => void;
  readonly restore: () => void;
}
const Context = createContext<Actions | undefined>(undefined);

function nextIndex(key: string, index: number | undefined, count: number) {
  switch (key) {
    case "ArrowLeft":
      return Math.max(0, (index ?? count) - 1);
    case "ArrowRight":
      return Math.min(count - 1, (index ?? -1) + 1);
    case "Home":
    case "Enter":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

export function AskAboutPoint({ selectionFor, choose, count, children }: Props): ReactNode {
  const group = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<{
    index: number;
    series: string | undefined;
    source: Props["selectionFor"];
  }>();
  // Never carry the index into another result or filter selection.
  const index = picked?.source === selectionFor ? picked.index : undefined;
  const series = index === undefined ? undefined : picked?.series;
  const pin = (next: number | undefined, key = series) => {
    setPicked(next === undefined ? undefined : { index: next, series: key, source: selectionFor });
  };
  const restore = useCallback(() => {
    group.current?.focus({ preventScroll: true });
  }, []);
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.target !== event.currentTarget &&
      !(event.key.startsWith("Arrow") && index !== undefined)
    ) {
      return;
    }
    const next = nextIndex(event.key, index, count);
    if (next !== undefined) {
      event.preventDefault();
      pin(next);
    }
  }
  return (
    <div
      ref={group}
      role="group"
      tabIndex={0}
      aria-label="Line chart. Use left and right arrows to inspect dates, then choose what to ask."
      className="h-full rounded-control focus-visible:outline-2 focus-visible:outline-ring"
      onKeyDown={navigate}
    >
      <Context.Provider value={{ selectionFor, choose, index, series, pin, restore }}>
        {children}
      </Context.Provider>
    </div>
  );
}

type Tooltip = ComponentProps<typeof ChartTooltip> & {
  /** What else a selected date shows, such as the events on it and close by. */
  readonly at?: ((index: number) => ReactNode) | undefined;
};
export function PointTooltip(props: Tooltip): ReactNode {
  const actions = useContext(Context);
  return actions === undefined ? (
    <ChartTooltip {...props} />
  ) : (
    <PointLayer actions={actions} tooltip={props} />
  );
}

function Hint({ actions }: { readonly actions: Actions }) {
  const chart = useChart();
  const { tooltipData, lines } = chart;
  if (
    !tooltipData ||
    !lines.some((line) => mark(chart, line, tooltipData.index, actions, undefined) !== undefined)
  ) {
    return null;
  }
  return (
    <span className="text-chart-caption text-chart-tooltip-muted">
      Select a point to ask Dipper
    </span>
  );
}

type Chart = ReturnType<typeof useChartStable>;
function mark(
  chart: Chart,
  line: LineConfig,
  index: number,
  actions: Actions,
  detail: TooltipRow | undefined,
) {
  const selection = actions.selectionFor(index, line.dataKey);
  if (selection?.point === undefined) {
    return undefined;
  }
  const scale = chart.yScales[String(line.yAxisId ?? "left")] ?? chart.yScale;
  const y = scale(selection.point.value);
  if (y < 0 || y > chart.innerHeight) {
    return undefined;
  }
  const date =
    chart.data[index]?.[line.dataKey.endsWith(COMPARISON) ? `label${COMPARISON}` : "label"];
  return {
    selection,
    y,
    color: line.stroke,
    key: line.dataKey,
    detail,
    title: typeof date === "string" ? date : undefined,
  };
}
type Mark = NonNullable<ReturnType<typeof mark>>;

/** The series whose value on the row is nearest the pointer, to ask about first. */
function nearestSeries(
  chart: Chart,
  index: number,
  actions: Actions,
  at: number,
): string | undefined {
  return chart.lines
    .map((line) => mark(chart, line, index, actions, undefined))
    .filter((m) => m !== undefined)
    .toSorted((a, b) => Math.abs(a.y - at) - Math.abs(b.y - at))[0]?.key;
}

function PointLayer({
  actions,
  tooltip,
}: {
  readonly actions: Actions;
  readonly tooltip: Tooltip;
}) {
  const chart = useChartStable();
  const { index, pin } = actions;
  const row = index === undefined ? undefined : chart.data[index];
  const details = row === undefined ? [] : tooltip.rows(row);
  const marks =
    index === undefined
      ? []
      : chart.lines
          .map((line, i) => mark(chart, line, index, actions, details[i]))
          .filter((m) => m !== undefined);
  const first = marks[0];
  const { restore } = actions;
  useEffect(() => {
    if (index !== undefined && first === undefined) {
      restore();
    }
  }, [index, first, restore]);
  return (
    <>
      <rect
        data-point-action=""
        width={chart.innerWidth}
        height={chart.innerHeight}
        fill="transparent"
        className="cursor-pointer"
        onClick={(event) => {
          const plot = event.currentTarget.getBoundingClientRect();
          // The chart may be zoomed, as in a window on Home.
          const scale = plot.width > 0 ? plot.width / chart.innerWidth : 1;
          const next = nearestIndex(chart.x, chart.data, (event.clientX - plot.left) / scale);
          const at = (event.clientY - plot.top) / scale;
          pin(next === index ? undefined : next, nearestSeries(chart, next, actions, at));
        }}
      />
      {first === undefined || row === undefined ? (
        <ChartTooltip {...tooltip}>
          {tooltip.children}
          <Hint actions={actions} />
        </ChartTooltip>
      ) : (
        <Pinned actions={actions} x={chart.x.at(row)} marks={marks} first={first}>
          {index === undefined ? null : tooltip.at?.(index)}
        </Pinned>
      )}
    </>
  );
}

interface Marks {
  readonly marks: Mark[];
  readonly x: number;
  readonly first: Mark;
}
function PinMarks({ x, marks, first }: Marks) {
  const { innerHeight } = useChartStable();
  return (
    <>
      <line x1={x} x2={x} y2={innerHeight} className="pointer-events-none stroke-line-strong" />
      {marks.slice(1).map((m) => (
        <circle
          key={m.key}
          cx={x}
          cy={m.y}
          r={5}
          fill={m.color}
          className="pointer-events-none stroke-card stroke-2"
        />
      ))}
      <PopoverAnchor asChild>
        <circle
          cx={x}
          cy={first.y}
          r={5}
          fill={first.color}
          className="pointer-events-none stroke-card stroke-2"
        />
      </PopoverAnchor>
    </>
  );
}

/** The series with a value on the selected date, one of which the question is about. */
function SeriesChoice({
  marks,
  chosen,
  actions,
}: {
  readonly marks: readonly Mark[];
  readonly chosen: Mark;
  readonly actions: Actions;
}) {
  return (
    <div role="group" aria-label="Ask about" className="max-h-48 overflow-y-auto p-1">
      {marks.map(({ key, color, selection }) => (
        <Button
          key={key}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={key === chosen.key}
          className="h-auto w-full justify-start py-1.5 text-left whitespace-normal text-fg-2 aria-pressed:bg-selected aria-pressed:text-foreground"
          onClick={() => {
            actions.pin(actions.index, key);
          }}
        >
          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
          {selection.label}
        </Button>
      ))}
    </div>
  );
}

function Choices({
  marks,
  first,
  actions,
  close,
  children,
}: {
  readonly marks: readonly Mark[];
  readonly first: Mark;
  readonly actions: Actions;
  readonly close: () => void;
  readonly children: ReactNode;
}) {
  const chosen = marks.find(({ key }) => key === actions.series) ?? first;
  return (
    <div className="flex items-start gap-1 p-1">
      <div className="min-w-0 flex-1">
        {marks.length > 1 ? (
          <SeriesChoice marks={marks} chosen={chosen} actions={actions} />
        ) : chosen.detail === undefined ? null : (
          <TooltipContent title={chosen.title} rows={[chosen.detail]} />
        )}
        <div className="px-3 pb-2 empty:hidden">{children}</div>
        <AskActions
          selection={chosen.selection}
          choose={(...asked) => {
            close();
            actions.choose(...asked);
          }}
        />
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss selection"
        onClick={() => {
          close();
          actions.restore();
        }}
      >
        <XIcon className="size-4" />
      </Button>
    </div>
  );
}

function Pinned({
  actions,
  x,
  marks,
  first,
  children,
}: Marks & { readonly actions: Actions; readonly children: ReactNode }) {
  const { containerRef, setTooltipData } = useChartStable();
  const close = () => {
    setTooltipData(null);
    actions.pin(undefined);
  };
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <PinMarks x={x} marks={marks} first={first} />
      <PopoverContent
        side="right"
        onMouseMove={(event) => {
          event.stopPropagation();
        }}
        onTouchStart={(event) => {
          event.stopPropagation();
        }}
        onTouchMove={(event) => {
          event.stopPropagation();
        }}
        collisionPadding={8}
        aria-label={first.selection.label}
        className="w-auto max-w-[min(24rem,90vw)] overflow-y-auto bg-chart-tooltip-background p-0 text-chart-tooltip-foreground shadow-chart-tooltip max-h-[var(--radix-popover-content-available-height)]"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
        }}
        onEscapeKeyDown={actions.restore}
        onInteractOutside={(event) => {
          const target = event.detail.originalEvent.target;
          if (
            target instanceof SVGElement &&
            target.hasAttribute("data-point-action") &&
            containerRef.current?.contains(target) === true
          ) {
            event.preventDefault();
          }
        }}
      >
        <Choices marks={marks} first={first} actions={actions} close={close}>
          {children}
        </Choices>
      </PopoverContent>
    </Popover>
  );
}
