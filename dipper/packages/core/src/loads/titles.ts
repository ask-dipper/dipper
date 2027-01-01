// Names people read for loads and their schedules (concept/data-stack.md#loading). Dagster names a
// job `shopify_orders_dlt_load`; the Data health page and the agent say "Shopify orders". The name
// stays what commands take.

import { NON_LOAD_JOBS, RESULTS_JOB } from "../toolkit/connector-jobs.ts";

/** Jobs whose names say how they are built, not what they do. */
const NAMED: Readonly<Record<string, string>> = {
  dbt_build: "Build models",
  [RESULTS_JOB]: "Function results",
  ...NON_LOAD_JOBS,
};

/** Schedules Dipper Connectors names for how they work. */
const SCHEDULES: Readonly<Record<string, string>> = {
  refresh: "Keep up to date",
  lookback: "Nightly catch-up",
  daily_audit: "Daily audit",
  weekly_audit: "Weekly audit",
};

/** Words that aren't written in sentence case. */
const SPELLED: Readonly<Record<string, string>> = {
  ga4: "GA4",
  api: "API",
  dbt: "dbt",
  bigquery: "BigQuery",
  tiktok: "TikTok",
  veracore: "VeraCore",
};

const JOB_ENDING = /_(?:dlt_load|load|job)$/u;

/** What a job's name says it loads, in the name's own words: `shopify_orders`. */
const subjectOf = (job: string): string => job.replace(/^pipe_/u, "").replace(JOB_ENDING, "");

/** `weekly_full_reload` as "Weekly full reload", or "Weekly Full Reload" with every word capitalized. */
function inWords(snake: string, everyWord = false): string {
  return snake
    .split("_")
    .filter((word) => word !== "")
    .map(
      (word, at) =>
        SPELLED[word] ??
        (everyWord || at === 0 ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word),
    )
    .join(" ");
}

/** A connector's name for people, from the name Dipper Connectors' contract gives it: "Google Sheets". */
export const connectorTitle = (connector: string): string => inWords(connector, true);

/** A setting's name for people, such as "API token" for api_token. */
export const settingTitle = (setting: string): string => inWords(setting);

/** A load's name for people, from its Dagster job's name. */
export function loadTitle(job: string): string {
  const subject = subjectOf(job);
  return NAMED[job] ?? (subject === "" ? job : connectorTitle(subject));
}

/**
 * The name of a load whose connection people have named: "VeraCore · East Warehouse", or with its
 * table, "Google Sheets · Supplier Data · Prices". `template` is the job's name in the contract.
 */
export function namedLoadTitle(
  job: string,
  { template, connection, name }: { template: string; connection: string; name: string },
): string {
  const [before = ""] = template.split("<connection>");
  const table = job.slice(before.length + connection.length).replace(JOB_ENDING, "");
  return [connectorTitle(before), name, connectorTitle(table)]
    .filter((part) => part !== "")
    .join(" · ");
}

/** A schedule's name for people: what is left of it without its load's name. */
export function scheduleTitle(schedule: string, job: string): string {
  const subject = subjectOf(job);
  const own = schedule.replace(/^pipe_/u, "").replace(/_schedule$/u, "");
  const left = own.startsWith(`${subject}_`) ? own.slice(subject.length + 1) : own;
  // Dipper Connectors names a schedule for the tool that loads, as in `shopify_orders_dlt_refresh`.
  const rest = left.replace(/^dlt_/u, "");
  if (rest === subject || rest === "") {
    return "Schedule";
  }
  return SCHEDULES[rest] ?? inWords(rest);
}

/** A sensor's name for people: what is left of it without its job's name, such as "After loads". */
export function sensorTitle(sensor: string, job: string): string {
  const own = sensor.replace(/_sensor$/u, "");
  const rest = own.startsWith(`${job}_`) ? own.slice(job.length + 1) : own;
  return rest === "" ? "Sensor" : inWords(rest);
}

/** What a job does, where its name alone says it better than Dagster's description. */
const ABOUT: Readonly<Record<string, string>> = {
  dbt_build: "Turns loaded data into the tables your numbers read.",
  [RESULTS_JOB]: "Saves a table a function worked out. function.write starts it.",
};

/** Whether a Dagster opening line such as "Load google_sheets" only repeats the job's name. */
function isRedundantAbout(job: string, line: string): boolean {
  if (!line.startsWith("Load ")) {
    return false;
  }
  const target = line.slice("Load ".length).replaceAll(".", "_");
  const subject = subjectOf(job);
  return subject === target || subject.startsWith(`${target}_`);
}

/**
 * What a load does, in a line for people: its own line where Dipper has one, a line for a source
 * added here, or else the opening of Dagster's description, which says the rest for developers.
 */
export function loadAbout(job: string, description: string | undefined): string | undefined {
  const known = ABOUT[job];
  if (known !== undefined) {
    return known;
  }
  if (job.startsWith("pipe_")) {
    return "A source added in this Dipper.";
  }
  const [opening] = (description ?? "").split(/[:.\n]/u);
  const line = opening?.trim() ?? "";
  return line === "" || isRedundantAbout(job, line) ? undefined : `${line}.`;
}
