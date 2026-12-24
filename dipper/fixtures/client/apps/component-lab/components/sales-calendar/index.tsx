import { useRef, useState, type KeyboardEvent } from "react";
import { setInput, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState, Tooltip } from "@dipper/kit";
import { differenceInCalendarWeeks, format as writeDate, getDay, parseISO } from "date-fns";

/** Room for the weekdays on the left and the months on top. */
const LEFT = 32;
const TOP = 20;
/** How many days each arrow key moves. A column is a week. */
const MOVES: Readonly<Record<string, number>> = {
  ArrowUp: -1,
  ArrowDown: 1,
  ArrowLeft: -7,
  ArrowRight: 7,
};

/** The day the dates are set to, when they are one day. */
function oneDay(range: unknown): string | undefined {
  if (typeof range !== "object" || range === null) return undefined;
  if (!("operator" in range) || range.operator !== "on" || !("date" in range)) return undefined;
  return typeof range.date === "string" ? range.date : undefined;
}

export default function SalesCalendar({ data, format, inputs, defaults, size }: ComponentProps) {
  const svg = useRef<SVGSVGElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; i: number }>();
  const [current, setCurrent] = useState<number>();
  const [before, setBefore] = useState<unknown>();
  const [problem, setProblem] = useState("");
  const chosen = oneDay(inputs["range"]);
  const revenue = data?.columns.find((column) => column.name === "sales.net_revenue");
  const days = (data?.rows ?? []).flatMap((row) => {
    const day = row["sales.happened_at.day"];
    if (typeof day !== "string") return [];
    const value = Number(row["sales.net_revenue"] ?? 0);
    return [{ day: day.slice(0, 10), date: parseISO(day.slice(0, 10)), value }];
  });
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) return <EmptyState />;

  const weeks = differenceInCalendarWeeks(last.date, first.date) + 1;
  const wide = Math.max(8, (size.width - LEFT) / weeks);
  const tall = Math.max(8, (size.height - TOP - 28) / 7);
  // Shade by rank, so one sale day doesn't wash out the rest.
  const sorted = days.map(({ value }) => value).toSorted((a, b) => a - b);
  const shade = (value: number) =>
    12 + 88 * (sorted.indexOf(value) / Math.max(1, sorted.length - 1));

  const choose = (day: string) => {
    if (chosen === undefined) setBefore(inputs["range"]);
    const next =
      chosen === day ? (before ?? defaults["range"] ?? null) : { operator: "on", date: day };
    setInput("range", next).then(
      () => setProblem(""),
      (error) => setProblem(error.message),
    );
  };
  // One Tab stop for the whole calendar, and the arrow keys move between its days.
  const stop = Math.min(current ?? days.length - 1, days.length - 1);
  const press = (event: KeyboardEvent, i: number) => {
    const move = MOVES[event.key];
    const day = days[i];
    if (move !== undefined) {
      const next = Math.min(days.length - 1, Math.max(0, i + move));
      svg.current?.querySelectorAll<SVGRectElement>("[data-day]")[next]?.focus();
    } else if ((event.key === "Enter" || event.key === " ") && day !== undefined) {
      choose(day.day);
    } else {
      return;
    }
    event.preventDefault();
  };
  const shown = tip === undefined ? undefined : days[tip.i];

  return (
    <div className="flex h-full flex-col justify-between text-xs text-fg-3">
      <svg
        ref={svg}
        width={LEFT + weeks * wide}
        height={TOP + 7 * tall}
        role="group"
        aria-label="Net revenue by day. Use the arrow keys to move."
      >
        {["Mon", "Wed", "Fri"].map((name, i) => (
          <text key={name} x={0} y={TOP + (i * 2 + 1.65) * tall} fill="currentColor">
            {name}
          </text>
        ))}
        {days.map(({ day, date, value }, i) => {
          const x = LEFT + differenceInCalendarWeeks(date, first.date) * wide;
          const y = TOP + getDay(date) * tall;
          return (
            <g key={day}>
              {date.getDate() === 1 ? (
                <text x={x} y={12} fill="currentColor">
                  {writeDate(date, "MMM")}
                </text>
              ) : null}
              <rect
                x={x + 1.5}
                y={y + 1.5}
                width={wide - 3}
                height={tall - 3}
                rx={3}
                data-day={day}
                role="button"
                tabIndex={i === stop ? 0 : -1}
                aria-label={`${writeDate(date, "MMM d")}, ${format(value, revenue)}`}
                aria-pressed={chosen === day}
                className="cursor-pointer outline-none focus-visible:stroke-[var(--theme-accent)]"
                fill={`color-mix(in oklab, var(--theme-good) ${shade(value)}%, var(--theme-card))`}
                stroke={chosen === day ? "var(--theme-text)" : "none"}
                strokeWidth={2}
                onPointerMove={(event) => setTip({ x: event.clientX, y: event.clientY, i })}
                onPointerLeave={() => setTip(undefined)}
                onFocus={(event) => {
                  setCurrent(i);
                  if (event.currentTarget.matches(":focus-visible"))
                    setTip({ x: x + wide, y: y + tall, i });
                }}
                onBlur={() => setTip(undefined)}
                onClick={() => choose(day)}
                onKeyDown={(event) => press(event, i)}
              />
            </g>
          );
        })}
      </svg>
      <p data-note>
        {problem !== ""
          ? problem
          : chosen === undefined
            ? "Click a day to see only that day."
            : `Showing ${writeDate(parseISO(chosen), "EEEE, MMM d")}. Click it again to go back.`}
      </p>
      {tip === undefined || shown === undefined ? null : (
        <Tooltip
          x={tip.x}
          y={tip.y}
          title={writeDate(shown.date, "EEE, MMM d")}
          rows={[{ label: "Net revenue", value: format(shown.value, revenue) }]}
        />
      )}
    </div>
  );
}
