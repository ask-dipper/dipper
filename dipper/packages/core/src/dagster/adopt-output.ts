// Reads what a run of Dipper Connectors' source_history_adopt job was asked and what it reported. An
// apply logs an event for each day of each table before its report, so a long history's report can lie
// beyond the events Dipper reads. Its settings still say it was an apply, whose days are recorded.
import Type from "typebox";
import { Value } from "typebox/value";
import { parse } from "yaml";
import { CommandError } from "../errors.ts";
import { ADOPT_ASKED, type AdoptOutput } from "../loads/history-adopt-runner.ts";
import { ADOPT_JOB, ADOPT_REPORT_STEP } from "../toolkit/connector-jobs.ts";
import type { Ask } from "./ask.ts";
import { Nullable, tagValue } from "./reply.ts";
import { integerText } from "./run-events.ts";
import { stepOutput } from "./runs.ts";

const ASKED = `query AdoptAsked($id: ID!) {
  runOrError(runId: $id) {
    __typename
    ... on Run { runConfigYaml tags { key value } }
  }
}`;

const Asked = Type.Object({
  runOrError: Type.Object({
    __typename: Type.String(),
    runConfigYaml: Nullable(Type.String()),
    tags: Type.Optional(Type.Array(Type.Object({ key: Type.String(), value: Type.String() }))),
  }),
});

const Config = Type.Object({
  ops: Type.Object({
    [ADOPT_REPORT_STEP]: Type.Object({
      config: Type.Object({ mode: Type.Enum(["preview", "apply"]) }),
    }),
  }),
});

function modeOf(yaml: string | null | undefined): AdoptOutput["mode"] {
  const config: unknown = typeof yaml === "string" ? parse(yaml) : undefined;
  return Value.Check(Config, config) ? config.ops[ADOPT_REPORT_STEP].config.mode : undefined;
}

const STEPS = new Map([[ADOPT_JOB, ADOPT_REPORT_STEP]]);

/** The whole report, where run.get cuts long values and drops empty ones. */
async function detailsOf(
  ask: Ask,
  id: string,
  signal: AbortSignal | undefined,
): Promise<AdoptOutput["details"]> {
  const { output } = (await stepOutput(ask, { id, steps: STEPS }, signal)) ?? {};
  if (output === undefined) {
    return undefined;
  }
  const entries = (output.metadataEntries ?? []).flatMap((entry) => {
    const value = entry.text ?? integerText(entry);
    return value === undefined ? [] : [[entry.label, value] as const];
  });
  return Object.fromEntries(entries);
}

export async function adoptOutput(
  ask: Ask,
  id: string,
  signal?: AbortSignal,
): Promise<AdoptOutput> {
  const { runOrError: run } = await ask({ query: ASKED, variables: { id }, signal }, Asked);
  const asked = tagValue(run.tags, ADOPT_ASKED);
  const mode = modeOf(run.runConfigYaml);
  const known = {
    ...(asked === undefined ? {} : { asked }),
    ...(mode === undefined ? {} : { mode }),
  };
  try {
    const details = await detailsOf(ask, id, signal);
    return details === undefined ? known : { ...known, details };
  } catch (error) {
    // What an apply recorded stands whether or not its counts can be read.
    if (mode === "apply" && error instanceof CommandError) {
      return known;
    }
    throw error;
  }
}
