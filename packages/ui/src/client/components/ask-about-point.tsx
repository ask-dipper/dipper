// Hover stays with Bklit. Click or use the keyboard to pin a bucket, then explicitly choose
// the series to attach. Nothing is sent until the person sends their question in chat.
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
import { COMPARISON } from "../data/series.ts";
import { MessageCircleIcon, XIcon } from "lucide-react";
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
import { Popover, PopoverAnchor, PopoverContent } from "../../vendor/shadcn/popover.tsx";

interface Props {
  readonly choose: (selection: BarSelection) => void;
  readonly selectionFor: (index: number, key: string) => BarSelection | undefined;
  readonly count: number;
  readonly children: ReactNode;
}
interface Actions {
  readonly choose: Props["choose"];
  readonly selectionFor: Props["selectionFor"];
  readonly index: number | undefined;
  readonly pin: (index: number | undefined) => void;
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
  const [picked, setPicked] = useState<{ index: number; source: Props["selectionFor"] }>();
  // Never carry the index into another result or filter selection.
  const index = picked?.source === selectionFor ? picked.index : undefined;
  const pin = (next: number | undefined) => {
    setPicked(next === undefined ? undefined : { index: next, source: selectionFor });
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
      aria-label="Line chart. Use left and right arrows to inspect dates, then choose a value to ask about."
      className="h-full rounded-control focus-visible:outline-2 focus-visible:outline-ring"
      onKeyDown={navigate}
    >
      <Context.Provider value={{ selectionFor, choose, index, pin, restore }}>
        {children}
      </Context.Provider>
    </div>
  );
}

type Tooltip = ComponentProps<typeof ChartTooltip>;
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
          const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
          const next = nearestIndex(chart.x, chart.data, offset);
          pin(next === index ? undefined : next);
        }}
      />
      {first === undefined || row === undefined ? (
        <ChartTooltip {...tooltip}>
          {tooltip.children}
          <Hint actions={actions} />
        </ChartTooltip>
      ) : (
        <Pinned actions={actions} x={chart.x.at(row)} marks={marks} first={first} />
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

function Choices({
  marks,
  actions,
  close,
}: {
  readonly marks: Mark[];
  readonly actions: Actions;
  readonly close: () => void;
}) {
  return (
    <div className="flex items-start gap-1 p-1">
      <div className="min-w-0">
        {marks.map(({ selection, key, color, detail, title }) => (
          <div key={key}>
            {marks.length === 1 && detail !== undefined ? (
              <TooltipContent title={title} rows={[detail]} />
            ) : null}
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-control px-3 py-2 text-left text-[13px] font-medium hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              onClick={() => {
                close();
                actions.choose(selection);
              }}
            >
              {marks.length === 1 ? (
                <>
                  <MessageCircleIcon className="size-4" />
                  Ask Dipper about this
                </>
              ) : (
                <>
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  Ask about {selection.label}
                </>
              )}
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        aria-label="Dismiss selection"
        className="rounded-control p-2 hover:bg-hover"
        onClick={() => {
          close();
          actions.restore();
        }}
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}

function Pinned({ actions, x, marks, first }: Marks & { readonly actions: Actions }) {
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
        <Choices marks={marks} actions={actions} close={close} />
      </PopoverContent>
    </Popover>
  );
}
