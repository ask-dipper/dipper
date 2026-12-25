import { ArrowRightIcon, MessageCircleIcon, PinIcon, XIcon } from "lucide-react";
import { MapViewport } from "./map-viewport.tsx";
import type { MetroQuestion } from "./metro-question.ts";
import { TooltipContent } from "@dipper/charts";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { ownSpace } from "../../data/on-screen.ts";
import { formatCount } from "../../data/format.ts";
import {
  statePaths,
  states,
  type Linked,
  type Metro,
  type Selection,
  type Metric,
  type scaleOf,
} from "./metro-data.ts";

export function StateOutlines(): ReactNode {
  return (
    <g className="fill-sunken stroke-line-strong" strokeWidth={1.3}>
      {statePaths.map((d) => (
        <path key={d} d={d} />
      ))}
    </g>
  );
}

type Scale = ReturnType<typeof scaleOf>;
function Legend({ scale: { colors, ticks } }: { scale: Scale }): ReactNode {
  return (
    <div className="flex items-start justify-center gap-3 px-1 text-caption text-fg-2 tabular-nums">
      <div className="w-full max-w-64">
        <div className="flex h-2 gap-px overflow-hidden rounded-chip">
          {colors.map((c) => (
            <div key={c} className="flex-1" style={{ background: c }} />
          ))}
        </div>
        <div className="mt-1 flex justify-evenly">
          {ticks.map((label) => (
            <span key={label} className="min-w-0 truncate">
              {label}
            </span>
          ))}
        </div>
      </div>
      <span className="flex shrink-0 items-center gap-1.5">
        <span className="size-2.5 rounded-chip border border-line-strong bg-sunken" />
        No data
      </span>
    </div>
  );
}

function placeCallout(box: HTMLDivElement, anchor: SVGPathElement, card: HTMLDivElement) {
  const bounds = ownSpace(box);
  const mark = anchor.getBoundingClientRect();
  const { x: left, y: top } = bounds.at({ clientX: mark.left, clientY: mark.top });
  const { x: right, y: bottom } = bounds.at({ clientX: mark.right, clientY: mark.bottom });
  const roomRight = bounds.width - right > card.offsetWidth + 12;
  const vertical = !roomRight && left < card.offsetWidth + 12;
  const x = vertical
    ? (left + right - card.offsetWidth) / 2
    : roomRight
      ? right + 10
      : left - card.offsetWidth - 10;
  const y = vertical
    ? top > card.offsetHeight + 10
      ? top - card.offsetHeight - 8
      : bottom + 8
    : (top + bottom - card.offsetHeight) / 2;
  card.style.left = `${String(Math.max(0, Math.min(bounds.width - card.offsetWidth, x)))}px`;
  card.style.top = `${String(Math.max(0, Math.min(bounds.height - card.offsetHeight, y)))}px`;
}

function Summary({
  metro,
  main,
  color,
  primary,
}: {
  metro: Metro;
  main: Metric;
  color: string;
  primary: Metric | undefined;
}): ReactNode {
  return (
    <div className="px-2.5 py-2 text-caption tabular-nums">
      <div className="font-semibold">{metro.name}</div>
      <div className="mt-1 flex items-center gap-2">
        <span className="size-2 rounded-chip" style={{ background: color }} />
        {main.write(metro)}
        <span className="text-chart-tooltip-muted">
          {main.key === "$index" && primary
            ? `${primary.write(metro)} ${primary.label}`
            : main.label}
        </span>
      </div>
    </div>
  );
}

function useAskFocus(clear: () => void) {
  const ref = useRef<HTMLButtonElement>(null);
  const origin = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const button = ref.current;
    if (button && button !== document.activeElement) {
      origin.current = document.activeElement;
      button.focus();
    }
  }, []);
  const close = () => {
    const target = origin.current;
    if (target instanceof HTMLElement || target instanceof SVGElement) {
      target.focus({ preventScroll: true });
    }
    clear();
  };
  return { ref, close };
}

