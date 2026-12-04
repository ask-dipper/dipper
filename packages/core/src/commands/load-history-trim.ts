// The destructive cutoff is confirmed in Dipper and applied only by the named Pipelines job.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { parseDocument } from "yaml";
import { defineCommand, type Context } from "../command.ts";
import type { OneRun } from "../dagster/run-reader.ts";
import { CommandError } from "../errors.ts";
import { changeLoadConfiguration } from "../loads/configuration.ts";
import {
  AFTER_TRIM,
  TRIM_APPLY,
  TRIM_CHECK_JOB,
  TRIM_JOB,
  trimApplyKey,
} from "../loads/drop-runner.ts";
import { historiesOf, loadsOf } from "../loads/guard.ts";
import { Day, type LoadHistory } from "../loads/history.ts";
import { TrimPreview, TrimStatus } from "../loads/history-trim.ts";
import { LoadStarted } from "../loads/runner.ts";
import { headCommit } from "../repo/git.ts";
import { withWriteLock } from "../repo/lock.ts";
import { checkBlock } from "../sources/client-yaml.ts";
import { trimResource } from "../sources/library.ts";
import type { Placement } from "../sources/placement.ts";
import { sourceBlock } from "../sources/schedule.ts";
import { historySetting } from "./load-history-extend.ts";

const Inputs = { load: Type.String(), cutoff: Day };
const RunInput = { run: Type.String({ description: "The history trim run's ID." }) };
const Exclusive = "analytics/exclusive-resource";
const REVIEW_MS = 15 * 60_000;
const Block = Type.Record(Type.String(), Type.Unknown());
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

export async function trimSupport(
  context: Context,
  history: LoadHistory,
  source?: string,
): Promise<{ reason: string; resource?: never } | { resource: string; reason?: never }> {
  if (history.days === undefined) {
    return { reason: "A load that reads the whole source has no day-by-day history to trim." };
  }
  if (source === undefined || context.sources === undefined) {
    return { reason: "This load has no matching source settings for its history days." };
  }
  const resource = await trimResource(context.sources, TRIM_JOB, source);
  return resource === undefined
    ? { reason: "This Pipelines release has no date-cutoff rule for this source." }
    : { resource };
}

async function trimOf(context: Context, load: string) {
  const history = await historiesOf(context).read(load, context.signal);
  const setting = await historySetting(context, history);
  const support = await trimSupport(context, history, setting?.source.label);
  if (support.resource === undefined || setting === undefined) {
    throw new CommandError("invalid_input", support.reason ?? "This load has no source settings.");
  }
  if (history.historyLoads.some(({ status }) => status === "running" || status === "canceling")) {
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
    "Reviews what a Shopify history trim would remove, without changing data or reports.",
  guidance:
    "Use for a Developer who wants to remove date-based source data and preserve models. Explain any refusal. Wait for both runs, then read counts and calendar with load.history.trim.status. Show the exact source, cutoff, reporting time zone, counts, and warnings. Ask for confirmation before apply.",
  input: Type.Object(Inputs, { additionalProperties: false }),
  output: TrimPreview,
  effects: "read",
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

async function checkedRun(context: Context, id: string, job: string) {
  const run = await context.runs?.get(id, context.signal);
  if (run?.job !== job) {
    throw new CommandError("not_found", `Dagster has no ${job} run with that ID.`);
  }
  return run;
}

function report(run: OneRun, step: string) {
  return run.reported?.find((each) => each.step === step)?.details ?? {};
}

export async function trimActivity(
  context: Context,
  source: string,
  cutoff: string,
): Promise<Pick<LoadHistory, "trimPending" | "trimRun">> {
  const trimRun = await context.drops?.latestTrim?.(source, cutoff, context.signal);
  if (trimRun === undefined) {
    return { trimPending: true };
  }
  if (trimRun.status === "succeeded") {
    const fields = report(await checkedRun(context, trimRun.id, TRIM_JOB), "trim_history");
    if (
      fields["receipt_run"] !== undefined &&
      fields["source"] === source &&
      fields["cutoff"] === cutoff
    ) {
      return { trimRun };
    }
  }
  return { trimPending: true, trimRun };
}

function ready(run: OneRun): Static<typeof TrimReady> {
  const fields = report(run, "trim_history");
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
  const checkDetails = report(check, "check_history_trim_project");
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

function editFloor(text: string | undefined, source: Placement, first: string, cutoff: string) {
  const block = sourceBlock(text, source.path);
  if (!Value.Check(Block, block) || block["history_start"] !== first) {
    throw new CommandError(
      "conflict",
      "The source's history settings changed. Preview the trim again.",
    );
  }
  const saved = block["retain_from"];
  if (Value.Check(Day, saved) && cutoff < saved) {
    throw new CommandError("invalid_input", "A history trim cannot lower the saved cutoff.");
  }
  const next = first > cutoff ? first : cutoff;
  checkBlock(source, { ...block, history_start: next, retain_from: cutoff });
  const doc = parseDocument(text ?? "");
  doc.setIn([...source.path, "retain_from"], cutoff);
  doc.setIn([...source.path, "history_start"], next);
  return { next, text: doc.toString() };
}

async function configure(context: Context, load: string, confirm: Confirm, first: string) {
  const runner = loadsOf(context);
  const found = (await runner.list(context.signal)).find(({ name }) => name === load);
  if (found === undefined) {
    throw new CommandError("not_found", `Dagster has no load named ${load}.`);
  }
  const reload = async () =>
    runner.reload(
      { location: found.location, settled: (loads) => loads.some(({ name }) => name === load) },
      context.signal,
    );
  const { source, cutoff } = confirm;
  return changeLoadConfiguration(
    context,
    (before) => {
      const changed = editFloor(before, source, first, cutoff);
      return {
        text: changed.text,
        message: `Keep ${source.label} history from ${cutoff}`,
        result: {
          undo: () => {
            throw new CommandError(
              "conflict",
              "The cutoff edit changed during reload; Dipper did not overwrite it.",
            );
          },
          message: `Restore ${source.label} history settings`,
          reload,
          restored: "Dipper restored the previous history settings.",
        },
      };
    },
    async () => {
      try {
        const result = await reload();
        if (!result.ok) {
          return result;
        }
        const read = await historiesOf(context).read(load, context.signal);
        return read.days?.first === (first > cutoff ? first : cutoff)
          ? { result: true }
          : { reason: "Dagster did not expose the reviewed first day." };
      } catch (error) {
        if (error instanceof CommandError) {
          return { reason: error.message };
        }
        throw error;
      }
    },
    "Dipper could not verify the history cutoff",
  );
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
      await configure(context, load, confirm, first);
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
    const fields = report(run, "trim_history");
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
    return withWriteLock(context.repoDir, async () => {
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
          load: "dbt_build",
          settings: { ref: reviewed.buildRevision ?? reviewed.revision },
          tags: { ...actor(context), [AFTER_TRIM]: receipt },
        },
        context.signal,
      );
      return { result: { run } };
    });
  },
});
