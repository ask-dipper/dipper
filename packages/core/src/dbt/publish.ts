// Previews and publishes a checked model, snapshot, or seed. The checked files are committed
// as one change before the reporting build starts, and the draft's scratch build is cleared.
import Type, { type Static } from "typebox";
import { withRepoChange } from "../change-repo.ts";
import type { Context } from "../command.ts";
import { clearChecks, Cleared, clearedAll, verifyCheckedFiles } from "../drafts/checks.ts";
import { namedVersion, type DraftCall, type DraftStep } from "../drafts/kind.ts";
import { clearPublished, mustBeVersion, readDraft, type Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { DBT_BUILD_JOB } from "../loads/pipelines-jobs.ts";
import { LoadRun } from "../loads/runner.ts";
import { repoText } from "../repo/files.ts";
import type { Held } from "../repo/lock.ts";
import type { DbtCheck as Check } from "./checks.ts";
import { checksOf, DBT_CHECKING } from "./draft-checks.ts";
import type { Previewed } from "./previewed.ts";
import { readersOf } from "./uses.ts";

/** One file a draft writes: its path in the client repo and its new text. */
interface Planned {
  readonly file: string;
  readonly text: string;
}

/** Each file as it is now and as publishing would write it, what reads it, and its check. */
export async function previewed(
  context: Context,
  { name, version, files }: { name: string; version: number; files: readonly Planned[] },
): Promise<Static<typeof Previewed>> {
  const { repoDir } = context;
  const [readers, check, shown] = await Promise.all([
    readersOf(repoDir, name),
    checksOf(context).latest(name, context.signal),
    Promise.all(
      files.map(async ({ file, text }) => {
        const before = await repoText(repoDir, file);
        return { file, ...(before === undefined ? {} : { before }), text };
      }),
    ),
  ]);
  return {
    version,
    files: shown,
    readers: { models: [...readers.models], cubes: [...readers.cubes] },
    ...(check === undefined ? {} : { check: { ...check, current: check.version === version } }),
  };
}

/** Refuses a publish unless the latest check built this version and passed. */
function mustHavePassed(name: string, version: number, check: Check | undefined): Check {
  const again = "Check it with draft.check, then publish once draft.check.get says it passed.";
  if (check?.version !== version) {
    throw new CommandError(
      "conflict",
      `Version ${String(version)} of ${name} has no check. ${again}`,
    );
  }
  if (check.run.status === "queued" || check.run.status === "running") {
    throw new CommandError(
      "conflict",
      `The check of ${name} hasn't finished. Read it with draft.check.get.`,
    );
  }
  if (check.run.status !== "succeeded" || (check.failed ?? 0) > 0) {
    throw new CommandError(
      "conflict",
      `The check of ${name} failed, so it isn't published. Read why with draft.check.get, draft it again, and check it.`,
    );
  }
  return check;
}

/** Starts dbt_build after a publish, or says why it couldn't: the commit stands either way. */
async function startBuild(
  context: Context,
  tag: Readonly<Record<string, string>>,
): Promise<{ build: LoadRun } | { buildProblem: string }> {
  if (context.loads === undefined) {
    return { buildProblem: "There is no Dagster here to build it. Set DIPPER_DAGSTER_URL." };
  }
  const tags = {
    "dipper/started-by": context.person.email,
    "dipper/surface": context.surface.name,
    ...tag,
  };
  try {
    return {
      build: await context.loads.start({ load: DBT_BUILD_JOB, settings: {}, tags }, context.signal),
    };
  } catch (error) {
    if (error instanceof CommandError) {
      return {
        buildProblem: `It is committed, but ${DBT_BUILD_JOB} didn't start: ${error.message}`,
      };
    }
    throw error;
  }
}

/** What a publish returns beside the draft's name. */
const Published = Type.Object({
  files: Type.Array(Type.String(), { description: "The files the commit changed." }),
  build: Type.Optional(LoadRun),
  buildProblem: Type.Optional(
    Type.String({
      description: "Why dbt_build didn't start, when it didn't. load.start can start it.",
    }),
  ),
  ...Cleared.properties,
});

/** One carried draft to remove from its own store when a publish commits. */
interface CarriedClear {
  readonly name: string;
  readonly version: number;
  readonly clear: (context: Context, held: Held) => Promise<boolean>;
}

/** How one kind publishes a draft. */
export interface Publishing<D extends object, F extends Writes = Writes> {
  /** The key the result names the draft under, such as model. */
  readonly key: string;
  readonly drafts: Drafts<D>;
  /** What people call the kind, such as dbt model, in the commit's message. */
  readonly noun: string;
  /** The tag dbt_build's run carries, naming what was published. */
  readonly tag: string;
  readonly filesOf: (context: Context, definition: D) => Promise<F>;
  /** The other drafts the publish carries, which go once it is committed. None unless given. */
  readonly alongside?: (files: F) => readonly CarriedClear[];
}

/** What a kind's drafts write when published. */
export interface Writes {
  readonly files: readonly Planned[];
}

/**
 * Publishes only the version named, once Pipelines' check of it passed: commits the files as the
 * person and removes the draft under one hold of the write lock, starts dbt_build, then clears
 * the check's branch and scratch build. Once the commit lands nothing later throws for a problem
 * the person can act on: it comes back as buildProblem or dropProblem.
 */
async function publishChecked<D extends object, F extends Writes>(
  call: DraftCall,
  context: Context,
  publishing: Publishing<D, F>,
): Promise<Static<typeof Published>> {
  const { drafts, noun } = publishing;
  const { name } = call;
  const version = namedVersion(call);
  const kept = await readDraft(drafts, context, name);
  mustBeVersion(kept, version);
  const latest = await checksOf(context).latest(name, context.signal);
  const check = mustHavePassed(name, version, latest);
  const { files, cleared } = await withRepoChange(context, async (change, held) => {
    const current = await readDraft(drafts, context, name);
    mustBeVersion(current, version);
    const written = await publishing.filesOf(context, current.definition);
    const carried = publishing.alongside?.(written) ?? [];
    const [first, ...also] = written.files;
    if (first === undefined) {
      throw new CommandError("invalid_input", `The draft of ${name} writes no files.`);
    }
    // A check of another version of a draft below wrote other files, so this refuses it too.
    await verifyCheckedFiles(context.repoDir, check, "draft.check", written.files);
    const committed = await change(first.file, () => ({
      text: first.text,
      message: `Publish ${noun} ${[name, ...carried.map((each) => each.name)].join(", ")}`,
      result: written.files.map(({ file }) => file),
      also,
    }));
    // The lock is still held, so each draft goes at the version the commit holds and no save
    // lands in between.
    return {
      files: committed,
      cleared: await clearAll(
        context,
        [
          {
            name: current.name,
            version: current.version,
            clear: async (ctx, lock) => clearPublished(drafts, ctx, current, lock),
          },
          ...carried,
        ],
        held,
      ),
    };
  });
  // The commit stands, so the build starts whatever clearing the checks runs into.
  const built = await startBuild(context, { [publishing.tag]: name });
  // Each check passed and is the latest, so none is still running: its branch and scratch go.
  const checks: Cleared[] = [];
  for (const each of cleared) {
    checks.push(await clearChecks(context, DBT_CHECKING, each));
  }
  return { files, ...built, ...clearedAll(checks) };
}

/**
 * Removes each draft a publish committed, under the write lock its caller holds, and names the
 * ones that went. One that changed since or is gone stays, with its checks.
 */
async function clearAll(
  context: Context,
  published: readonly CarriedClear[],
  held: Held,
): Promise<string[]> {
  const cleared: string[] = [];
  for (const each of published) {
    if (await each.clear(context, held)) {
      cleared.push(each.name);
    }
  }
  return cleared;
}

/** What draft.publish runs for a kind: publishChecked, its result under the kind's key. */
export function publishStep<D extends object, F extends Writes>(
  publishing: Publishing<D, F>,
): DraftStep {
  return {
    output: Type.Object({ [publishing.key]: Type.String(), ...Published.properties }),
    run: async (call, context) => ({
      [publishing.key]: call.name,
      ...(await publishChecked(call, context, publishing)),
    }),
  };
}