// Reserve the action and close button's space even before pinning a compact callout.
const FOOTER =
  "flex min-w-56 items-center gap-1 border-t border-chart-tooltip-border p-1 pointer-coarse:min-w-60";
const ACTION =
  "inline-flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-label font-medium whitespace-nowrap pointer-coarse:h-10";

interface Actions {
  description: string;
  action: ReturnType<MetroQuestion> | undefined;
  drill: Linked["drill"];
  level: Linked["level"];
  clear: () => void;
  code: string;
}
function Dismiss({ level, close }: { level: Linked["level"]; close: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Close ${level}`}
      onClick={close}
      className="grid size-8 place-items-center rounded-md text-chart-tooltip-muted hover:bg-hover hover:text-chart-tooltip-foreground pointer-coarse:size-10"
    >
      <XIcon className="size-4" />
    </button>
  );
}
function AskMetro(props: Actions): ReactNode {
  const { action, clear, code, drill, level, description } = props;
  const { ref, close } = useAskFocus(clear);
  return (
    <div
      className={FOOTER}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
      onBlur={(event) => {
        // The original button owns the second click. Clearing on its focus would re-pin it.
        if (
          !event.currentTarget.contains(event.relatedTarget) &&
          event.relatedTarget?.getAttribute("data-metro") !== code
        ) {
          clear();
        }
      }}
    >
      <div className="flex flex-1 flex-col">
        {drill && (
          <button
            type="button"
            ref={ref}
            className={`${ACTION} hover:bg-hover focus-visible:bg-hover`}
            aria-describedby={description}
            onClick={() => {
              drill(code);
            }}
          >
            <ArrowRightIcon className="size-4" /> View counties
          </button>
        )}
        {action && (
          <button
            type="button"
            ref={drill ? undefined : ref}
            aria-describedby={description}
            onClick={() => {
              clear();
              action.ask();
            }}
            className={`${ACTION} hover:bg-hover focus-visible:bg-hover`}
          >
            <MessageCircleIcon className="size-4" />
            Ask Dipper about this
          </button>
        )}
      </div>
      <Dismiss level={level} close={close} />
    </div>
  );
}

function useCalloutPosition(code: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    const box = card?.parentElement;
    const anchor = box?.querySelector<SVGPathElement>(`path[data-metro="${code}"]`);
    if (!(box instanceof HTMLDivElement) || !anchor || !card) {
      return;
    }
    const fit = () => {
      card.dataset["compact"] = String(box.clientHeight < 260 || box.clientWidth < 510);
      placeCallout(box, anchor, card);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    observer.observe(card);
    return () => {
      observer.disconnect();
    };
  }, [code]);

  return ref;
}

function comparisonRows(
  metro: Metro,
  { main, fields, fill, metros, level }: Linked,
  action: ReturnType<MetroQuestion> | undefined,
) {
  const benchmark =
    action && metros.length > 1
      ? {
          label: `${formatCount(metros.length)}-${level} average`,
          value: action.average,
          color: "transparent",
        }
      : undefined;
  const muted = "var(--theme-border-strong)";
  const rows = fields.map((k) => ({
    label: k.label,
    value: k.write(metro),
    color: k.key === main.key ? fill(metro) : muted,
  }));
  if (benchmark) {
    rows.splice(1, 0, benchmark);
  }
  if (metro.population !== undefined) {
    rows.push({ label: "Residents", value: formatCount(metro.population), color: muted });
  }

  return { benchmark, rows };
}

function PinHint({ drill, ask }: { drill: boolean; ask: boolean }) {
  return (
    <div className={FOOTER}>
      <div className="flex flex-col">
        {drill && ask && (
          <span className={`${ACTION} text-chart-tooltip-muted`}>
            <ArrowRightIcon className="size-4" />
            View counties
          </span>
        )}
        <span className={`${ACTION} text-chart-tooltip-muted`}>
          <PinIcon className="size-4" />
          Select to keep open
        </span>
      </div>
    </div>
  );
}

function Callout({
  metro,
  link,
  question,
}: {
  metro: Metro;
  link: Linked;
  question: MetroQuestion | undefined;
}): ReactNode {
  const ref = useCalloutPosition(metro.code);
  const description = useId();
  const action = question?.(metro, link);
  const interactive = Boolean(action ?? link.drill);
  const pinned = interactive && link.pinned === metro.code;
  const { main, fields, fill } = link;
  const { benchmark, rows } = comparisonRows(metro, link, action);
  return (
    <div
      role={pinned ? "group" : "tooltip"}
      aria-label={pinned ? metro.name : undefined}
      ref={ref}
      className={`${pinned ? "" : "pointer-events-none"} group/callout absolute z-10 max-w-full overflow-hidden rounded-md border border-chart-tooltip-border bg-chart-tooltip-background text-chart-tooltip-foreground shadow-pop`}
    >
      <div id={description}>
        <div className="hidden group-data-[compact=true]/callout:block">
          <Summary metro={metro} main={main} color={fill(metro)} primary={fields[1]} />
          {benchmark && (
            <div className="flex items-center justify-between gap-3 px-2.5 pb-2 text-caption text-chart-tooltip-muted">
              {benchmark.label} <span className="tabular-nums">{benchmark.value}</span>
            </div>
          )}
        </div>
        <div className="w-64 text-pretty group-data-[compact=true]/callout:hidden">
          <TooltipContent title={metro.full} rows={rows} />
        </div>
      </div>
      {interactive &&
        (pinned ? (
          <AskMetro
            key={metro.code}
            action={action}
            drill={link.drill}
            level={link.level}
            clear={link.clear}
            code={metro.code}
            description={description}
          />
        ) : (
          <PinHint drill={Boolean(link.drill)} ask={Boolean(action)} />
        ))}
    </div>
  );
}

function Region({ m, link }: { m: Metro; link: Linked }): ReactNode {
  const { main, show, fill, pin, pinned } = link;
  const hit: Selection = { code: m.code, source: "map" };
  return (
    <path
      data-metro={m.code}
      d={m.path}
      transform={m.transform}
      fill={fill(m)}
      stroke="var(--theme-card)"
      strokeWidth={m.transform === undefined ? 1 : 1.8}
      tabIndex={0}
      role="button"
      aria-label={`${m.full}, ${main.label} ${main.write(m)}`}
      aria-pressed={pinned === m.code}
      className="cursor-pointer focus:outline-none focus-visible:stroke-current focus-visible:stroke-2"
      onPointerEnter={() => {
        show(hit);
      }}
      onPointerLeave={() => {
        show(undefined);
      }}
      onFocus={() => {
        show(hit);
      }}
      onBlur={() => {
        show(undefined);
      }}
      onClick={() => {
        pin(hit);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pin(hit);
        }
      }}
    />
  );
}

function Outlines({ state, artwork }: Pick<Linked, "state" | "artwork">) {
  if (state === undefined) {
    return <StateOutlines />;
  }
  const fips = states.get(state)?.fips;
  return (
    <g className="fill-sunken stroke-line-strong" strokeWidth={1.3}>
      {[...artwork].map(([code, m]) =>
        code.slice(0, 2) === fips ? <path key={code} d={m.path} /> : null,
      )}
    </g>
  );
}

export function MetroPlot({
  toolbar,
  link,
  scale,
  question,
}: {
  toolbar: HTMLDivElement | null;
  link: Linked;
  scale: Scale;
  question: MetroQuestion | undefined;
}): ReactNode {
  const chosen = link.metros.find((m) => m.code === link.active?.code);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="relative min-h-0 flex-1">
        <MapViewport toolbar={toolbar} title={link.main.title} clear={link.clear}>
          <Outlines state={link.state} artwork={link.artwork} />
          {link.metros.map((m) => (
            <Region key={m.code} m={m} link={link} />
          ))}
          {chosen && (
            <path
              d={chosen.path}
              transform={chosen.transform}
              pointerEvents="none"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.6}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          )}
        </MapViewport>
        {chosen && <Callout metro={chosen} link={link} question={question} />}
      </div>
      <Legend scale={scale} />
    </div>
  );
}
