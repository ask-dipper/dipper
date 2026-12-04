import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Calendar, field, SelectField } from "./controls";
import { type Draft, isoToDate, kindOf, periodName, startOf, TODAY, toIso, type Unit, units } from "./model";

const today = isoToDate(TODAY);
const day = (iso?: string) => (iso ? isoToDate(iso) : undefined);

function UnitSelect({
  d,
  onChange,
  plural,
  className,
}: {
  d: Draft;
  onChange: (d: Draft) => void;
  plural?: boolean;
  className?: string;
}) {
  const options = units.map((u) => ({ value: u, label: plural ? `${u}s` : u }));
  return (
    <SelectField
      label="Unit"
      value={d.unit ?? "week"}
      onChange={(unit) => onChange({ ...d, unit, periods: [] })}
      groups={[{ options }]}
      className={className}
    />
  );
}

/** What the chosen operator needs, from Quilt's DateOperandEditor. */
export function Operands({ d, onChange, invalid }: { d: Draft; onChange: (d: Draft) => void; invalid: boolean }) {
  const kind = kindOf(d.operator);
  if (kind === "counted")
    return (
      <>
        <div className="flex gap-2">
          <input
            aria-label="Number of periods"
            aria-invalid={invalid}
            type="number"
            inputMode="numeric"
            min={1}
            value={d.count ?? ""}
            onChange={(e) => onChange({ ...d, count: e.target.value === "" ? undefined : Number(e.target.value) })}
            className={cn(field, "w-20 tabular-nums")}
          />
          <UnitSelect d={d} onChange={onChange} plural={(d.count ?? 0) !== 1} className="min-w-0 flex-1" />
        </div>
        {d.operator === "in_last" && d.unit !== "day" && (
          <label className="flex items-center gap-2 text-[13px] text-fg-2">
            <input
              type="checkbox"
              checked={!!d.completed}
              onChange={(e) => onChange({ ...d, completed: e.target.checked })}
              className="size-3.5 accent-(--primary)"
            />
            Completed {d.unit}s only
          </label>
        )}
      </>
    );
  if (kind === "relative") return <UnitSelect d={d} onChange={onChange} />;
  if (kind === "periods") return <Periods d={d} onChange={onChange} />;
  if (kind === "range")
    return (
      <Calendar
        mode="range"
        numberOfMonths={2}
        today={today}
        defaultMonth={day(d.start) ?? new Date(today.getFullYear(), today.getMonth() - 1)}
        selected={{ from: day(d.start), to: day(d.end) }}
        onSelect={(r) => onChange({ ...d, start: r?.from && toIso(r.from), end: r?.to && toIso(r.to) })}
      />
    );
  if (kind === "date")
    return (
      <Calendar
        mode="single"
        today={today}
        defaultMonth={day(d.date) ?? today}
        selected={day(d.date)}
        onSelect={(x) => onChange({ ...d, date: x && toIso(x) })}
      />
    );
  return null;
}

/** "Is" and "Is not": chosen periods as removable chips, then a grid or calendar to pick more. */
function Periods({ d, onChange }: { d: Draft; onChange: (d: Draft) => void }) {
  const unit = d.unit ?? "month";
  const chosen = d.periods ?? [];
  const toggle = (iso: string) =>
    onChange({ ...d, periods: chosen.includes(iso) ? chosen.filter((x) => x !== iso) : [...chosen, iso].sort() });
  return (
    <>
      <UnitSelect d={d} onChange={onChange} plural />
      <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-control border border-line px-1.5 py-1">
        {chosen.length ? (
          chosen.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => toggle(p)}
              aria-label={`Remove ${periodName(p, unit)}`}
              className="inline-flex h-6 items-center gap-1 rounded-full bg-sunken px-2 text-[12px] font-medium text-fg hover:bg-hover"
            >
              {periodName(p, unit)}
              <X className="size-3 text-fg-3" />
            </button>
          ))
        ) : (
          <span className="px-1.5 text-[13px] text-fg-3">Choose {unit}s below</span>
        )}
      </div>
      {unit === "day" || unit === "week" ? (
        <>
          <Calendar
            today={today}
            defaultMonth={day(chosen[0]) ?? today}
            modifiers={{ selected: (x) => chosen.includes(startOf(toIso(x), unit)) }}
            // A chosen week reads as one dark band from Monday to Sunday, not seven dots.
            classNames={
              unit === "week"
                ? {
                    selected:
                      "bg-primary first:rounded-l-control last:rounded-r-control [&>button]:text-primary-foreground [&>button]:hover:bg-transparent",
                  }
                : undefined
            }
            onDayClick={(x) => toggle(startOf(toIso(x), unit))}
          />
          {unit === "week" && <p className="text-[12px] text-fg-3">Click any day to choose its Monday to Sunday week.</p>}
        </>
      ) : (
        <PeriodGrid unit={unit} chosen={chosen} toggle={toggle} />
      )}
    </>
  );
}

/** Months, quarters, or years as buttons, with arrows to move by a year (or a decade for years). */
function PeriodGrid({ unit, chosen, toggle }: { unit: Unit; chosen: string[]; toggle: (iso: string) => void }) {
  const [year, setYear] = useState(Number((chosen[0] ?? TODAY).slice(0, 4)));
  const step = unit === "year" ? 10 : 1;
  const first = unit === "year" ? Math.floor(year / 10) * 10 : year;
  const count = unit === "year" ? 10 : unit === "quarter" ? 4 : 12;
  const cells = Array.from({ length: count }, (_, i) =>
    unit === "year" ? `${first + i}-01-01` : `${year}-${String(unit === "quarter" ? i * 3 + 1 : i + 1).padStart(2, "0")}-01`,
  );
  const nav = "inline-flex size-8 items-center justify-center rounded-control text-fg-2 hover:bg-hover hover:text-fg";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <button type="button" className={nav} aria-label="Earlier" onClick={() => setYear(year - step)}>
          <ChevronLeft className="size-4" />
        </button>
        <span className="text-[13px] font-semibold text-fg" aria-live="polite">
          {unit === "year" ? `${first} – ${first + 9}` : year}
        </span>
        <button type="button" className={nav} aria-label="Later" onClick={() => setYear(year + step)}>
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className={cn("grid gap-1", unit === "quarter" ? "grid-cols-2" : "grid-cols-3")}>
        {cells.map((iso) => {
          const on = chosen.includes(iso);
          const future = iso > TODAY;
          return (
            <button
              key={iso}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(iso)}
              className={cn(
                "h-9 rounded-control text-[13px] font-medium",
                on ? "bg-primary text-primary-foreground" : "text-fg hover:bg-hover",
                future && !on && "text-fg-3",
              )}
            >
              {unit === "year"
                ? iso.slice(0, 4)
                : unit === "quarter"
                  ? periodName(iso, unit).slice(0, 2)
                  : isoToDate(iso).toLocaleDateString("en-US", { month: "short" })}
            </button>
          );
        })}
      </div>
    </div>
  );
}
