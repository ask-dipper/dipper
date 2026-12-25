// Publishes the exact pipe files Dagster checked, turns on the load, then clears the draft.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { changeRepoFile } from "../model/change-repo.ts";
import { clearChecks, Cleared, verifyCheckedFiles } from "../loads/draft-checks.ts";
import { namedVersion, type DraftCall, type DraftStep } from "../drafts/kind.ts";
import { clearPublished, mustBeVersion, readDraft, type Kept } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { Load } from "../loads/runner.ts";
import { PIPE_CHECKING, pipeChecksOf, readyDraft } from "./check-draft.ts";
import type { PipeCheck as Checked } from "../loads/pipe-checks.ts";
import { piiInput, sourceFile, type PiiDecisions } from "../sources/dbt-source.ts";
import { sourceText } from "./declaration.ts";
import { pipeCodeFile, pipeFile, pipeText } from "./draft.ts";
import type { PipeDraft } from "./schema.ts";
import { PIPE_DRAFTS } from "./stored.ts";
import { turnOnPipe } from "./turn-on.ts";
import { mustHaveKeyFor } from "./keys.ts";
import type { RepoFile } from "../repo/files.ts";

/** The latest check, which a publish needs to have loaded this version, with something in it. */
async function passedCheck(context: Context, kept: Kept<PipeDraft>): Promise<Checked> {
  const check = await pipeChecksOf(context).latest(kept.name, context.signal);
  if (check?.version !== kept.version) {
    throw new CommandError(
      "invalid_input",
      `Check version ${String(kept.version)} of ${kept.name} with draft.check before publishing it.`,
    );
  }
  if (check.run.status !== "succeeded" || check.tables.length === 0) {
    throw new CommandError(
      "invalid_input",
      `${kept.name}'s check didn't load (${check.run.status}). A pipe whose check failed isn't published.`,
    );
  }
  return check;
}

/**
 * The pipe's dbt source, which tells dbt about its raw tables: the file and its text, or nothing
 * for a client repo with no dbt project. Throws for decisions that don't fit the check's tables.
 */
async function dbtSourceOf(
  context: Context,
  kept: Kept<PipeDraft>,
  pii: PiiDecisions,
  check: Checked,
): Promise<RepoFile | undefined> {
  const text = sourceText(kept.definition, check.tables, pii);
  const file = await sourceFile(context.repoDir, kept.name);
  return file === undefined ? undefined : { file, text };
}

const PublishPii = piiInput(
  "A pipe's only, which needs it. The columns that hold personal data, such as a name, an email, or an address, by table: { tickets: ['requester_email'], users: [] }. Name every table the check loaded, with an empty list where no column does. Every column left out is decided not to be personal data. Ask the person: never decide for them.",
);

/** The pii decisions a pipe's publish needs. */
function piiOf({ name, extra }: DraftCall): PiiDecisions {
  const raw = extra?.["pii"];
  if (!Value.Check(PublishPii, raw)) {
    throw new CommandError(
      "invalid_input",
      `Publishing the pipe ${name} needs pii: the columns of each table the check loaded that hold personal data, as the person decided.`,
    );
  }
  return raw;
}

/**
 * What draft.publish runs for a pipe, once its key is set for its hosts and its latest check loaded
 * this version: it commits pipes/<pipe>.yaml as the person, with pipes/<pipe>.py when a resource
 * names a Python function, and the pipe's dbt source from the check's tables and the pii
 * decisions; lists it under pipes in client.yaml with its schedule off; and has Dagster load it
 * into raw_<pipe>. The draft then goes, with its check's branch and scratch dataset.
 */
export const sourcePipePublish: DraftStep = {
  extraInput: { pii: Type.Optional(PublishPii) },
  output: Type.Object({
    pipe: Type.String(),
    file: Type.String(),
    code_file: Type.Optional(
      Type.String({ description: "Its Python file, when a resource names a function." }),
    ),
    hosts: Type.Array(Type.String()),
    source_file: Type.Optional(
      Type.String({
        description:
          "The dbt source that declares its raw tables. Missing for a client with no dbt project.",
      }),
    ),
    load: Type.Optional(Load),
    next: Type.String({ description: "What is left to do, in words." }),
    ...Cleared.properties,
  }),
  run: async (call, context) => {
    const { name: pipe } = call;
    const version = namedVersion(call);
    const pii = piiOf(call);
    const kept = await readyDraft(context, pipe, version);
    const check = await passedCheck(context, kept);
    const file = pipeFile(pipe);
    const source = await changeRepoFile(context, file, async (before) => {
      const current = await readDraft(PIPE_DRAFTS, context, pipe);
      mustBeVersion(current, version);
      await mustHaveKeyFor(context, current.definition);
      const text = pipeText(current.definition);
      // The Python file goes with the pipe, and is removed once no resource names a function.
      const code = { file: pipeCodeFile(pipe), text: current.definition.code };
      await verifyCheckedFiles(context.repoDir, check, [{ file, text }, code]);
      // The dbt source is derived from the checked tables and the publish's pii decisions.
      const dbtSource = await dbtSourceOf(context, current, pii, check);
      return {
        text,
        message: `${before === undefined ? "Add" : "Change"} pipe ${pipe}`,
        result: dbtSource,
        also: dbtSource === undefined ? [code] : [code, dbtSource],
      };
    });
    // The draft stays until the load is on, so a publish Dagster refused can be run again.
    const turned = await turnOnPipe(context, kept.definition);
    // Under the write lock, at the version committed: a draft saved since stays, with its checks.
    const gone = await clearPublished(PIPE_DRAFTS, context, kept);
    // Its check passed and is the latest, so none is still running: its branch and scratch go.
    const cleared = gone ? await clearChecks(context, PIPE_CHECKING, pipe) : {};
    const codeFile = kept.definition.code === undefined ? {} : { code_file: pipeCodeFile(pipe) };
    const sourced = source === undefined ? {} : { source_file: source.file };
    return {
      pipe,
      file,
      ...codeFile,
      hosts: kept.definition.hosts,
      ...sourced,
      ...turned,
      ...cleared,
    };
  },
};
