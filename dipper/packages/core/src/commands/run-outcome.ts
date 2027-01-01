// Reads what a run that ended found, for run.get and run.wait (loads/run-outcome.ts).
import { mayRun } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { EMPTY_JOB } from "../loads/drop-runner.ts";
import { readAdoption } from "../loads/history-adopt-report.ts";
import { PIPE_CHECK_JOB, type PipeOutcome } from "../loads/pipe-checks.ts";
import type { ReadRun, RunOutcome } from "../loads/run-outcome.ts";
import type { OneRun } from "../loads/run-reader.ts";
import { runEnded } from "../loads/waiting.ts";
import { checkForPerson, pipeChecksOf } from "../pipes/check-draft.ts";
import { offersDeveloperTools } from "../surface.ts";
import { ADOPT_JOB } from "../toolkit/connector-jobs.ts";
import { FOR_AUTHORS, FOR_DEVELOPERS } from "./roles.ts";
import { emptyOutcome } from "./source-table-empty.ts";

async function pipeOutcome(context: Context, id: string): Promise<PipeOutcome | undefined> {
  const check = await pipeChecksOf(context).read(id, context.signal);
  if (check === undefined) {
    return undefined;
  }
  const { run: _run, ...found } = checkForPerson(check, context);
  return { kind: "pipe", ...found };
}

/** Each job whose runs have an outcome, who may read it, and how. */
const READERS = new Map<
  string,
  {
    readonly gate: typeof FOR_DEVELOPERS | typeof FOR_AUTHORS;
    readonly read: (context: Context, run: OneRun) => Promise<RunOutcome | undefined>;
  }
>([
  [
    ADOPT_JOB,
    {
      gate: FOR_DEVELOPERS,
      read: async (context, run) => (await readAdoption(context, run)).outcome,
    },
  ],
  [EMPTY_JOB, { gate: FOR_DEVELOPERS, read: async (_, run) => Promise.resolve(emptyOutcome(run)) }],
  [
    PIPE_CHECK_JOB,
    { gate: FOR_AUTHORS, read: async (context, run) => pipeOutcome(context, run.id) },
  ],
]);

/** The run, with what it found in place of its steps' cut reports, for someone who may read that. */
export async function withOutcome(context: Context, run: OneRun): Promise<ReadRun> {
  const reader = READERS.get(run.job);
  if (
    reader === undefined ||
    !runEnded(run) ||
    !mayRun(context.person, reader.gate) ||
    !offersDeveloperTools(context.surface)
  ) {
    return run;
  }
  const outcome = await reader.read(context, run);
  if (outcome === undefined) {
    return run;
  }
  const { reported: _reported, eventsTruncated: _cut, ...shown } = run;
  return { ...shown, outcome };
}
