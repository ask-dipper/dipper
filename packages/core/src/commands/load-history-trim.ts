// The destructive cutoff is confirmed in Dipper and applied only by the named Pipelines job.
import { DBT_BUILD_JOB } from "../loads/pipelines-jobs.ts";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { defineCommand, type Context } from "../command.ts";
import type { OneRun } from "../loads/run-reader.ts";
import { CommandError } from "../errors.ts";
import {
  AFTER_TRIM,
  TRIM_APPLY,
  TRIM_CHECK_JOB,
  TRIM_CHECK_REPORT_STEP,
  TRIM_JOB,
  TRIM_REPORT_STEP,
  trimApplyKey,
} from "../loads/drop-runner.ts";
import { historiesOf, loadsOf } from "../loads/guard.ts";
import { Day, historyGoing } from "../loads/history.ts";
import { TrimPreview, TrimStatus } from "../loads/history-trim.ts";
import {
  checkedRun,
  configureTrim,
  report,
  trimSupport,
} from "../loads/history-trim-configuration.ts";
import { LoadStarted } from "../loads/runner.ts";
import { headCommit } from "../repo/git.ts";
import { withRepoOperationLock } from "../repo/lock.ts";
import type { Placement } from "../sources/placement.ts";
import { historySetting } from "../loads/history-extend.ts";

const Inputs = { load: Type.String(), cutoff: Day };
const RunInput = { run: Type.String({ description: "The history trim run's ID." }) };
const Exclusive = "analytics/exclusive-resource";
const REVIEW_MS = 15 * 60_000;
const TrimReady = Type.Object({
  source: Type.String(),
  cutoff: Day,
  mode: Type.String(),
  reporting_time_zone: Type.String(),
  receipt_run: Type.Optional(Type.String()),
});

function actor(context: Context) {
  return { "dipper/started-by": context.person.email, "dipper/surface": context.surface.name };
}

function jobs(context: Context) {
  const { startTrim, trimBuild, trimRevisions } = context.drops ?? {};
  if (startTrim === undefined || trimBuild === undefined || trimRevisions === undefined) {
    throw new CommandError(
      "not_set_up",
      "Connect to a Pipelines stack that supports history trimming.",
    );
  }
  return { startTrim, trimBuild, trimRevisions };
}

