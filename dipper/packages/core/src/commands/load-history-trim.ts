// The destructive cutoff is confirmed in Dipper and applied only by the named Dipper Connectors job.
import Type from "typebox";
import { defineCommand, type Context } from "../command.ts";
import type { OneRun } from "../loads/run-reader.ts";
import { CommandError } from "../errors.ts";
import {
  TRIM_APPLY,
  TRIM_WARNINGS,
  TRIM_CHECK_JOB,
  TRIM_JOB,
  trimApplyKey,
} from "../loads/drop-runner.ts";
import { actor, historiesOf, namedLoad, trimJobsOf } from "../loads/guard.ts";
import { Day } from "../dates/calendar.ts";
import { historyGoing } from "../loads/history.ts";
import { rebuildAfterTrim } from "../loads/history-trim-build.ts";
import {
  ready,
  reviewedRevisions,
  warningsDigest,
  trimStatus,
  readTrimRun,
  readProjectCheck,
} from "../loads/history-trim-report.ts";
import { TrimPreview, TrimStatus } from "../loads/history-trim.ts";
import { configureTrim, trimSupport } from "../loads/history-trim-configuration.ts";
import { reviewedByCaller } from "../loads/reviewed-run.ts";
import { LoadStarted } from "../loads/runner.ts";
import { headCommit } from "../repo/git.ts";
import type { Placement } from "../toolkit/placement.ts";
import { historySetting, planHistoryTrim } from "../loads/history-settings.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const Inputs = {
  load: Type.String(),
  cutoff: {
    ...Day,
    description: "The first day to keep, as YYYY-MM-DD in the client's reporting time zone.",
  },
};
const RunInput = { run: Type.String({ description: "The history trim run's ID." }) };

async function trimOf(context: Context, load: string) {
  const found = await namedLoad(context, load);
  const history = await historiesOf(context).read(load, context.signal);
  const setting = await historySetting(context, history);
  const support = trimSupport(history, setting);
  if (support.warnings === undefined || setting === undefined) {
    throw new CommandError("invalid_input", support.reason ?? "This load has no source settings.");
  }
  if (history.historyLoads.some(historyGoing)) {
    throw new CommandError(
      "conflict",
      "Wait for this source's history load to finish or stop it first.",
    );
  }
  const active = await context.runs?.active(context.signal);
  if (active?.runs.some((each) => each.job === load) === true) {
    throw new CommandError("conflict", "Wait for this source's queued or running loads to finish.");
  }
  return { ...setting, warnings: support.warnings, found };
}

async function revisionOf(context: Context) {
  const revision = await headCommit(context.repoDir);
  if (revision === undefined) {
    throw new CommandError("conflict", "This client has no committed settings to review.");
  }
  return revision;
}

export const loadHistoryTrimPreview = defineCommand({
  name: "load.history.trim.preview",
  description:
    "Reviews what a supported source’s history trim would remove, without changing data or reports.",
  guidance:
    "Use for a Developer who wants to remove date-based source data and preserve models. Explain any refusal. Wait for both runs, then read counts and calendar with load.history.trim.status. Show the exact source, cutoff, reporting time zone, counts, and warnings before apply. The chat asks them to confirm it.",
  input: Type.Object(Inputs, { additionalProperties: false }),
  output: TrimPreview,
  effects: "write",
  starts: "run",
  unasked: true,
  ...FOR_DEVELOPERS,
  run: async ({ load, cutoff }, context) => {
    const { source, warnings } = await trimOf(context, load);
    const revision = await revisionOf(context);
    const tags = actor(context);
    const start = trimJobsOf(context).startTrim;
    const projectCheck = await start(
      { job: TRIM_CHECK_JOB, settings: { source: source.label, revision }, tags },
      context.signal,
    );
    const run = await start(
      {
        job: TRIM_JOB,
        settings: { source: source.label, cutoff, mode: "preview" },
        tags: { ...tags, [TRIM_WARNINGS]: warningsDigest(warnings) },
      },
      context.signal,
    );
    return {
      result: {
        run,
        projectCheck,
        warnings: [
          "Dipper removes the older rows from current tables and reports. Dipper cannot restore them.",
          ...warnings,
        ],
      },
    };
  },
});

interface Confirm {
  readonly cutoff: string;
  readonly source: Placement;
  readonly warnings: readonly string[];
  readonly preview: string;
  readonly projectCheck: string;
}

