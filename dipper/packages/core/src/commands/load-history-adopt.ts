// load.history.adopt.*: a developer who copied a source's raw tables from another pipeline checks
// the copy, then records its days as loaded, so the next load goes on from them. Dipper Connectors'
// source_history_adopt job does both, and never changes a row.
import Type, { type Static } from "typebox";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { actor } from "../loads/guard.ts";
import { adoptionFor, type Adoption } from "../loads/history-adopt-ask.ts";
import { adoptionsOf, readAdoption } from "../loads/history-adopt-report.ts";
import { ADOPT_ASKED } from "../loads/history-adopt-runner.ts";
import {
  AdoptAsk,
  AdoptReviewed,
  AdoptStarted,
  AdoptStatus,
  type AdoptReport,
} from "../loads/history-adopt.ts";
import { reviewedByCaller } from "../loads/reviewed-run.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const REVIEW =
  "Wait for the run, then read load.history.adopt.status. Look at the empty days: leave out those the other pipeline missed and preview again. Then confirm within 15 minutes.";

/** What naming only some tables leads to, since one load reads all of its source's tables. */
const SOME_TABLES =
  "You named only some tables. load.start can refuse while another table this load reads by day has no recorded days. If the copy holds the others too, preview and record them the same way. Otherwise run load.history.start for all of these days: a day counts as loaded only once every table has it, so that reads every table from the source again, these included. No command loads the history of one table alone.";

export const loadHistoryAdoptPreview = defineCommand({
  name: "load.history.adopt.preview",
  description:
    "Checks history that a developer copied from another pipeline into a source's raw tables, for developers. It changes nothing. It starts Dipper Connectors' source_history_adopt job, which checks each table's columns, types, keys and nested rows, and refuses a copy a load can't go on from. run.wait waits for it, and load.history.adopt.status then reads the rows, the empty days and what it couldn't check.",
  guidance:
    "Use when a developer has copied raw tables from another pipeline and wants the load to go on from them, in place of loading that history again. The source must be on, with its history start at the copy's first day and its schedule off, and its raw tables already copied: Dipper doesn't copy them. Ask which days the copy holds in full, and never guess: the last one must have ended before the other pipeline's last load began. Where Dipper Connectors lacks the job, say it must be upgraded and never work around it.",
  input: AdoptAsk,
  output: AdoptStarted,
  effects: "write",
  starts: "run",
  unasked: true,
  ...FOR_DEVELOPERS,
  run: async (ask, context) => {
    const { source, days, settings, someTables, asked } = await adoptionFor(context, ask);
    const run = await adoptionsOf(context).startAdopt(
      { ...settings, mode: "preview" },
      { ...actor(context), [ADOPT_ASKED]: asked },
      context.signal,
    );
    return {
      result: { run, source, days, next: someTables ? `${REVIEW} ${SOME_TABLES}` : REVIEW },
    };
  },
});

const ApplyInput = Type.Object(
  { ...AdoptAsk.properties, ...AdoptReviewed.properties },
  { additionalProperties: false },
);
type ApplyInput = Static<typeof ApplyInput>;

const conflict = (message: string): CommandError => new CommandError("conflict", message);

/** Refuses unless the person named exactly the tables the preview found something to judge in. */
function mustName(
  named: readonly string[] | undefined,
  found: readonly string[],
  words: { readonly none: string; readonly some: (tables: string) => string },
): void {
  const seen = new Set(named);
  if (seen.size !== found.length || found.some((table) => !seen.has(table))) {
    throw conflict(found.length === 0 ? words.none : words.some(found.join(", ")));
  }
}

