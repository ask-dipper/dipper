import { useState } from "react";
import { setInput, type ComponentProps } from "@dipper/component-sdk";
import { EmptyState, Tooltip } from "@dipper/kit";
import { differenceInCalendarWeeks, format as writeDate, getDay, parseISO } from "date-fns";

export default function SalesCalendar({ data, format, inputs, size }: ComponentProps) {
  const [hover, setHover] = useState<{ x: number; y: number; i: number }>();
  const [before, setBefore] = useState<unknown>(null);
  const range = inputs["range"];
  const chosen =
    typeof range === "object" && range !== null && "date" in range && typeof range.date === "string"
      ? range.date
      : undefined;
  const [problem, setProblem] = useState("");
  const revenue = data?.columns.find((column) => column.name === "sales.net_revenue");
  const days = (data?.rows ?? [])
    .flatMap((row) => {
      const value = row["sales.happened_at.day"] ?? row["sales.happened_at"];
      if (typeof value !== "string") return [];
      return [
        {
          day: value.slice(0, 10),
          date: parseISO(value.slice(0, 10)),
          value: Number(row["sales.net_revenue"] ?? 0),
        },
      ];
    })
    .toSorted((a, b) => a.day.localeCompare(b.day));
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) return <EmptyState />;
  const weeks = differenceInCalendarWeeks(last.date, first.date) + 1;
  const cell = Math.max(8, (size.height - 48) / 7);
  const wide = Math.max(8, (size.width - 40) / weeks);
  // Shade by rank, so one sale day doesn't wash out the rest.
  const sorted = days.map(({ value }) => value).toSorted((a, b) => a - b);
  const shade = (value: number) =>
    12 + 88 * (sorted.findIndex((each) => each >= value) / Math.max(1, sorted.length - 1));
  const choose = (day: string) => {
    if (chosen === undefined) setBefore(range ?? null);
    setInput("range", chosen === day ? before : { operator: "on", date: day }).then(
      () => setProblem(""),
      (error) => setProblem(String(error.message)),
    );
  };
  const hovered = hover === undefined ? undefined : days[hover.i];
  return (
    <div className="flex h-full flex-col justify-center gap-2 text-xs text-fg-3">
      <svg
        width={weeks * wide + 32}
        height={7 * cell + 20}
        role="group"
        aria-label="Net revenue by day"
      >
        {["Mon", "Wed", "Fri"].map((name, i) => (
          <text key={name} x={0} y={20 + (i * 2 + 1.65) * cell} fill="currentColor">
            {name}
          </text>
        ))}
        {days.map(({ day, date, value }, i) => {
          const x = 32 + differenceInCalendarWeeks(date, first.date) * wide;
          const y = 20 + getDay(date) * cell;
          return (
            <g key={day}>
              {date.getDate() === 1 ? (
                <text x={x} y={12} fill="currentColor">
                  {writeDate(date, "MMM")}
                </text>
              ) : null}
              <rect
                x={x}
                y={y}
                width={wide - 3}
                height={cell - 3}
                rx={3}
                data-day={day}
                role="button"
                tabIndex={0}
                aria-label={`${writeDate(date, "MMM d")}, ${format(value, revenue)}`}
                className="cursor-pointer outline-none"
                fill={`color-mix(in oklab, var(--theme-good) ${String(shade(value))}%, var(--theme-card))`}
                stroke={chosen === day ? "var(--theme-text)" : "none"}
                strokeWidth={2}
                onPointerMove={(event) => setHover({ x: event.clientX, y: event.clientY, i })}
                onPointerLeave={() => setHover(undefined)}
                onClick={() => choose(day)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") choose(day);
                }}
              />
            </g>
          );
        })}
      </svg>
      <p data-note>
        {problem === ""
          ? chosen === undefined
            ? "Click a day to see only that day."
            : `Showing ${writeDate(parseISO(chosen), "EEEE, MMM d")}. Click it again to go back.`
          : problem}
      </p>
      {hover === undefined || hovered === undefined ? null : (
        <Tooltip
          x={hover.x}
          y={hover.y}
          title={writeDate(hovered.date, "EEE, MMM d")}
          rows={[{ label: "Net revenue", value: format(hovered.value, revenue) }]}
        />
      )}
    </div>
  );
}
