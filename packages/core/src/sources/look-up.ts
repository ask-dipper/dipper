// Looking up what a connection could load as tables
// (concept/connectors.md#the-tables-of-a-connection). Where Pipelines has a job that lists them
// for a source, Dipper starts it as the person and waits a short while for what it reports. The
// answer is each option's title and the settings that list it under the connection's tables, so
// nobody types an ID.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { LoadRun } from "../loads/runner.ts";
import { pause, runEnded } from "../loads/waiting.ts";
import type { Asked, Looked, TableLookup, TableOption } from "./table-option.ts";

/** How long a command waits for a lookup, which takes a second or two once it starts. */
const WAIT = { ms: 60_000, askEveryMs: 1500 };

/** A lookup as a command answers with it: its run, and the options once the run succeeded. */
export interface Lookup {
  readonly run: LoadRun;
  readonly options?: TableOption[];
}

/** Starts the lookup and reads it until it ends, the wait runs out, or the caller stops waiting. */
export async function readLookup(
  context: Context,
  lookup: Pick<TableLookup, "job" | "entry">,
  asked: Asked["settings"] | string,
): Promise<Looked> {
  const port = context.lookups;
  if (port === undefined) {
    throw new CommandError("not_set_up", "This lookup needs Dagster. Set DIPPER_DAGSTER_URL.");
  }
  if (typeof asked === "string") {
    const existing = await port.read(asked, lookup.entry, context.signal, lookup.job);
    if (existing === undefined) {
      throw new CommandError("not_found", "No matching lookup run. Check its run ID.");
    }
    return existing;
  }
  const tags = {
    "dipper/started-by": context.person.email,
    "dipper/surface": context.surface.name,
  };
  const started = await port.start(lookup.job, asked, tags, context.signal);
  const until = Date.now() + WAIT.ms;
  let latest: Looked = { run: started };
  for (;;) {
    latest = (await port.read(started.id, lookup.entry, context.signal)) ?? latest;
    const left = until - Date.now();
    if (runEnded(latest.run) || left <= 0 || context.signal?.aborted === true) {
      return latest;
    }
    await pause(Math.min(WAIT.askEveryMs, left), context.signal);
  }
}

/**
 * Runs the lookup. Fails with Pipelines' reason when its run failed, and answers with the run
 * alone while it is still queued or running.
 */
export async function lookUp(context: Context, lookup: TableLookup, asked: Asked): Promise<Lookup> {
  const { run, found, reason } = await readLookup(context, lookup, asked.settings);
  if (!runEnded(run)) {
    return { run };
  }
  const options = lookup.options(found, asked);
  if (options === undefined) {
    const why = reason ?? `Its run ${run.status === "canceled" ? "was canceled" : run.status}.`;
    throw new CommandError(
      "upstream",
      `Pipelines couldn't list what ${asked.where} holds (run ${run.id}). ${why}`,
    );
  }
  return { run, options };
}

/** Whether every setting the option names is the same in the table's settings. */
const matches = (option: TableOption, settings: Readonly<Record<string, unknown>>): boolean =>
  Object.entries(option.settings).every(([name, value]) => settings[name] === value);

/**
 * Refuses table settings that name nothing the source's lookup finds, such as a tab the
 * spreadsheet doesn't have, so a load never starts failing on a table just added. A source with
 * no lookup, or settings that don't say where to look, pass.
 */
export async function mustBeAnOption(
  context: Context,
  lookup: TableLookup | undefined,
  { connection, settings }: { connection: string; settings: Readonly<Record<string, unknown>> },
): Promise<void> {
  const from = lookup?.from(settings);
  if (lookup === undefined || from === undefined) {
    return;
  }
  const asked = lookup.asking(connection, from);
  const { run, options } = await lookUp(context, lookup, asked);
  if (options === undefined) {
    throw new CommandError(
      "upstream",
      `The lookup of what ${asked.where} holds is still ${run.status} (run ${run.id}), so nothing changed. Ask again once it ends.`,
    );
  }
  if (!options.some((option) => matches(option, settings))) {
    const titles = options.map(({ title }) => JSON.stringify(title)).join(", ");
    throw new CommandError(
      "invalid_input",
      `Pipelines' lookup found nothing in ${asked.where} with those settings. It holds ${titles}. source.table.options gives each one's settings.`,
    );
  }
}