/** Refuses unless what the person says they read is what the preview found. */
function mustHaveRead(ask: ApplyInput, report: AdoptReport): void {
  if (report.total !== ask.rows) {
    throw conflict(
      `The preview counted ${String(report.total)} rows, not ${String(ask.rows)}. Review it again.`,
    );
  }
  if (report.emptyTotal !== ask.emptyDays) {
    throw conflict(
      `The preview found ${String(report.emptyTotal)} empty days, not ${String(ask.emptyDays)}. Review them again.`,
    );
  }
  mustName(ask.unchecked, Object.keys(report.unchecked), {
    none: "The preview checked every table, so leave unchecked out.",
    some: (tables) =>
      `The preview couldn't fully check ${tables}. Compare them by hand, then name them in unchecked.`,
  });
  mustName(ask.absentTables, report.absentTables, {
    none: "The copy has every table, so leave absentTables out.",
    some: (tables) =>
      `The copy doesn't have ${tables}. Check that the other pipeline never had rows for them, then name them in absentTables.`,
  });
}

/** Refuses unless this person just reviewed a whole report for this source, days and tables. */
async function reviewed(context: Context, ask: ApplyInput, adoption: Adoption): Promise<void> {
  const { run, status, asked } = await readAdoption(context, ask.preview);
  const { report } = status;
  if (report === undefined) {
    throw conflict(
      status.problem ??
        status.note ??
        run.reason ??
        "Wait for the preview to finish and report what it found.",
    );
  }
  if (
    !reviewedByCaller(context, run, report.mode) ||
    asked !== adoption.asked ||
    report.source !== adoption.source ||
    report.days !== adoption.days
  ) {
    throw conflict(
      "Use a preview you ran in the last 15 minutes for this load and the same days and tables.",
    );
  }
  mustHaveRead(ask, report);
}

const LOAD_ON =
  "Once the run succeeds, load any days left out with load.history.start, then start the load with load.start. It goes on from the last recorded day.";
const AFTER =
  "Turn its schedule on after that load succeeds. If the run fails or is canceled partway, some days may be recorded: load.history shows which, and a new preview and apply records the rest.";

export const loadHistoryAdoptApply = defineCommand({
  name: "load.history.adopt.apply",
  description:
    "Records the days a developer copied from another pipeline as loaded, for developers. It takes a preview you ran in the last 15 minutes for the same load, days and tables, with the rows, empty days, unchecked tables and absent tables it reported. Dipper Connectors' source_history_adopt job repeats the check and records nothing if the row counts, empty days, unchecked parts or absent tables changed. It never changes a row. Loads then skip those days, so a day the copy lacks stays missing until a history load loads it again.",
  guidance:
    "Ask explicitly first. Name the source, the days, the days left out, the rows, each table's empty days, any tables the copy doesn't have, and anything the preview couldn't check, and say that loads will skip these days from then on. Wait for the run, and read load.history.adopt.status before you say the days are recorded. If note is set, the days are recorded and only the counts are missing: never apply again. If it fails, give its reason. Say nothing was recorded only when the reason does.",
  input: ApplyInput,
  output: AdoptStarted,
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async (ask, context) => {
    const adoption = await adoptionFor(context, ask);
    await reviewed(context, ask, adoption);
    const { source, days, settings, someTables } = adoption;
    const run = await adoptionsOf(context).startAdopt(
      { ...settings, mode: "apply", preview_run_id: ask.preview },
      actor(context),
      context.signal,
    );
    return {
      result: { run, source, days, next: `${someTables ? SOME_TABLES : LOAD_ON} ${AFTER}` },
    };
  },
});

export const loadHistoryAdoptStatus = defineCommand({
  name: "load.history.adopt.status",
  description:
    "Reads a check of copied history, or the run that recorded it, for developers: its status, and once it has succeeded its rows by table, empty days, what it couldn't check, and the days it recorded.",
  guidance:
    "Read this before you ask the person to confirm. Show the empty days by table and ask whether each was quiet or missed. Also ask which other days the copy holds only in part, since those have rows. Show the absent tables and ask whether the other pipeline never had rows for them. If problem is set, the report couldn't be read whole: never confirm from it. If note is set, the days are recorded: never preview or apply them again.",
  input: Type.Object(
    { run: Type.String({ description: "The run's ID, from the preview or the apply." }) },
    { additionalProperties: false },
  ),
  output: AdoptStatus,
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async ({ run }, context) => ({ result: (await readAdoption(context, run)).status }),
});
