// What the agent asks before it changes a load's schedule or loads its history, in Dipper's own
// words: which schedule or days, and what changes (concept/data-stack.md#schedules,
// concept/data-stack.md#history).
import { counted, fieldsOf, listed, nameInWords } from "@dipper/core";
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
const rowsNamed = (fields: Fields): string => counted(Number(fields.get("rows")), "row");

/** How often a new schedule runs, or undefined when the command doesn't say. */
function cadenceOf(fields: Fields): string | undefined {
  const cadence = fields.get("cadence");
  return typeof cadence === "string" ? nameInWords(cadence).toLowerCase() : undefined;
}

/** Switching a load's schedule on or off. */
function switchWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const named =
    shown?.title ?? `${String(fields.get("schedule"))} of ${String(fields.get("load"))}`;
  return fields.get("on") === true
    ? {
        question: `Turn on the schedule ${named}?`,
        effect:
          "It loads new data from its next scheduled time. Pauses and exceptions still apply.",
      }
    : {
        question: `Turn off the schedule ${named}?`,
        effect:
          "It stops starting on its own until someone turns it back on. Anything queued or running now still finishes. If this schedule corrects older data, that data can stay wrong while it is off.",
        details: "Audits wait while the refresh is off.",
      };
}

function calendarWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const edits = fields.get("changes");
  const names = Array.isArray(edits)
    ? edits.map((edit: unknown) => String(fieldsOf(edit).get("schedule")))
    : [];
  const question = fields.has("undo")
    ? `Undo the last change to when ${shown?.title ?? "loads"} runs?`
    : `Change when ${shown?.title ?? listed(names)} ${names.length === 1 ? "runs" : "run"}?`;
  return {
    question,
    effect: [shown?.summary, "Anything queued or running now still finishes."]
      .filter(Boolean)
      .join("\n\n"),
    details: "Dipper saves these schedules together in one commit and checks them in Dagster.",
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
function historyWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const reload = fields.get("reload") === true;
  return {
    question: `Load the history of ${shown?.title ?? String(fields.get("load"))} ${spanInWords(fields.get("from"), fields.get("to"))}?`,
    effect: `${reload ? "Days already loaded are loaded again." : "Days already loaded are skipped."} The normal schedule waits until this finishes. You can stop it partway and keep the days loaded so far.`,
    details: "Dagster loads a few days in each run, and the runs wait their turn.",
  };
}

/** The days a history adoption leaves out, or nothing where it leaves out none. */
function leftOutInWords(leaveOut: unknown): string {
  const spans = Array.isArray(leaveOut) ? leaveOut.map((span: unknown) => fieldsOf(span)) : [];
  const named = spans.map((span) =>
    span.get("from") === span.get("to")
      ? String(span.get("from"))
      : `${String(span.get("from"))} to ${String(span.get("to"))}`,
  );
  return named.length === 0 ? "" : ` It leaves out ${listed(named)}, which stay unloaded.`;
}

/** The nested tables the copy lacks, which only a person can say is right. */
function absentInWords(names: unknown): string {
  const absent = textsOf(names);
  return absent.length === 0
    ? ""
    : ` The copy doesn't have ${listed(absent)}, which is fine only if the other pipeline never had rows for ${absent.length === 1 ? "it" : "them"}.`;
}

/** Recording days copied from another pipeline, which loads then skip. */
function adoptWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const tables = textsOf(fields.get("tables"));
  const unchecked = textsOf(fields.get("unchecked"));
  const empty = Number(fields.get("emptyDays"));
  const which = tables.length === 0 ? "" : ` in ${listed(tables)}`;
  const others =
    tables.length === 0
      ? ""
      : " If the load's other tables lack these days, it can refuse to start until they have them.";
  const compared =
    unchecked.length === 0
      ? ""
      : ` Dipper couldn't fully check ${listed(unchecked)}, so compare ${unchecked.length === 1 ? "it" : "them"} yourself first.`;
  return {
    question: `Record the copied days of ${shown?.title ?? String(fields.get("load"))}${which} ${spanInWords(fields.get("from"), fields.get("to"))} as loaded?`,
    effect: `Loads then skip these days, so anything the copy lacks stays missing until you load that day again.${leftOutInWords(fields.get("leaveOut"))} The check counted ${rowsNamed(fields)} and ${counted(empty, "empty day")} across the tables.${compared}${absentInWords(fields.get("absentTables"))}${others}`,
    details: "Dipper checks the tables again first, and records nothing if the rows changed.",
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
    effect: `Models can then be built on ${one ? "it" : "them"}. The columns you said hold personal data are marked. Nothing is loaded or built now.`,
    details: `Dipper commits a note of ${one ? "this table and its columns" : "these tables and their columns"} to the client repo as you, and keeps any other declared tables as they are.`,
  };
}

/** Saving when a model is due for a build. The preview says the rest. */
function refreshWording(input: unknown, shown?: WritePreview): Wording {
  const fields = fieldsOf(input);
  const model = shown?.title ?? String(fields.get("model")).replace(/^model:/u, "");
  const isAutomatic = fieldsOf(fields.get("rule")).size === 0;
  return {
    question: isAutomatic
      ? `Return ${model} to Automatic?`
      : `Change what makes ${model} due for a build?`,
    effect: [shown?.summary, "No build starts now."].filter(Boolean).join("\n\n"),
    details:
      "Dipper saves this to client.yaml as you, then Dagster reads that file again. If the running stack doesn’t take the rule, Dipper puts the file back.",
  };
}

