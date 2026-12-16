// What the agent asks before it changes a load's schedule or loads its history, in Dipper's own
// words: which schedule or days, and what changes (concept/data-stack.md#schedules,
// concept/data-stack.md#history).
import { cadenceInWords, listed } from "@dipper/core";
import { fieldsOf, isPipeDraft } from "../conversations/write-input.ts";
import type { WritePreview } from "../runtime.ts";
import type { Worded, Wording } from "./approval.ts";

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

/** Changing how often a load's schedule runs, which commits client.yaml as the person. */
function cadenceWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const [load, schedule, cadence] = [
    fields.get("load"),
    fields.get("schedule"),
    fields.get("cadence"),
  ];
  const words = cadenceInWords(String(cadence)).toLowerCase();
  return {
    question: `Run ${String(load)} ${words}, on the schedule ${String(schedule)}?`,
    allowing:
      "Dipper commits the change to client.yaml as you, then Dagster loads it again. Whether the schedule is on stays as it was. Takes effect straight away.",
  };
}

/** Changing the time of day a daily or weekly load runs, which commits client.yaml as the person. */
function timeWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const [load, schedule, at] = [fields.get("load"), fields.get("schedule"), fields.get("at")];
  return {
    question: `Start ${String(load)} at ${String(at)}, on the schedule ${String(schedule)}?`,
    allowing:
      "The time is in the schedule's time zone. Dipper commits the change to client.yaml as you, then Dagster loads it again. Whether the schedule is on stays as it was. Takes effect straight away.",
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

/** Extending which days a load can backfill, without starting any runs. */
function historyExtendWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  return {
    question: `Move the history start for ${String(fields.get("load"))} back to ${String(fields.get("from"))}?`,
    allowing:
      "Older days become available to load. This does not start a backfill, delete data, or change any schedule.",
  };
}

/** Stopping a history load. */
function historyCancelWording(input: unknown): Wording {
  return {
    question: `Stop the history load ${String(fieldsOf(input).get("id"))}?`,
    allowing:
      "Dagster starts no more of its runs and stops those queued or running. Days it already loaded stay loaded. Takes effect straight away.",
  };
}

/** Turning a source on, which commits client.yaml as the person. */
function sourceWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const cadence = fields.get("cadence");
  const runs =
    typeof cadence === "string" ? `, running ${cadenceInWords(cadence).toLowerCase()}` : "";
  const connection = fields.get("connection");
  const named = typeof connection === "string" ? `.${connection}` : "";
  return {
    question: `Turn on ${String(fields.get("source"))}${named}${runs}?`,
    allowing:
      "Dipper adds it to client.yaml as you, with the settings shown, then Dagster loads it again. Its schedule stays off until you switch it on.",
  };
}

/** Turning a source off, which commits client.yaml as the person. */
function sourceOffWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const connection = fields.get("connection");
  const named = typeof connection === "string" ? `.${connection}` : "";
  return {
    question: `Turn off ${String(fields.get("source"))}${named}?`,
    allowing:
      "Dipper takes it out of client.yaml as you, then Dagster loads it again. Its load and schedule stop, and its cleaned tables stop updating. The data it loaded stays, and so does its key.",
  };
}

/** Deleting what a source loaded, which Pipelines does and can't be undone. */
function dataRemoveWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const connection = fields.get("connection");
  const named = typeof connection === "string" ? `.${connection}` : "";
  return {
    question: `Delete the data ${String(fields.get("source"))}${named} loaded?`,
    allowing:
      "Pipelines deletes its raw tables, its cleaned tables, its record of where it stopped, and its freshness. It can't be undone: turned on again, it loads from the start, as far back as the tool still has its data. Its key stays.",
  };
}

/** Removing a source's key, which deletes its settings file and can't be undone. */
function keyRemoveWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const connection = fields.get("connection");
  const named = typeof connection === "string" ? `.${connection}` : "";
  return {
    question: `Remove the key for ${String(fields.get("source"))}${named}?`,
    allowing:
      "Dipper deletes it from Pipelines' settings, for every source that reads the same file. It can't be undone: to turn such a source on again, enter the key again in its form.",
  };
}