async function trimOf(context: Context, load: string) {
  const history = await historiesOf(context).read(load, context.signal);
  const setting = await historySetting(context, history);
  const support = await trimSupport(context, history, setting?.source.label);
  if (support.resource === undefined || setting === undefined) {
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
  return { ...setting, resource: support.resource };
}

async function revisionOf(context: Context) {
  const revision = await headCommit(context.repoDir);
  if (revision === undefined) {
    throw new CommandError("conflict", "This client has no committed settings to review.");
  }
  return revision;
}

const ORDERS = [
  "An earlier order and its details go even if the order was refunded in the retained period.",
  "Some returning customers will count as new. Order counts restart with retained history, and comparisons against removed years are no longer supported.",
];

export const loadHistoryTrimPreview = defineCommand({
  name: "load.history.trim.preview",
  description:
    "Reviews what a supported source’s history trim would remove, without changing data or reports.",
  guidance:
    "Use for a Developer who wants to remove date-based source data and preserve models. Explain any refusal. Wait for both runs, then read counts and calendar with load.history.trim.status. Show the exact source, cutoff, reporting time zone, counts, and warnings. Ask for confirmation before apply.",
  input: Type.Object(Inputs, { additionalProperties: false }),
  output: TrimPreview,
  effects: "write",
  starts: "run",
  unasked: true,
  role: "developer",
  mcp: false,
  run: async ({ load, cutoff }, context) => {
    const { source, resource } = await trimOf(context, load);
    const revision = await revisionOf(context);
    const tags = actor(context);
    const start = jobs(context).startTrim;
    const projectCheck = await start(
      { job: TRIM_CHECK_JOB, settings: { source: source.label, revision }, tags },
      context.signal,
    );
    const run = await start(
      {
        job: TRIM_JOB,
        settings: { source: source.label, cutoff, mode: "preview" },
        tags: { ...tags, [Exclusive]: resource },
      },
      context.signal,
    );
    return {
      result: {
        run,
        projectCheck,
        warnings: [
          "Dipper removes the older rows from current tables and reports. Dipper cannot restore them.",
          ...(source.label === "shopify_orders" ? ORDERS : []),
        ],
      },
    };
  },
});

function ready(run: OneRun): Static<typeof TrimReady> {
  const fields = report(run, TRIM_REPORT_STEP);
  if (run.status !== "succeeded" || !Value.Check(TrimReady, fields)) {
    const reason = run.reason ?? "Wait for the trim to finish and report its result.";
    const code = reason.includes("The report's shop time zone does not match")
      ? "invalid_input"
      : "conflict";
    throw new CommandError(code, reason);
  }
  return fields;
}

interface Confirm {
  readonly cutoff: string;
  readonly source: Placement;
  readonly preview: string;
  readonly projectCheck: string;
}

function checkPreview(context: Context, confirm: Confirm, preview: OneRun) {
  const fields = ready(preview);
  const age = context.now().getTime() - Date.parse(preview.endedAt ?? "");
  if (
    preview.startedBy !== context.person.email ||
    fields.mode !== "preview" ||
    fields.source !== confirm.source.label ||
    fields.cutoff !== confirm.cutoff ||
    !(age >= 0 && age <= REVIEW_MS)
  ) {
    throw new CommandError(
      "conflict",
      "Use a preview you ran in the last 15 minutes for this source and cutoff.",
    );
  }
  return fields;
}

async function reviewedRevisions(context: Context, id: string) {
  const reviewed = await jobs(context).trimRevisions(id, context.signal);
  if (reviewed === undefined) {
    throw new CommandError("conflict", "The review did not identify the checked client revision.");
  }
  return reviewed;
}

async function verified(context: Context, confirm: Confirm) {
  const preview = await checkedRun(context, confirm.preview, TRIM_JOB);
  const check = await checkedRun(context, confirm.projectCheck, TRIM_CHECK_JOB);
  const fields = checkPreview(context, confirm, preview);
  const checkDetails = report(check, TRIM_CHECK_REPORT_STEP);
  if (
    check.startedBy !== context.person.email ||
    check.status !== "succeeded" ||
    checkDetails["source"] !== fields.source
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
  if (
    previewRev.revision !== checkRev.revision ||
    previewRev.revision !== (await revisionOf(context))
  ) {
    throw new CommandError("conflict", "The client settings changed. Preview the trim again.");
  }
  return fields;
}

export const loadHistoryTrimApply = defineCommand({
  name: "load.history.trim.apply",
  description: "Applies a confirmed preview and removes older rows from the current warehouse.",
  guidance:
    "Ask explicitly first. Name the source, cutoff, time zone, rows and reporting consequences. Once the trim succeeds, start its linked build with load.history.trim.rebuild. Do not say reports have changed until that build succeeds.",
  input: Type.Object(
    { ...Inputs, preview: Type.String(), projectCheck: Type.String() },
    { additionalProperties: false },
  ),
  output: LoadStarted,
  effects: "write",
  starts: "run",
  role: "developer",
  mcp: false,
  run: async ({ load, cutoff, preview, projectCheck }, context) => {
    const { source, first, retainFrom, resource } = await trimOf(context, load);
    if (retainFrom !== undefined && cutoff < retainFrom) {
      throw new CommandError("invalid_input", "A history trim cannot lower the saved cutoff.");
    }
    const confirm = { source, cutoff, preview, projectCheck };
    const start = jobs(context).startTrim;
    await verified(context, confirm);
    if (retainFrom !== cutoff) {
      await configureTrim(context, load, confirm, first);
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
          [Exclusive]: resource,
          [TRIM_APPLY]: trimApplyKey(source.label, cutoff),
        },
      },
      context.signal,
    );
    return { result: { run } };
  },
});