/** The wording of each command that changes a load or a source, by its name. */
export const LOAD_WORDINGS: Readonly<Record<string, Worded>> = {
  "load.schedule": switchWording,
  "load.schedule.apply": calendarWording,
  "lineage.refresh.apply": refreshWording,
  "load.history.extend": always(
    (fields) =>
      `Move the history start for ${String(fields.get("load"))} back to ${String(fields.get("from"))}?`,
    "Older days become available to load. This step loads nothing, deletes nothing, and changes no schedule.",
  ),
  "load.history.start": historyWording,
  "load.history.adopt.apply": adoptWording,
  "load.history.cancel": always(
    (fields) => `Stop the history load ${String(fields.get("id"))}?`,
    "Days it already loaded stay. The rest don’t load.",
    "Dagster starts no more of its runs and stops those queued or running.",
  ),
  "source.add": always(
    (fields) => {
      const runs = cadenceOf(fields);
      return `Turn on ${sourceNamed(fields)}${runs === undefined ? "" : `, running ${runs}`}?`;
    },
    "Its schedule stays off until you switch it on.",
    "Dipper adds it to client.yaml as you, with the settings below, then Dagster reads that file again.",
  ),
  "source.remove": always(
    (fields) => `Turn off ${sourceNamed(fields)}?`,
    "It stops loading new data, and its cleaned tables stop updating. The data it loaded stays, and so does its key. Turning it back on creates a new installation without the old links.",
    "Dipper takes it out of client.yaml as you, then Dagster reads that file again.",
  ),
  "source.data.remove": always(
    (fields) => `Delete the data ${sourceNamed(fields)} loaded?`,
    "Everything it loaded is deleted, and it can't be undone. Turned on again, it loads from the start, as far back as the tool still has its data. Its key stays.",
    "Dipper Connectors deletes its raw tables, its cleaned tables, its record of where it stopped, and its freshness.",
  ),
  "source.key.remove": always(
    (fields) => `Remove the key for ${sourceNamed(fields)}?`,
    "It can't be undone: to turn the source on again, someone enters the key again. Any other source that uses the same key file loses it too.",
    "Dipper deletes it from Dipper Connectors' settings.",
  ),
  "source.pipe.remove": always(
    (fields) => `Unpublish the pipe ${String(fields.get("pipe"))}?`,
    "It stops loading new data. The data it loaded stays, and so does its key. Publishing it again creates a new installation without the old links.",
    "Dipper deletes its file, its Python, and its note of tables for dbt, and takes it out of client.yaml, in one commit as you. Then Dagster reads that file again.",
  ),
  "source.declare": declareWording,
  "source.table.key.check": always(
    (fields) =>
      `Check the key ${listed(textsOf(fields.get("primary_key")))} on ${tableNamed(fields)}, from ${String(fields.get("from"))} to ${String(fields.get("to"))}?`,
    "This reads the table's rows for those days at the source, which bills for the read. It only counts them, and changes nothing.",
  ),
  "source.table.add": always(
    (fields) => `Load the table ${tableNamed(fields)}?`,
    "Its rows arrive the next time the source loads. How the table is kept can't be changed later.",
    "Dipper adds the table to the source in client.yaml as you, with the settings below, then Dagster reads that file again.",
  ),
  "source.table.remove": always(
    (fields) => `Stop loading the table ${tableNamed(fields)}?`,
    "New rows stop arriving. The rows it already loaded stay.",
    "Dipper takes the table out of client.yaml and out of what dbt was told, in one commit as you. Then Dagster reads that file again.",
  ),
  "source.table.data.remove": always(
    (fields) => `Delete the rows the table ${tableNamed(fields)} loaded? It can't be undone.`,
    "Every row and saved copy of it goes. The source's other tables stay as they are.",
  ),
  "source.table.empty.apply": always(
    (fields) =>
      `Delete the ${rowsNamed(fields)} of ${tableNamed(fields)}, which its source has emptied? It can't be undone.`,
    "Dipper checks the source again first, and deletes nothing if it has rows again or the count changed. The table itself stays. Reports keep the old rows until the next load and build.",
  ),
};

/** Publishing a client's own pipe commits it as the person and lets it send its key out. */
const pipeWording = always(
  (fields) =>
    `Publish the pipe ${String(fields.get("name"))}, version ${String(fields.get("version"))}?`,
  "From then on it may send its key to the web addresses its check named. Its schedule stays off until you switch it on. The columns you said hold personal data are marked.",
  "Dipper commits it to the client repo as you, with its Python file if it has one and a note of its tables for dbt, and lists its load in client.yaml.",
);

/** A draft.publish of a client's own pipe has its own words; other kinds take the plain ones. */
export const publishWording: Worded = (input) =>
  isPipeDraft("draft.publish", input) ? pipeWording(input) : undefined;
