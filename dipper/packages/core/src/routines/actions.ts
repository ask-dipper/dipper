// The actions a routine's task may take, each with the words that say what it does
// (concept/routines.md#a-routine-without-ai). Any other command that asks each time is refused, so
// a new destructive one can never run on a timer by accident. Never list one that destroys
// something, changes access, reaches outside Dipper, or changes a routine. A call that can change
// who sees something, as changesWhoSees in auto-allow.ts says, is never one.
import { changesWhoSees, givesOnlySchedule } from "../auto-allow.ts";
import { presetChanges } from "../loads/calendar.ts";
import { RESULTS_DATASET } from "../toolkit/connector-jobs.ts";

type Fields = Readonly<Record<string, unknown>>;
/** What the call does, such as "Publish app sales", or undefined when the task may not make it. */
type Words = (fields: Fields) => string | undefined;

function recordOf(input: unknown): Fields | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return undefined;
  }
  return Object.fromEntries(Object.entries(input));
}

function nonEmpty(fields: Fields, key: string): string | undefined {
  const value = fields[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Words from the text fields named, all of which the call must give. */
function onFields(keys: readonly string[], write: (...values: string[]) => string): Words {
  return (fields) => {
    const values = keys.flatMap((key) => nonEmpty(fields, key) ?? []);
    return values.length === keys.length ? write(...values) : undefined;
  };
}

const onField = (key: string, words: string): Words =>
  onFields([key], (value) => `${words} ${value}`);

const ENCODED_TRAVERSAL = /%2e|%2f|%5c/i;

/** The address, if it is a plain one with nothing in it that could carry data out. */
function plainAddress(raw: string): URL | undefined {
  const head = raw.split("#")[0] ?? "";
  const parsed = head.includes("?") || ENCODED_TRAVERSAL.test(head) ? null : URL.parse(raw);
  return parsed !== null && holdsNoData(parsed) ? parsed : undefined;
}

const holdsNoData = ({ protocol, host, username, password, search, pathname }: URL): boolean =>
  ["http:", "https:"].includes(protocol) &&
  host !== "" &&
  `${username}${password}${search}` === "" &&
  !ENCODED_TRAVERSAL.test(pathname);

/** A page a task may read. */
function webReadWords(fields: Fields): string | undefined {
  const raw = nonEmpty(fields, "url");
  const parsed = raw === undefined ? undefined : plainAddress(raw);
  if (parsed === undefined) {
    return undefined;
  }
  const host = parsed.host.toLowerCase();
  const path = parsed.pathname.replace(/\/+$/, "");
  return path === "" ? `Read pages on ${host}` : `Read ${host}${path}`;
}

function appSetWords(fields: Fields): string | undefined {
  const app = nonEmpty(fields, "app");
  return app === undefined || fields["archived"] !== undefined
    ? undefined
    : `Update settings for app ${app}`;
}

/** A task never accepts failed checks: a person does that each time. */
function appPublishWords(fields: Fields): string | undefined {
  const app = nonEmpty(fields, "app");
  return app === undefined || fields["acknowledge"] !== undefined
    ? undefined
    : `Publish app ${app}`;
}

function pinAddWords(fields: Fields): string | undefined {
  const app = nonEmpty(fields, "app");
  if (app !== undefined) {
    return `Pin app ${app}`;
  }
  const hub = nonEmpty(fields, "hub");
  return hub === undefined ? undefined : `Pin hub ${hub}`;
}

/** The connection in brackets, "" when the call names none, or undefined for one it can't name. */
function connectionWords(fields: Fields): string | undefined {
  if (fields["connection"] === undefined) {
    return "";
  }
  const connection = nonEmpty(fields, "connection");
  return connection === undefined ? undefined : ` (${connection})`;
}

function sourceWords(words: string): Words {
  return (fields) => {
    const source = nonEmpty(fields, "source");
    const connection = connectionWords(fields);
    return source === undefined || connection === undefined
      ? undefined
      : `${words} ${source}${connection}`;
  };
}

function sourceTableAddWords(fields: Fields): string | undefined {
  const source = nonEmpty(fields, "source");
  const table = nonEmpty(fields, "table");
  const connection = connectionWords(fields);
  return source === undefined || table === undefined || connection === undefined
    ? undefined
    : `Add table ${table} to ${source}${connection}`;
}

/** One schedule's cadence or time of day. A calendar, a pause, an undo or a batch is always asked about. */
function presetWords(fields: Fields): string | undefined {
  const [change, ...others] = presetChanges(fields);
  return change === undefined || others.length > 0
    ? undefined
    : `Change how often or when load ${change.load} runs (${change.schedule})`;
}

const ACTIONS: Readonly<Record<string, Words>> = {
  "web.read": webReadWords,
  "draft.publish": onFields(["kind", "name"], (kind, name) => `Publish ${kind} ${name}`),
  "cube.join.add": onFields(["cube", "to"], (cube, to) => `Add join from ${cube} to ${to}`),
  "cube.change": onField("cube", "Change cube"),
  "app.set": appSetWords,
  "app.publish": appPublishWords,
  "hub.save": onField("id", "Save hub"),
  "pin.add": pinAddWords,
  "home.set": () => "Update your Home",
  "home.mirror.refresh": () => "Refresh Home numbers",
  "load.start": onField("load", "Start load"),
  "function.write": onFields(
    ["name", "table"],
    (name, table) => `Write the result of ${name} to ${RESULTS_DATASET}.${table}`,
  ),
  "load.schedule": onFields(
    ["load", "schedule"],
    (load, schedule) => `Switch schedule ${schedule} for load ${load}`,
  ),
  "load.history.extend": onField("load", "Extend history for load"),
  "load.history.start": onField("load", "Load history for"),
  "load.schedule.apply": presetWords,
  "source.declare": onField("load", "Declare raw tables for"),
  "source.add": sourceWords("Turn on source"),
  "source.table.add": sourceTableAddWords,
  "source.set": (fields) =>
    givesOnlySchedule(fields) ? sourceWords("Add schedule for")(fields) : undefined,
};

/** What the call does, or undefined for one a task may not make. */
export function actionWords(command: string, input: unknown): string | undefined {
  const fields = recordOf(input);
  return fields === undefined || changesWhoSees(command, input)
    ? undefined
    : ACTIONS[command]?.(fields);
}