/** A source's first schedule, which commits client.yaml as the person. */
function firstScheduleWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  const cadence = fields.get("cadence");
  const runs =
    typeof cadence === "string" ? cadenceInWords(cadence).toLowerCase() : "on a schedule";
  const connection = fields.get("connection");
  const named = typeof connection === "string" ? `.${connection}` : "";
  return {
    question: `Give ${String(fields.get("source"))}${named} a schedule, running ${runs}?`,
    allowing:
      "Dipper adds the schedule to client.yaml as you, then Dagster loads it again. The schedule stays off until you switch it on.",
  };
}

/** Publishing a client's own pipe, which commits it as the person and lets it send its key out. */
function pipeWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  return {
    question: `Publish the pipe ${String(fields.get("name"))}, version ${String(fields.get("version"))}?`,
    allowing:
      "Dipper commits it to the client repo as you, with its Python file if it has one and a note of its tables for dbt, marking the columns you said hold personal data, and lists its load in client.yaml, with its schedule off. From then on it may send its key to the hosts its check named.",
  };
}

/** Unpublishing a client's own pipe, which deletes its files in one commit as the person. */
function pipeOffWording(input: unknown): Wording {
  return {
    question: `Unpublish the pipe ${String(fieldsOf(input).get("pipe"))}?`,
    allowing:
      "Dipper deletes its file, its Python, and its note of tables for dbt, and takes it out of client.yaml, in one commit as you, then Dagster loads the client again. Its load and schedule stop. The data it loaded stays, and so does its key.",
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

/** The table a source.table.* command names, as the person reads it: prices of google_sheets.catalog. */
function tableNamed(fields: ReadonlyMap<string, unknown>): string {
  const connection = fields.get("connection");
  const of = typeof connection === "string" ? `.${connection}` : "";
  return `${String(fields.get("table"))} of ${String(fields.get("source"))}${of}`;
}

/** Adding a table to a source that is on, which commits client.yaml as the person. */
function tableAddWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  return {
    question: `Load the table ${tableNamed(fields)}?`,
    allowing:
      "Dipper adds the table to the source in client.yaml as you, with the settings shown, then Dagster loads the client again. A setting that says how the table is kept can't be changed later. Nothing loads until its load next runs.",
  };
}

/** Removing a table, which commits client.yaml and the dbt source file as the person. */
function tableRemoveWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  return {
    question: `Stop loading the table ${tableNamed(fields)}?`,
    allowing:
      "Dipper takes the table out of client.yaml and out of what dbt was told, in one commit as you, then Dagster loads the client again. The rows it already loaded stay in the warehouse.",
  };
}

/** Deleting a removed table's rows, which can't be undone. */
function tableDataRemoveWording(input: unknown): Wording {
  const fields = fieldsOf(input);
  return {
    question: `Delete the rows the table ${tableNamed(fields)} loaded? It can't be undone.`,
    allowing:
      "Dipper starts the job that deletes the removed table, with every row and kept copy in it. The source's other tables are untouched.",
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
  "load.history.extend": historyExtendWording,
  "load.history.start": historyWording,
  "load.history.cancel": historyCancelWording,
  "source.add": sourceWording,
  "source.remove": sourceOffWording,
  "source.data.remove": dataRemoveWording,
  "source.key.remove": keyRemoveWording,
  "source.schedule.add": firstScheduleWording,
  "source.pipe.remove": pipeOffWording,
  "source.declare": declareWording,
  "source.table.add": tableAddWording,
  "source.table.remove": tableRemoveWording,
  "source.table.data.remove": tableDataRemoveWording,
  "load.cadence.set": cadenceWording,
  "load.time.set": timeWording,
};

/** A draft.publish of a client's own pipe has its own words; other kinds take the plain ones. */
export const publishWording: Worded = (input) =>
  isPipeDraft("draft.publish", input) ? pipeWording(input) : undefined;
