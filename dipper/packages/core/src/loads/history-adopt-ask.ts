// Turns the copied days a person names for a load into what Dipper Connectors' job takes, and
// refuses what Dipper can already see is wrong. The job checks the tables themselves.
import { addDays } from "@dipper/contracts";
import type { Context } from "../command.ts";
import type { SourceSetup } from "../config.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError, required } from "../errors.ts";
import { clientBlocks, type ClientBlocks } from "../toolkit/client-yaml.ts";
import { ADOPT_JOB, adoptionProblems, type AdoptSettings } from "../toolkit/connector-jobs.ts";
import { presetOfLoad, readHistoryAdoption, readLibrary } from "../toolkit/library.ts";
import {
  hasPerTableLoads,
  loadNameForTable,
  placementOf,
  type Placement,
} from "../toolkit/placement.ts";
import { readClientYaml } from "./current.ts";
import { historiesOf, namedLoad } from "./guard.ts";
import type { AdoptAsk } from "./history-adopt.ts";
import { historyDaysIn } from "./history-plan.ts";
import { historyGoing, type HistoryDays, type HistorySpan, type LoadHistory } from "./history.ts";
import { connectionsIn } from "./load-owner.ts";

const invalid = (message: string): CommandError => new CommandError("invalid_input", message);

/** Refuses where the workspace's Dipper Connectors has no such job, or one Dipper can't use. */
async function mustSupport(setup: SourceSetup): Promise<void> {
  const published = await readHistoryAdoption(setup);
  if (published === undefined) {
    throw new CommandError(
      "not_set_up",
      `This workspace's Dipper Connectors has no ${ADOPT_JOB} job, so copied history can't be recorded here yet. Whoever hosts the workspace upgrades Dipper Connectors to a release that has it.`,
    );
  }
  const [problem] = adoptionProblems(published);
  if (problem !== undefined) {
    throw new CommandError(
      "not_set_up",
      `This Dipper can't use this workspace's Dipper Connectors to record copied history: ${problem} Whoever hosts the workspace updates both to releases that work together.`,
    );
  }
}

/** Whether load.history can offer to record copied days: the load is kept by day and the job is there. */
export async function canAdopt(context: Context, history: LoadHistory): Promise<boolean> {
  if (
    history.days === undefined ||
    context.adoptions === undefined ||
    context.sources === undefined
  ) {
    return false;
  }
  try {
    await mustSupport(context.sources);
    const presets = await readLibrary(context.sources);
    return presetOfLoad(presets, history.load) !== undefined;
  } catch (error) {
    if (error instanceof CommandError) {
      return false;
    }
    throw error;
  }
}

/** The one table a load loads, for a source with a load for each table, such as BigQuery. */
function ownTable(load: string, placement: Placement, blocks: ClientBlocks): string | undefined {
  return hasPerTableLoads(placement)
    ? blocks
        .namesUnder([...placement.path, "tables"])
        .find((table) => loadNameForTable(placement, table) === load)
    : undefined;
}

async function sourceOf(
  context: Context,
  setup: SourceSetup,
  load: string,
): Promise<{ label: string; only: string | undefined }> {
  const preset = presetOfLoad(await readLibrary(setup), load);
  if (preset === undefined) {
    throw invalid(
      `${load} isn't one of Dipper Connectors' sources, so its copied history can't be recorded.`,
    );
  }
  const blocks = clientBlocks(await readClientYaml(context));
  const placement = placementOf(preset, connectionsIn(blocks)(preset, load));
  if (!blocks.has(placement.path)) {
    throw invalid(`${placement.label} is off. Turn it on, with its schedule off, first.`);
  }
  return { label: placement.label, only: ownTable(load, placement, blocks) };
}

function tablesOf(asked: readonly string[] | undefined, only: string | undefined): string[] {
  const tables = [...new Set(asked)].toSorted();
  if (only === undefined) {
    return tables;
  }
  if (tables.some((table) => table !== only)) {
    throw invalid(`This load only loads ${only}. Name another table's own load for that table.`);
  }
  return [only];
}

/** A date the calendar has, such as 2026-02-28 and never 2026-02-30. */
function mustBeDay(day: string): void {
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    throw invalid(`${day} isn't a date.`);
  }
}

function mustBeSpan({ from, to }: HistorySpan): void {
  mustBeDay(from);
  mustBeDay(to);
  if (from > to) {
    throw invalid(`${from} is after ${to}.`);
  }
}

const daysIn = (span: HistorySpan): string[] =>
  Array.from({ length: historyDaysIn(span) }, (_, index) => addDays(span.from, index));

/** The days to leave out, one by one as the job takes them, all inside the copy's days. */
function leftOut({ from, to, leaveOut = [] }: AdoptAsk): string[] {
  for (const span of leaveOut) {
    mustBeSpan(span);
    if (span.from < from || span.to > to) {
      throw invalid(`${span.from} to ${span.to} is outside ${from} to ${to}.`);
    }
  }
  return [...new Set(leaveOut.flatMap(daysIn))].toSorted();
}

function mustFit({ from, to }: AdoptAsk, { first, last }: HistoryDays): void {
  mustBeSpan({ from, to });
  if (from < first) {
    throw invalid(
      `This load's history starts on ${first}. Move it back with load.history.extend, or start from that day.`,
    );
  }
  // The history's last day is today, which no copy holds in full.
  if (to >= last) {
    throw invalid(`The last day must have ended, so it must be before ${last}.`);
  }
}

async function mustBeIdle(context: Context, history: LoadHistory): Promise<void> {
  if (history.historyLoads.some(historyGoing)) {
    throw new CommandError(
      "conflict",
      "Wait for this load's history load to finish or stop it first.",
    );
  }
  const active = await context.runs?.active(context.signal);
  if (active?.runs.some(({ job }) => job === history.load) === true) {
    throw new CommandError("conflict", "Wait for this load's queued or running runs to finish.");
  }
}

export interface Adoption {
  readonly source: string;
  /** How many days it checks or records: the copy's days without those left out. */
  readonly days: number;
  readonly settings: AdoptSettings;
  /** Whether the person named tables of a load that has others, which may then lack these days. */
  readonly someTables: boolean;
  /** The same for the same source, days and tables, so an apply can be matched to its preview. */
  readonly asked: string;
}

/** What to ask the job, without its mode, once the load, its days and its toolkit allow it. */
export async function adoptionFor(context: Context, ask: AdoptAsk): Promise<Adoption> {
  const setup = required(
    context.sources,
    "This Dipper has no Dipper Connectors contract to read, so it can't record copied history.",
  );
  await mustSupport(setup);
  const { name } = await namedLoad(context, ask.load);
  const { label, only } = await sourceOf(context, setup, name);
  const history = await historiesOf(context).read(name, context.signal);
  if (history.days === undefined) {
    throw invalid(
      `${name} reads its source in full each time, so it has no days to record. Start it with load.start instead.`,
    );
  }
  mustFit(ask, history.days);
  const out = leftOut(ask);
  const days = historyDaysIn(ask) - out.length;
  if (days === 0) {
    throw invalid("Every day is left out, so there is nothing to record.");
  }
  await mustBeIdle(context, history);
  const tables = tablesOf(ask.tables, only);
  const settings = {
    source: label,
    first_day: ask.from,
    last_day: ask.to,
    ...(tables.length === 0 ? {} : { tables: tables.join(",") }),
    ...(out.length === 0 ? {} : { leave_out: out.join(",") }),
  };
  return {
    source: label,
    days,
    settings,
    someTables: only === undefined && tables.length > 0,
    asked: hashOf(JSON.stringify(settings)),
  };
}
