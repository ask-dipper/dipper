// Reads and checks what Dipper Connectors reported of copied history. run.get cuts long details and
// leaves out the step's own report once a run records days, so this reads the whole report, and
// refuses one whose parts don't add up rather than show a person less than the job found.
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { required } from "../errors.ts";
import { ADOPT_JOB } from "../toolkit/connector-jobs.ts";
import type { HistoryAdoptions } from "./history-adopt-runner.ts";
import { AdoptReport, type AdoptStatus } from "./history-adopt.ts";
import type { HistorySpan } from "./history.ts";
import { historyDaysIn } from "./history-plan.ts";
import { checkedRun } from "./reviewed-run.ts";
import type { OneRun } from "./run-reader.ts";

type Details = Readonly<Record<string, string>>;

const SPAN = /^(\d{4}-\d{2}-\d{2})(?: to (\d{4}-\d{2}-\d{2}))?$/u;

export function adoptionsOf({ adoptions }: Context): HistoryAdoptions {
  return required(
    adoptions,
    `There is no Dagster here to start ${ADOPT_JOB}. Set DIPPER_DAGSTER_URL.`,
  );
}

const listed = (text: string | undefined): string[] =>
  (text ?? "").split(", ").filter((part) => part !== "");

/** One label's values by table, from labels such as rows:responses. */
function byTable(details: Details, label: string): [table: string, value: string][] {
  const start = `${label}:`;
  return Object.entries(details).flatMap(([key, value]) =>
    key.startsWith(start) ? [[key.slice(start.length), value]] : [],
  );
}

/** Text that isn't a whole number JavaScript holds exactly becomes NaN, which the schema refuses. */
function counted(text: string | undefined): number {
  const count = /^\d+$/u.test(text ?? "") ? Number(text) : Number.NaN;
  return Number.isSafeInteger(count) ? count : Number.NaN;
}

const countsOf = (details: Details, label: string): Record<string, number> =>
  Object.fromEntries(byTable(details, label).map(([table, text]) => [table, counted(text)]));

const sum = (counts: readonly number[]): number => counts.reduce((all, each) => all + each, 0);

/** The spans the job wrote, or undefined where they don't cover exactly the days it counted. */
function spansOf(text: string | undefined, count: number): HistorySpan[] | undefined {
  const spans: HistorySpan[] = [];
  for (const part of listed(text)) {
    const [, from, to = from] = SPAN.exec(part) ?? [];
    if (from === undefined || to === undefined) {
      return undefined;
    }
    spans.push({ from, to });
  }
  return sum(spans.map(historyDaysIn)) === count ? spans : undefined;
}

function emptyDaysOf(details: Details): AdoptReport["emptyDays"] | undefined {
  const spans = new Map(byTable(details, "empty_days"));
  const found: AdoptReport["emptyDays"] = {};
  for (const [table, text] of byTable(details, "empty_day_count")) {
    const count = counted(text);
    const days = spans.get(table);
    const each = days === undefined ? undefined : spansOf(days, count);
    if (each === undefined) {
      return undefined;
    }
    found[table] = { count, spans: each };
  }
  return found;
}

/** One part of a name as dlt's snake_case naming stores it. */
function storedPart(part: string): string {
  return part
    .trim()
    .replaceAll(/[+*]/gu, "x")
    .replaceAll("@", "a")
    .replaceAll("|", "l")
    .replaceAll(/\W+/gu, "_")
    .replaceAll(/([^_])([A-Z][a-z]+)/gu, "$1_$2")
    .replaceAll(/([a-z\d])([A-Z])/gu, "$1_$2")
    .toLowerCase()
    .replace(/^(?=\d)/u, "_")
    .replace(/_+$/u, (end) => "x".repeat(end.length))
    .replaceAll(/_+/gu, "_");
}

/**
 * A table's name as dlt stores it, which the job reports its rows, empty days and unchecked parts
 * by. It reports the days it recorded by the source's own name, such as OrderLines for order_lines.
 * Like dlt's normalize_path, it stores each part between double underscores and keeps those.
 */
const storedName = (table: string): string =>
  table
    .split("__")
    .filter((part) => part.trim() !== "")
    .map(storedPart)
    .join("__");

/** Whether each table asked for has its rows, its empty days or says they're unknown, and an apply its count. */
function accountsForEach({ mode, tables, rows, emptyDays, unchecked, recorded }: AdoptReport) {
  const daysUnknown = (table: string) => unchecked[table]?.includes("days") === true;
  return (
    tables.length > 0 &&
    tables.every((table) => {
      const stored = storedName(table);
      return (
        Object.hasOwn(rows, stored) &&
        Object.hasOwn(emptyDays, stored) !== daysUnknown(stored) &&
        Object.hasOwn(recorded, table) === (mode === "apply")
      );
    })
  );
}

/** The report, or undefined unless it is whole. */
function reportIn(details: Details): AdoptReport | undefined {
  const emptyDays = emptyDaysOf(details);
  if (emptyDays === undefined || details["absent_tables"] === undefined) {
    return undefined;
  }
  const rows = countsOf(details, "rows");
  const report = {
    source: details["source"],
    mode: details["mode"],
    days: counted(details["days"]),
    tables: listed(details["tables"]),
    rows,
    total: sum(Object.values(rows)),
    emptyDays,
    emptyTotal: sum(Object.values(emptyDays).map(({ count }) => count)),
    unchecked: Object.fromEntries(
      byTable(details, "unchecked").map(([table, what]) => [table, listed(what)]),
    ),
    absentTables: listed(details["absent_tables"]),
    recorded: countsOf(details, "recorded"),
  };
  return Value.Check(AdoptReport, report) &&
    Number.isSafeInteger(report.total) &&
    accountsForEach(report)
    ? report
    : undefined;
}

const PREVIEW_UNREAD =
  "Dipper couldn't read the check's whole report, so it shows none of it. Run the preview again before its days are recorded.";
const UNREAD =
  "Dipper couldn't read the run's whole report, so it shows none of it, and can't tell whether it checked the copy or recorded its days. load.history shows the days that are recorded.";
const RECORDED =
  "The run succeeded, so its days are recorded: don't record them again. Dipper couldn't read how many each table gained. load.history shows the loaded days.";

/** What a run that succeeded says without a whole report. An apply's days are recorded all the same. */
function withoutReport(mode: AdoptStatus["mode"]): Pick<AdoptStatus, "problem" | "note"> {
  if (mode === "apply") {
    return { note: RECORDED };
  }
  return { problem: mode === "preview" ? PREVIEW_UNREAD : UNREAD };
}

/**
 * A run of the job, and what its preview was asked about. Only a run that ended has its events
 * read, so waiting for one that is recording years of days stays cheap.
 */
export async function readAdoption(
  context: Context,
  id: string,
): Promise<{ run: OneRun; status: AdoptStatus; asked: string | undefined }> {
  const peeked = await checkedRun(context, id, ADOPT_JOB, "peek");
  const run = peeked.status === "failed" ? await checkedRun(context, id, ADOPT_JOB) : peeked;
  const { reported: _reported, eventsTruncated: _cut, ...shown } = run;
  if (run.status !== "succeeded") {
    return { run, status: { run: shown }, asked: undefined };
  }
  const output = await adoptionsOf(context).adoptOutput(id, context.signal);
  const report = output.details === undefined ? undefined : reportIn(output.details);
  const mode = report?.mode ?? output.mode;
  return {
    run,
    asked: output.asked,
    status: {
      run: shown,
      ...(mode === undefined ? {} : { mode }),
      ...(report === undefined ? withoutReport(mode) : { report }),
    },
  };
}
