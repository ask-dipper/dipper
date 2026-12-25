// What the agent asks before it changes a load's schedule or loads its history, in Dipper's own
// words: which schedule or days, and what changes (concept/data-stack.md#schedules,
// concept/data-stack.md#history).
import { cadenceInWords, listed, fieldsOf } from "@dipper/core";
import { isPipeDraft } from "../conversations/write-input.ts";
import type { WritePreview } from "../runtime.ts";
import { always, textsOf, type Fields, type Worded, type Wording } from "./approval.ts";

/** The source a command names, with its connection when it gives one: google_sheets.catalog. */
function sourceNamed(fields: Fields): string {
  const connection = fields.get("connection");
  const named = typeof connection === "string" ? `.${connection}` : "";
  return `${String(fields.get("source"))}${named}`;
}

/** The table a source.table.* command names: prices of google_sheets.catalog. */
const tableNamed = (fields: Fields): string =>
  `${String(fields.get("table"))} of ${sourceNamed(fields)}`;

/** The rows a reviewed deletion takes: 1,234 rows. */
function rowsNamed(fields: Fields): string {
  const rows = Number(fields.get("rows"));
  return `${rows.toLocaleString("en-US")} ${rows === 1 ? "row" : "rows"}`;
}

/** How often a new schedule runs, or undefined when the command doesn't say. */
function cadenceOf(fields: Fields): string | undefined {
  const cadence = fields.get("cadence");
  return typeof cadence === "string" ? cadenceInWords(cadence).toLowerCase() : undefined;
}

/** Switching a load's schedule on or off. */
function switchWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const [load, schedule, on] = [fields.get("load"), fields.get("schedule"), fields.get("on")];
  return {
    question: `Switch ${on === true ? "on" : "off"} the schedule ${String(schedule)} of ${String(load)}?`,
    allowing:
      on === true
        ? "Only this switch changes. Pauses and exceptions still apply. Audits wait while the refresh is off. Takes effect straight away."
        : "This stops future starts, not queued or running work. Audits wait while the refresh is off. Disabling an audit can leave older data uncorrected. Takes effect straight away.",
  };
}

function calendarWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const edits = fields.get("changes");
  const names = Array.isArray(edits)
    ? edits.map((edit: unknown) => String(fieldsOf(edit).get("schedule")))
    : [];
  const question = fields.has("undo")
    ? "Undo the last reviewed schedule changes?"
    : `Apply the reviewed changes to ${listed(names)}?`;
  return {
    question,
    allowing: [
      shown?.summary,
      "Dipper saves these schedules together in one commit and verifies them in Dagster. Queued and running work continues.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

/** Which of a load's days a history load takes, in words. */
function spanInWords(from: unknown, to: unknown): string {
  if (typeof from === "string" && typeof to === "string") {
    return `from ${from} to ${to}`;
  }
  if (typeof from === "string") {
    return `from ${from} on`;
  }
  return typeof to === "string" ? `up to ${to}` : "for every day it has";
}

/** Loading a load's past days, which takes run slots for as long as it runs. */
function historyWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const reload = fields.get("reload") === true;
  return {
    question: `Load the history of ${String(fields.get("load"))} ${spanInWords(fields.get("from"), fields.get("to"))}?`,
    allowing: `${reload ? "Days already loaded are loaded again." : "Days already loaded are left out."} Dagster loads the rest a few days a run, and the runs wait their turn. The load's schedule skips its refreshes until it ends. Stopping it keeps the days loaded so far. Takes effect straight away.`,
  };
}

function declaredTables(pii: unknown): string[] {
  return typeof pii === "object" && pii !== null && !Array.isArray(pii) ? Object.keys(pii) : [];
}

/** Declaring a load's raw tables to dbt, which commits a sources file as the person. */
function declareWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const tables = declaredTables(fields.get("pii"));
  const one = tables.length === 1;
  const question =
    tables.length === 0
      ? `Tell dbt about the tables ${String(fields.get("load"))} loaded?`
      : `Tell dbt about the raw ${one ? "table" : "tables"} ${listed(tables)}?`;
  return {
    question,
    allowing: `Dipper commits a note of ${one ? "this table and its columns" : "these tables and their columns"} to the client repo as you, marking the columns you said hold personal data and keeping any other declared tables as they are, so a dbt model can read ${one ? "it" : "them"}. Nothing is loaded or built.`,
  };
}

function lakeWording(input: unknown): Wording {
  const disk = fieldsOf(input).get("direction") === "disk";
  return {
    question: disk
      ? "Prepare a lake rollback to disk?"
      : "Prepare a copy of the lake in the bucket?",
    allowing:
      "Copy and verify retained files while the current lake stays live. The host later pauses launches and holds writes until readers have switched and been checked. To roll back, prepare a disk copy including retained bucket writes and have the host switch back.",
  };
}