function rowCounts(fields: Readonly<Record<string, string>>) {
  const result: Record<string, number> = {};
  for (const [key, count] of Object.entries(fields)) {
    if (key.startsWith("removed:") && /^\d+$/u.test(count) && Number.isSafeInteger(Number(count))) {
      result[key.slice("removed:".length)] = Number(count);
    }
  }
  return result;
}

async function trimAudit(context: Context, run: OneRun, receipt: string | undefined) {
  if (receipt === undefined) {
    return {};
  }
  const original = receipt === run.id ? run : await context.runs?.get(receipt, context.signal);
  const { startedBy, endedAt } = original ?? {};
  const build = await jobs(context).trimBuild(receipt, context.signal);
  return {
    receipt,
    ...(startedBy === undefined ? {} : { appliedBy: startedBy }),
    ...(endedAt === undefined ? {} : { appliedAt: endedAt }),
    ...(build === undefined ? {} : { build }),
  };
}

export const loadHistoryTrimStatus = defineCommand({
  name: "load.history.trim.status",
  description: "Reads a trim preview or deletion, its row counts and its linked reporting build.",
  guidance:
    "Read the preview's counts before confirmation. For saved trims use the trimRun ID from load.history to show the audit and reporting build, even in a later conversation.",
  input: Type.Object(RunInput, { additionalProperties: false }),
  output: TrimStatus,
  effects: "read",
  role: "developer",
  mcp: false,
  run: async ({ run: id }, context) => {
    const run = await checkedRun(context, id, TRIM_JOB);
    const fields = report(run, TRIM_REPORT_STEP);
    const audit = await trimAudit(context, run, fields["receipt_run"]);
    return {
      result: {
        run,
        rows: rowCounts(fields),
        ...(!Value.Check(TrimReady, fields)
          ? {}
          : { cutoff: fields.cutoff, timeZone: fields.reporting_time_zone }),
        ...audit,
      },
    };
  },
});

export const loadHistoryTrimRebuild = defineCommand({
  name: "load.history.trim.rebuild",
  description:
    "Starts or retries the reporting build linked to a completed trim; it does not remove more data.",
  guidance:
    "After a confirmed apply succeeds, start this build. If the linked build failed, discuss the failure and use retry true when asked. This never repeats the deletion.",
  input: Type.Object(
    { ...RunInput, retry: Type.Optional(Type.Boolean()) },
    { additionalProperties: false },
  ),
  output: LoadStarted,
  effects: "write",
  starts: "run",
  role: "developer",
  mcp: false,
  run: async ({ run: id, retry }, context) => {
    const fields = ready(await checkedRun(context, id, TRIM_JOB));
    const receipt = fields.receipt_run;
    if (receipt === undefined) {
      throw new CommandError("conflict", "This preview has no committed deletion to rebuild from.");
    }
    return withRepoOperationLock(
      context.repoDir,
      "history-rebuild",
      async () => {
        const existing = await jobs(context).trimBuild(receipt, context.signal);
        if (existing !== undefined) {
          if (existing.status !== "failed" && existing.status !== "canceled") {
            return { result: { run: existing } };
          }
          if (retry !== true) {
            throw new CommandError(
              "conflict",
              "The reporting build did not finish. Retry just the build.",
            );
          }
        }
        const reviewed = await reviewedRevisions(context, id);
        const run = await loadsOf(context).start(
          {
            load: DBT_BUILD_JOB,
            settings: { ref: reviewed.buildRevision ?? reviewed.revision },
            tags: { ...actor(context), [AFTER_TRIM]: receipt },
          },
          context.signal,
        );
        return { result: { run } };
      },
      { signal: context.signal },
    );
  },
});
