/**
 * The date filter's rule, modeled on Quilt's date expressions: an operator plus what it needs
 * (a count and unit, chosen periods, one date, or a range). Dates are ISO "YYYY-MM-DD" strings
 * in the workspace's time zone. Weeks start Monday. Today is fixed for the prototype.
 */
export const TODAY = "2026-11-06";

export type Unit = "day" | "week" | "month" | "quarter" | "year";
export const units: Unit[] = ["day", "week", "month", "quarter", "year"];

export type Operator =
  | "is"
  | "is_not"
  | "in_last"
  | "not_in_last"
  | "in_next"
  | "in_current"
  | "not_in_current"
  | "on"
  | "before"
  | "on_or_before"
  | "after"
  | "on_or_after"
  | "between"
  | "is_null"
  | "is_not_null";

export const operatorLabels: Record<Operator, string> = {
  is: "Is",
  is_not: "Is not",
  in_last: "In the last",
  not_in_last: "Not in the last",
  in_next: "In the next",
  in_current: "In the current (so far)",
  not_in_current: "Not in the current",
  on: "On",
  before: "Before",
  on_or_before: "On or before",
  after: "After",
  on_or_after: "On or after",
  between: "Between",
  is_null: "Is empty",
  is_not_null: "Is not empty",
};

export type Draft = {
  operator: Operator;
  count?: number;
  unit?: Unit;
  /** "In the last" only: whole periods that have ended, so this week's partial days drop out. */
  completed?: boolean;
  /** "Is" and "Is not": the first day of each chosen period. */
  periods?: string[];
  date?: string;
  start?: string;
  end?: string;
};

export type Kind = "counted" | "relative" | "periods" | "date" | "range" | "none";

export function kindOf(op: Operator): Kind {
  if (op === "in_last" || op === "not_in_last" || op === "in_next") return "counted";
  if (op === "in_current" || op === "not_in_current") return "relative";
  if (op === "is" || op === "is_not") return "periods";
  if (op === "between") return "range";
  if (op === "is_null" || op === "is_not_null") return "none";
  return "date";
}

/** Switching operator keeps what still fits, so "In the last 8 weeks" → "In the next" keeps 8 weeks. */
export function switchOperator(d: Draft, operator: Operator): Draft {
  const kind = kindOf(operator);
  const unit = d.unit ?? "week";
  if (kind === "counted") return { operator, count: d.count ?? 7, unit, completed: operator === "in_last" && d.completed };
  if (kind === "relative") return { operator, unit };
  if (kind === "periods") return { operator, unit: unit === "day" ? "month" : unit, periods: d.periods ?? [] };
  if (kind === "range") return { operator, start: d.start, end: d.end };
  if (kind === "date") return { operator, date: d.date ?? TODAY };
  return { operator };
}

/* ---------- calendar math on ISO strings ---------- */

const toDate = (iso: string) => new Date(`${iso}T12:00:00`);
export const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const isoToDate = toDate;

export function startOf(iso: string, unit: Unit): string {
  const d = toDate(iso);
  if (unit === "week") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  if (unit === "month") d.setDate(1);
  if (unit === "quarter") d.setMonth(Math.floor(d.getMonth() / 3) * 3, 1);
  if (unit === "year") d.setMonth(0, 1);
  return toIso(d);
}

export function add(iso: string, n: number, unit: Unit): string {
  const d = toDate(iso);
  if (unit === "day") d.setDate(d.getDate() + n);
  if (unit === "week") d.setDate(d.getDate() + 7 * n);
  if (unit === "month") d.setMonth(d.getMonth() + n);
  if (unit === "quarter") d.setMonth(d.getMonth() + 3 * n);
  if (unit === "year") d.setFullYear(d.getFullYear() + n);
  return toIso(d);
}

const endOf = (iso: string, unit: Unit) => add(add(startOf(iso, unit), 1, unit), -1, "day");

/* ---------- words ---------- */

const fmt = (iso: string, year = true) =>
  toDate(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year && { year: "numeric" }) });

export function periodName(iso: string, unit: Unit): string {
  const d = toDate(iso);
  if (unit === "week") return `Week of ${fmt(iso, false)}`;
  if (unit === "month") return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  if (unit === "quarter") return `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`;
  if (unit === "year") return String(d.getFullYear());
  return fmt(iso);
}