function checkPreview(context: Context, confirm: Confirm, preview: OneRun) {
  const fields = ready(preview);
  if (
    !reviewedByCaller(context, preview, fields.mode) ||
    fields.source !== confirm.source.label ||
    fields.cutoff !== confirm.cutoff
  ) {
    throw new CommandError(
      "conflict",
      "Use a preview you ran in the last 15 minutes for this source and cutoff.",
    );
  }
  return fields;
}

async function verified(context: Context, confirm: Confirm) {
  const preview = await readTrimRun(context, confirm.preview);
  const { run: check, source } = await readProjectCheck(context, confirm.projectCheck);
  const fields = checkPreview(context, confirm, preview);
  if (
    check.startedBy !== context.person.email ||
    check.status !== "succeeded" ||
    source !== fields.source
  ) {
    throw new CommandError(
      "conflict",
      check.reason ?? "Wait for the reporting project check for this preview to succeed.",
    );
  }
  const [previewRev, checkRev] = await Promise.all([
    reviewedRevisions(context, preview.id),
    reviewedRevisions(context, check.id),
  ]);
  if (previewRev.warningsDigest !== warningsDigest(confirm.warnings)) {
    throw new CommandError("conflict", "Preview the trim again to review the current warnings.");
  }
  if (
    previewRev.revision !== checkRev.revision ||
    previewRev.revision !== (await revisionOf(context))
  ) {
    throw new CommandError("conflict", "The client settings changed. Preview the trim again.");
  }
  return fields;
}

const TrimStarted = Type.Object({
  ...LoadStarted.properties,
  next: Type.String({ description: "What happens once the trim succeeds, and who starts it." }),
});

const AFTER_TRIM =
  "Reports keep the older rows until the linked reporting build succeeds. The web server starts that build within a minute of the trim succeeding. With no web server running, start it with load.history.trim.rebuild and this run's ID, or schedule.run for trim_builds.";

export const loadHistoryTrimApply = defineCommand({
  name: "load.history.trim.apply",
  description: "Applies a confirmed preview and removes older rows from the current warehouse.",
  guidance:
    "Only after the person has seen the preview and asked for the removal. The chat asks them to confirm; anywhere else, ask explicitly first. Name the source, cutoff, time zone, rows and reporting consequences. Dipper starts the linked reporting build after the trim succeeds. Do not say reports have changed until that build succeeds.",
  input: Type.Object(
    { ...Inputs, preview: Type.String(), projectCheck: Type.String() },
    { additionalProperties: false },
  ),
  output: TrimStarted,
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ load, cutoff, preview, projectCheck }, context) => {
    const setting = await trimOf(context, load);
    const edit = planHistoryTrim(setting, cutoff);
    const { source, warnings } = setting;
    const confirm = { source, cutoff, preview, projectCheck, warnings };
    const start = trimJobsOf(context).startTrim;
    await verified(context, confirm);
    if (edit !== undefined) {
      await configureTrim(context, setting.found, edit);
    }
    const run = await start(
      {
        job: TRIM_JOB,
        settings: {
          source: source.label,
          cutoff,
          mode: "apply",
          preview_run_id: preview,
          project_check_run_id: projectCheck,
        },
        tags: {
          ...actor(context),
          [TRIM_APPLY]: trimApplyKey(source.label, cutoff),
        },
      },
      context.signal,
    );
    return { result: { run, next: AFTER_TRIM } };
  },
});

export const loadHistoryTrimStatus = defineCommand({
  name: "load.history.trim.status",
  description: "Reads a trim preview or deletion, its row counts and its linked reporting build.",
  guidance:
    "Read the preview's counts before confirmation. For saved trims use the trimRun ID from load.history to show the audit and reporting build, even in a later conversation.",
  input: Type.Object(RunInput, { additionalProperties: false }),
  output: TrimStatus,
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async ({ run: id }, context) => ({ result: await trimStatus(context, id) }),
});

export const loadHistoryTrimRebuild = defineCommand({
  name: "load.history.trim.rebuild",
  description:
    "Starts or retries the reporting build linked to a completed trim; it does not remove more data.",
  guidance:
    "Dipper starts the linked build after a confirmed apply succeeds. If it failed, discuss the failure and use retry true when asked. This never repeats the deletion.",
  input: Type.Object(
    { ...RunInput, retry: Type.Optional(Type.Boolean()) },
    { additionalProperties: false },
  ),
  output: LoadStarted,
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ run, retry }, context) => ({
    result: { run: await rebuildAfterTrim(context, run, retry === true) },
  }),
});