/** The wording of each command that changes a load or a source, by its name. */
export const LOAD_WORDINGS: Readonly<Record<string, Worded>> = {
  "lake.move.start": lakeWording,
  "load.schedule": switchWording,
  "load.schedule.apply": calendarWording,
  "load.history.extend": always(
    (fields) =>
      `Move the history start for ${String(fields.get("load"))} back to ${String(fields.get("from"))}?`,
    "Older days become available to load. This does not start a backfill, delete data, or change any schedule.",
  ),
  "load.history.start": historyWording,
  "load.history.cancel": always(
    (fields) => `Stop the history load ${String(fields.get("id"))}?`,
    "Dagster starts no more of its runs and stops those queued or running. Days it already loaded stay loaded. Takes effect straight away.",
  ),
  "source.add": always((fields) => {
    const runs = cadenceOf(fields);
    return `Turn on ${sourceNamed(fields)}${runs === undefined ? "" : `, running ${runs}`}?`;
  }, "Dipper adds it to client.yaml as you, with the settings shown, then Dagster loads it again. Its schedule stays off until you switch it on."),
  "source.remove": always(
    (fields) => `Turn off ${sourceNamed(fields)}?`,
    "Dipper takes it out of client.yaml as you, then Dagster loads it again. Its load and schedule stop, and its cleaned tables stop updating. The data it loaded stays, and so does its key.",
  ),
  "source.data.remove": always(
    (fields) => `Delete the data ${sourceNamed(fields)} loaded?`,
    "Dipper Connectors deletes its raw tables, its cleaned tables, its record of where it stopped, and its freshness. It can't be undone: turned on again, it loads from the start, as far back as the tool still has its data. Its key stays.",
  ),
  "source.key.remove": always(
    (fields) => `Remove the key for ${sourceNamed(fields)}?`,
    "Dipper deletes it from Dipper Connectors' settings, for every source that reads the same file. It can't be undone: to turn such a source on again, enter the key again in its form.",
  ),
  "source.schedule.add": always(
    (fields) =>
      `Give ${sourceNamed(fields)} a schedule, running ${cadenceOf(fields) ?? "on a schedule"}?`,
    "Dipper adds the schedule to client.yaml as you, then Dagster loads it again. The schedule stays off until you switch it on.",
  ),
  "source.pipe.remove": always(
    (fields) => `Unpublish the pipe ${String(fields.get("pipe"))}?`,
    "Dipper deletes its file, its Python, and its note of tables for dbt, and takes it out of client.yaml, in one commit as you, then Dagster loads the client again. Its load and schedule stop. The data it loaded stays, and so does its key.",
  ),
  "source.declare": declareWording,
  "source.table.key.check": always(
    (fields) =>
      `Check the key ${listed(textsOf(fields.get("primary_key")))} on ${tableNamed(fields)}, from ${String(fields.get("from"))} to ${String(fields.get("to"))}?`,
    "Dipper Connectors reads the table's rows for those days at the source, which bills for the read. It reports only counts, and loads and changes nothing.",
  ),
  "source.table.add": always(
    (fields) => `Load the table ${tableNamed(fields)}?`,
    "Dipper adds the table to the source in client.yaml as you, with the settings shown, then Dagster loads the client again. A setting that says how the table is kept can't be changed later. Nothing loads until its load next runs.",
  ),
  "source.table.remove": always(
    (fields) => `Stop loading the table ${tableNamed(fields)}?`,
    "Dipper takes the table out of client.yaml and out of what dbt was told, in one commit as you, then Dagster loads the client again. The rows it already loaded stay in the warehouse.",
  ),
  "source.table.data.remove": always(
    (fields) => `Delete the rows the table ${tableNamed(fields)} loaded? It can't be undone.`,
    "Dipper starts the job that deletes the removed table, with every row and kept copy in it. The source's other tables are untouched.",
  ),
  "source.table.empty.apply": always(
    (fields) =>
      `Delete the ${rowsNamed(fields)} of ${tableNamed(fields)}, which its source has emptied? It can't be undone.`,
    "Dipper Connectors reads the source again first, and deletes nothing if it lists a row or the count changed. The table and the source's other tables stay. Reports keep the old rows until the source's next load and build succeed.",
  ),
  "load.cadence.set": always(
    (fields) =>
      `Run ${String(fields.get("load"))} ${cadenceInWords(String(fields.get("cadence"))).toLowerCase()}, on the schedule ${String(fields.get("schedule"))}?`,
    "Dipper commits the change to client.yaml as you, then Dagster loads it again. Whether the schedule is on stays as it was. Takes effect straight away.",
  ),
  "load.time.set": always(
    (fields) =>
      `Start ${String(fields.get("load"))} at ${String(fields.get("at"))}, on the schedule ${String(fields.get("schedule"))}?`,
    "The time is in the schedule's time zone. Dipper commits the change to client.yaml as you, then Dagster loads it again. Whether the schedule is on stays as it was. Takes effect straight away.",
  ),
};

/** Publishing a client's own pipe commits it as the person and lets it send its key out. */
const pipeWording = always(
  (fields) =>
    `Publish the pipe ${String(fields.get("name"))}, version ${String(fields.get("version"))}?`,
  "Dipper commits it to the client repo as you, with its Python file if it has one and a note of its tables for dbt, marking the columns you said hold personal data, and lists its load in client.yaml, with its schedule off. From then on it may send its key to the hosts its check named.",
);

/** A draft.publish of a client's own pipe has its own words; other kinds take the plain ones. */
export const publishWording: Worded = (input) =>
  isPipeDraft("draft.publish", input) ? pipeWording(input) : undefined;
