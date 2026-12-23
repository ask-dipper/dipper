// Dipper prepares the files. Only the host can switch the catalog and restart readers.
import { createHash } from "node:crypto";
import Type, { type Static } from "typebox";
import { defineCommand, type Context } from "../command.ts";
import type { LakeOperation, LakeJob } from "../dagster/lake-moves.ts";
import { CommandError } from "../errors.ts";
import { actor, listedLoads } from "../loads/guard.ts";
import { DBT_BUILD_JOB } from "../loads/pipelines-jobs.ts";
import { LoadRun } from "../loads/run.ts";
import { runsOf } from "../loads/waiting.ts";
import { withWriteLock } from "../repo/lock.ts";
import { canMoveLake } from "../sources/library.ts";
import { sourcesOf } from "../sources/setup.ts";
import { FOR_DEVELOPERS } from "./roles.ts";

const Direction = Type.Enum(["bucket", "disk"], {
  description: "Prepare a copy in the configured bucket or prepare a rollback to disk.",
});
type Direction = Static<typeof Direction>;
const JOBS: Record<Direction, LakeJob> = { bucket: "lake_move", disk: "lake_rollback" };
const Version = Type.String({
  pattern: "^[0-9]{13}\\.[a-f0-9]{64}$",
  description: "The version lake.move.preview returned for this direction in the last 15 minutes.",
});
const REVIEW_MS = 15 * 60_000;
const NEXT =
  "Check the run in Runs. After verification, the host must schedule a cutover, check the readers and finish before writes resume. The running lake has not switched.";

async function checkQueue(context: Context) {
  const { runs } = await runsOf(context).active(context.signal);
  if (!runs.length) {
    return;
  }
  const move = runs.find((run) => run.job === JOBS.bucket || run.job === JOBS.disk);
  const build = runs.find((run) => run.job === DBT_BUILD_JOB || run.backfill === true);
  const blocker = move ?? build ?? (await activeLoad(context, runs));
  if (blocker) {
    throw new CommandError(
      "conflict",
      `Wait for the queued or running lake operation or load ${blocker.id} to finish. Check run.list, then preview again.`,
    );
  }
}

async function activeLoad(context: Context, runs: { job: string; id: string }[]) {
  const loads = new Set((await listedLoads(context)).map((load) => load.name));
  return runs.find((run) => loads.has(run.job));
}

async function operation(context: Context, direction: Direction) {
  if (
    context.warehouse?.kind !== "ducklake" ||
    !context.lakeMoves ||
    !(await canMoveLake(sourcesOf(context)))
  ) {
    throw new CommandError(
      "not_set_up",
      "Lake moves need DuckLake, Dagster and a Pipelines release that supports both move and rollback.",
    );
  }
  const selected = await context.lakeMoves(JOBS[direction], context.signal);
  await checkQueue(context);
  return selected;
}

// A revision check, never a substitute for the command's role check or the person's confirmation.
function versionOf(context: Context, direction: Direction, job: LakeOperation, issued: number) {
  const target = [
    context.repoDir,
    context.person.email,
    context.surface.name,
    direction,
    job.location,
    job.repository,
    issued,
  ];
  return `${String(issued)}.${createHash("sha256").update(JSON.stringify(target)).digest("hex")}`;
}

export const lakeMovePreview = defineCommand({
  name: "lake.move.preview",
  description:
    "Checks whether a developer can prepare a DuckLake copy to the configured bucket or back to disk. Shows what the host must do next. Starts nothing.",
  guidance:
    "Show the direction, what stays live, the host's hold and how to roll back. Ask separately before starting. Never ask for a path or credentials.",
  example: { direction: "bucket" },
  input: Type.Object({ direction: Direction }, { additionalProperties: false }),
  output: Type.Object({
    direction: Direction,
    version: Version,
    preparation: Type.String(),
    cutover: Type.String(),
    rollback: Type.String(),
  }),
  effects: "read",
  ...FOR_DEVELOPERS,
  run: async ({ direction }, context) => {
    const selected = await operation(context, direction);
    return {
      result: {
        direction,
        version: versionOf(context, direction, selected, context.now().getTime()),
        preparation: `Copy retained lake files to ${direction === "disk" ? "disk" : "the configured bucket"} and verify them. The current lake remains live.`,
        cutover:
          "The host pauses launches, drains runs and holds writes during cutover until readers have been switched and checked and the host finishes.",
        rollback:
          "To go back, prepare a disk copy including retained bucket writes, then have the host switch back and check readers. Neither copy deletes the old files.",
      },
    };
  },
});

export const lakeMoveStart = defineCommand({
  name: "lake.move.start",
  description:
    "Starts a confirmed Pipelines job to copy and verify DuckLake files. Only the host can activate the copy. Returns the run to follow.",
  guidance:
    "Use only after lake.move.preview and the developer's explicit confirmation. Repeat that direction and version. If stale or busy, preview again. Report preparation separately from the host cutover. Chat follows the run automatically.",
  input: Type.Object(
    {
      direction: Direction,
      version: Version,
      confirm: Type.Literal(true, {
        description: "The developer confirmed this preparation and the host handoff.",
      }),
    },
    { additionalProperties: false },
  ),
  output: Type.Object({ direction: Direction, run: LoadRun, next: Type.String() }),
  effects: "write",
  starts: "run",
  ...FOR_DEVELOPERS,
  run: async ({ direction, version }, context) =>
    withWriteLock(
      context.repoDir,
      async () => {
        const selected = await operation(context, direction);
        const issued = Number(version.split(".")[0]);
        const age = context.now().getTime() - issued;
        if (
          age < 0 ||
          age >= REVIEW_MS ||
          version !== versionOf(context, direction, selected, issued)
        ) {
          throw new CommandError(
            "conflict",
            "This preview is out of date or for another move. Run lake.move.preview again and confirm the new plan.",
          );
        }
        const run = await selected.start(actor(context));
        return { result: { direction, run, next: NEXT } };
      },
      { signal: context.signal },
    ),
});
