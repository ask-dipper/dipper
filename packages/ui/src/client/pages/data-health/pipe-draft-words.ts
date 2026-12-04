// What a pipe's draft says on the Data health page (concept/interface.md#drafts-in-the-app): its
// check in one line, and the question before a publish, which names the pipe, its hosts, any
// Python, the check's result, and the columns marked personal data
// (concept/connectors.md#preview-and-publish).
import { inFlight } from "../../data/run-status.ts";
import { FIRST_CADENCE, type KeptPipeDraft, type PipeCheckNow } from "@dipper/core/browser";
import { sinceText } from "../../data/when.ts";
import { counted } from "../../data/format.ts";
import type { Clock } from "../../data/clock.ts";

/** The check of a pipe draft that ran. */
export type Check = NonNullable<PipeCheckNow["check"]>;

/** The columns of each table the check loaded that the person marked as personal data. */
export type Marks = Readonly<Record<string, readonly string[]>>;

const AGAIN = "Ask Dipper to check it, then publish once it loads.";

/** The check, when it loaded this version, so the draft may be published. */
export function loadedCheck(now: PipeCheckNow | undefined): Check | undefined {
  const check = now?.check;
  return check?.current === true && check.run.status === "succeeded" && check.tables.length > 0
    ? check
    : undefined;
}

/** What a check that ran to the end loaded, and when. */
function loadedWords(
  tables: number,
  endedAt: string | undefined,
  clock: Clock | undefined,
): string {
  if (tables === 0) {
    return "The check loaded nothing, so there is nothing to publish yet.";
  }
  const when =
    endedAt === undefined || clock === undefined
      ? ""
      : `, ${sinceText(endedAt, clock.now, clock.timezone)}`;
  return `The check loaded ${counted(tables, "table")}${when}.`;
}

/** The check in one line: loaded, running, failed and why, or not run on this version. */
export function checkWords(now: PipeCheckNow, clock: Clock | undefined): string {
  const { check } = now;
  if (check === undefined) {
    return `Not checked yet. ${AGAIN}`;
  }
  if (!check.current) {
    return `The last check read an earlier version of the draft. ${AGAIN}`;
  }
  const { status, endedAt } = check.run;
  if (inFlight(status)) {
    return "Checking now. Publish once the check loads.";
  }
  if (status === "succeeded") {
    return loadedWords(check.tables.length, endedAt, clock);
  }
  const how = status === "canceled" ? "was canceled" : "failed";
  const why = check.reason === undefined ? "" : `: ${check.reason}`;
  return `The check ${how}${why}. Ask Dipper to fix it and check it again.`;
}

/** Words joined as a person lists them: "a", "a and b", "a, b, and c". */
function listed(words: readonly string[]): string {
  if (words.length < 3) {
    return words.join(" and ");
  }
  return `${words.slice(0, -1).join(", ")}, and ${words.at(-1) ?? ""}`;
}

/** Which columns publishing records as personal data, which every other column is not. */
function marksWords(check: Check, marks: Marks): string {
  const marked = check.tables.flatMap(({ name }) =>
    (marks[name] ?? []).map((column) => `${name}.${column}`),
  );
  return marked.length === 0
    ? "It records that no column holds personal data."
    : `It records ${listed(marked)} as personal data, and no other column.`;
}

/** What the person is asked before a publish: what goes out, what loaded, and what is marked. */
export function publishWords(kept: KeptPipeDraft, check: Check, marks: Marks): string {
  const { hosts, code } = kept.definition;
  const rows = check.tables.reduce((sum, table) => sum + table.rows, 0);
  return [
    `The pipe sends its key to ${listed(hosts)}${code === undefined ? "" : " and runs its own Python"}.`,
    `Its check loaded ${counted(rows, "row")} into ${counted(check.tables.length, "table")}.`,
    marksWords(check, marks),
    `Dipper then adds its load, set to run ${FIRST_CADENCE} with its schedule off.`,
  ].join(" ");
}

/** The hosts, any Python, and what publishing adds, under the draft's tables. */
export function aboutWords(kept: KeptPipeDraft): string {
  const { hosts, code } = kept.definition;
  return [
    `Connects to ${listed(hosts)}.`,
    code === undefined ? "" : " Runs its own Python.",
    ` Publishing adds its load, set to run ${FIRST_CADENCE} with its schedule off.`,
  ].join("");
}