const plural = (n: number, unit: Unit) => (n === 1 ? unit : `${unit}s`);

/** The exact dates a rule covers, in words. Short form drops the year when it is this year. */
export function rangeText(start: string, end: string, short = false): string {
  const thisYear = short && start.startsWith(TODAY.slice(0, 4)) && end.startsWith(TODAY.slice(0, 4));
  return start === end ? fmt(start, !thisYear) : `${fmt(start, !thisYear)} – ${fmt(end, !thisYear)}`;
}

type Resolved = { error: string } | { start?: string; end?: string; text: string };

/** What the rule means today: the exact dates under the controls, or what is still missing. */
export function resolve(d: Draft): Resolved {
  const kind = kindOf(d.operator);
  const not = d.operator.startsWith("not_") || d.operator === "is_not";
  const span = (start: string, end: string): Resolved => ({
    start,
    end,
    text: `${not ? "Leaves out " : ""}${rangeText(start, end)}`,
  });
  if (kind === "counted") {
    const n = d.count ?? 0;
    const unit = d.unit ?? "day";
    if (!Number.isInteger(n) || n < 1) return { error: "Enter a whole number of 1 or more." };
    if (d.operator === "in_next") return span(TODAY, add(add(TODAY, n, unit), -1, "day"));
    if (d.completed) return span(add(startOf(TODAY, unit), -n, unit), add(startOf(TODAY, unit), -1, "day"));
    return span(add(add(TODAY, -n, unit), 1, "day"), TODAY);
  }
  if (kind === "relative") {
    const unit = d.unit ?? "month";
    // The period so far, through today, as in the spec and core's resolver.
    return span(startOf(TODAY, unit), TODAY);
  }
  if (kind === "periods") {
    const p = d.periods ?? [];
    const unit = d.unit ?? "month";
    if (!p.length) return { error: `Choose at least one ${unit}.` };
    if (p.length === 1) return span(p[0]!, endOf(p[0]!, unit));
    return { text: `${not ? "Leaves out" : "Covers"} ${p.length} ${plural(p.length, unit)}` };
  }
  if (kind === "range") {
    if (!d.start || !d.end) return { error: d.start ? "Choose an end date." : "Choose a start date." };
    return span(d.start, d.end);
  }
  if (kind === "date") {
    if (!d.date) return { error: "Choose a date." };
    const words: Partial<Record<Operator, string>> = {
      on: "On",
      before: "Before",
      on_or_before: "On or before",
      after: "After",
      on_or_after: "On or after",
    };
    return { start: d.date, end: d.date, text: `${words[d.operator] ?? ""} ${fmt(d.date)}`.trim() };
  }
  return { text: d.operator === "is_null" ? "Only rows with no date" : "Only rows with a date" };
}

/** The pill's short name for the rule, such as "Last 8 completed weeks". */
export function summarize(d: Draft): string {
  const unit = d.unit ?? "day";
  const n = d.count ?? 0;
  switch (d.operator) {
    case "in_last":
      return n === 1 ? `Last ${d.completed ? "completed " : ""}${unit}` : `Last ${n} ${d.completed ? "completed " : ""}${unit}s`;
    case "not_in_last":
      return `Not the last ${n} ${plural(n, unit)}`;
    case "in_next":
      return `Next ${n} ${plural(n, unit)}`;
    case "in_current":
      return unit === "day" ? "Today" : `${unit[0]!.toUpperCase()}${unit.slice(1)} to date`;
    case "not_in_current":
      return unit === "day" ? "Not today" : `Not ${unit} to date`;
    case "is":
    case "is_not": {
      const p = d.periods ?? [];
      const names = p.length <= 2 ? p.map((x) => periodName(x, unit)).join(", ") : `${p.length} ${plural(p.length, unit)}`;
      return d.operator === "is" ? names || "Any date" : `Not ${names}`;
    }
    case "between":
      return d.start && d.end ? rangeText(d.start, d.end, true) : "Custom range";
    case "is_null":
    case "is_not_null":
      return operatorLabels[d.operator];
    default: {
      const r = resolve(d);
      return "error" in r ? operatorLabels[d.operator] : r.text;
    }
  }
}
