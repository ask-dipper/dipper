// What publishing and removing share for each kind of the client's dbt project that Pipelines'
// dbt_check builds, a model, a snapshot, and a seed (concept/data-stack.md#changing-dbt-models): a
// preview's files, readers, and latest check; a publish that commits only the files a passed
// check of that version built, then starts dbt_build; and a remove refused while anything reads
// it, which once committed has Pipelines' dbt_model_drop delete its table.
import Type, { type Static, type TString } from "typebox";
import { defineCommand, type Command, type Context } from "../command.ts";
import type { DbtCheck as Check } from "../dbt/checks.ts";
import type { Previewed } from "../dbt/previewed.ts";
import { namedReaders, readersOf, type Readers as Read } from "../dbt/uses.ts";
import { clearPublished, mustBeVersion, readDraft, type Drafts } from "../drafts/versioned.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { LoadRun } from "../loads/runner.ts";
import { dropAfter } from "../loads/drops.ts";
import { withRepoChange } from "../repo/change.ts";
import type { Held } from "../repo/lock.ts";
import { checksOf, DBT_CHECKING } from "./dbt-draft-checks.ts";
import { clearChecks, Cleared, clearedAll, verifyCheckedFiles } from "./developer-drafts.ts";
import { namedVersion, type DraftCall, type DraftStep, type KeptKind } from "./model-drafts.ts";
import { FOR_AUTHORS } from "./roles.ts";

/** Pipelines' build of the client's project, which publish starts. */
const BUILD_JOB = "dbt_build";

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
      build: await context.loads.start({ load: BUILD_JOB, settings: {}, tags }, context.signal),
    };
  } catch (error) {
    if (error instanceof CommandError) {
      return { buildProblem: `It is committed, but ${BUILD_JOB} didn't start: ${error.message}` };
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

/** How one kind publishes a draft. */
interface Publishing<D extends object, F extends Writes = Writes> {
  /** The key the result names the draft under, such as model. */
  readonly key: string;
  readonly drafts: Drafts<D>;
  /** What people call the kind, such as dbt model, in the commit's message. */
  readonly noun: string;
  /** The tag dbt_build's run carries, naming what was published. */
  readonly tag: string;
  readonly filesOf: (context: Context, definition: D) => Promise<F>;
  /** The other drafts the publish carries, which go once it is committed. None unless given. */
  readonly alongside?: (files: F) => readonly { readonly name: string; readonly version: number }[];
}

/** What a kind's drafts write when published. */
interface Writes {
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
      cleared: await clearAll(drafts, context, [current, ...carried], held),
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
async function clearAll<D extends object>(
  drafts: Drafts<D>,
  context: Context,
  published: readonly { readonly name: string; readonly version: number }[],
  held: Held,
): Promise<string[]> {
  const cleared: string[] = [];
  for (const each of published) {
    if (await clearPublished(drafts, context, each, held)) {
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

/** What a remove returns beside the name. */
export const Removed = Type.Object({
  files: Type.Array(Type.String(), { description: "The files the commit changed or removed." }),
  drop: Type.Optional(LoadRun),
  dropProblem: Type.Optional(
    Type.String({ description: "Why dbt_model_drop didn't start, when it didn't." }),
  ),
});

/** One file a remove changes: its new text, or undefined when it goes. */
interface Removing {
  readonly file: string;
  readonly text: string | undefined;
}

/**
 * Removes a model or a snapshot, committed as the person, unless a model or a cube reads it. Once
 * it's committed, Pipelines' dbt_model_drop deletes its table.
 */
export async function removeUnread(
  context: Context,
  { name, noun }: { readonly name: string; readonly noun: string },
  planned: () => Promise<readonly Removing[]>,
): Promise<Static<typeof Removed>> {
  const files = await withRepoChange(context, async (change) => {
    const readers: Read = await readersOf(context.repoDir, name);
    if (readers.models.length > 0 || readers.cubes.length > 0) {
      throw new CommandError(
        "conflict",
        `${name} is read by ${namedReaders(readers)}, so it can't be removed. Change those first.`,
      );
    }
    const [first, ...also] = await planned();
    if (first === undefined) {
      throw new CommandError("not_found", `The dbt project has no ${noun} named ${name}.`);
    }
    return change(first.file, () => ({
      text: first.text,
      message: `Remove ${noun} ${name}`,
      result: [first, ...also].map(({ file }) => file),
      also,
    }));
  });
  return { files, ...(await dropAfter(context, DROPS.modelTable, name)) };
}

/** A kind's remove command, which removeUnread runs: what it takes and returns are under its key. */
interface Removal {
  readonly name: string;
  readonly description: string;
  readonly Name: TString;
  readonly files: (repoDir: string, name: string) => Promise<readonly Removing[]>;
}

/** The remove command of a model or a seed, which nothing asks the person before. */
function removeCommand(
  { key, noun }: { readonly key: string; readonly noun: string },
  { name, description, Name, files }: Removal,
): Command {
  return defineCommand({
    name,
    description,
    input: Type.Object({ [key]: Name }, { additionalProperties: false }),
    output: Type.Object({ [key]: Type.String(), ...Removed.properties }),
    effects: "write",
    starts: "run",
    ...FOR_AUTHORS,
    run: async (input, context) => {
      const named = String(input[key]);
      const removed = await removeUnread(context, { name: named, noun }, async () =>
        files(context.repoDir, named),
      );
      return { result: { [key]: named, ...removed } };
    },
  });
}

/** What a kind whose remove asks nobody first brings: its drafts, preview, publish, and remove. */
interface Removable<D extends object, F extends Writes> {
  readonly kept: KeptKind;
  readonly preview: DraftStep;
  readonly publishing: Publishing<D, F>;
  readonly removal: Removal;
}

/**
 * A model's or a seed's kind of the draft.* commands, with publishStep as its publish, and its
 * remove command, named and committed as its publish is.
 */
export function removableKind<D extends object, F extends Writes>(
  kind: Removable<D, F>,
): {
  kind: KeptKind;
  remove: Command;
} {
  const { kept, preview, publishing, removal } = kind;
  return {
    kind: { ...kept, preview, publish: publishStep(publishing) },
    remove: removeCommand(publishing, removal),
  };
}
