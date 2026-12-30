// Publishes drafts of several kinds as one change (concept/edit-lifecycle.md#change-sets): new and
// edited cubes, their metrics, segments and dimensions, Cube views, who sees them, and the
// dashboards that read them. Each draft is planned over the ones before it, Cube runs the whole set
// from a draft the live model never holds, and one commit holds all of it, or nothing is written.
import type { Context } from "../command.ts";
import { prepareAppPublish, publishAppDraft, type AppPublication } from "../apps/drafts/draft.ts";
import type { Released } from "../apps/drafts/publication.ts";
import type { HeldDraft, LoadPart } from "../drafts/kind.ts";
import { CommandError } from "../errors.ts";
import { plannedOf } from "../metrics/publish.ts";
import { withoutTerms } from "../metrics/retire.ts";
import { runInCube, writeChecked } from "../model/publish.ts";
import type { RepoChange } from "../repo/files.ts";
import { appDraftKind } from "./app-draft-kind.ts";
import { loadItem, orderByDeps, planOrderedBatch, type LoadedDraft } from "./model-batch.ts";

/** One draft to publish: a model draft at its version, or an app's by the app's id. */
interface SetItem {
  readonly kind: string;
  readonly name: string;
  readonly version?: number | undefined;
}

/**
 * The kinds that join a set, in the order each can build on the ones before it. A metric, a
 * segment, and a dimension go together in the middle, since they can read each other either way.
 */
const BEFORE_MEMBERS = ["cube", "cube.edit", "cube.review"];
const AFTER_MEMBERS = ["cube.view", "cube.view.edit", "cube.access"];
export const MODEL_SET_KINDS = [
  ...BEFORE_MEMBERS,
  "metric",
  "segment",
  "dimension",
  ...AFTER_MEMBERS,
] as const;

/** What a set does of one draft: how it is checked, what the commit says, and what its author is told. */
interface Step {
  readonly message: string;
  readonly result: unknown;
  readonly first?: () => Promise<void>;
  readonly check: (all: Context) => Promise<void>;
}

/** The set worked out over the repo as it is: every file it writes, and each draft's step. */
interface SetPlan {
  readonly files: Map<string, string | undefined>;
  readonly inputs: string[];
  readonly steps: Step[];
}

const isModel = (file: string): boolean => file.startsWith("model/");

/** The model files planned so far, for the next draft to build on. */
const editsOf = ({ files }: SetPlan): Map<string, string> =>
  new Map(
    [...files].flatMap(([file, text]) =>
      isModel(file) && text !== undefined ? [[file, text] as const] : [],
    ),
  );

type Part = Awaited<ReturnType<LoadPart>>;

async function addParts(context: Context, set: SetPlan, parts: readonly Part[]): Promise<void> {
  for (const part of parts) {
    const { files, checkedInputs, ...step } = await part.plan({
      ...context,
      modelEdits: editsOf(set),
    });
    for (const { file, text } of files) {
      set.files.set(file, text);
    }
    if (checkedInputs !== undefined) {
      set.inputs.push(checkedInputs);
    }
    set.steps.push(step);
  }
}

/** Metrics, segments, and dimensions, in the order they read each other. */
async function addMembers(
  context: Context,
  set: SetPlan,
  loaded: readonly LoadedDraft[],
): Promise<void> {
  if (loaded.length === 0) {
    return;
  }
  const under = editsOf(set);
  const ordered = await orderByDeps(context, loaded, { edits: under });
  const { edits, entries, retires } = await planOrderedBatch(ordered, under);
  for (const [file, text] of edits) {
    set.files.set(file, text);
  }
  for (const { file, text } of await withoutTerms(context, retires)) {
    set.files.set(file, text);
  }
  for (const { loaded: item, plan } of entries) {
    set.steps.push({
      message: `${plan.changes ? "Change" : "Add"} ${item.kind} "${item.kept.definition.title}"`,
      result: plannedOf(plan),
      check: async (all) => {
        await runInCube(all, all.cube, {
          what: plan.name,
          query: item.check(plan),
          done: "published",
        });
      },
    });
  }
}

/** What each draft did, or for a long set the first two and a count. */
function commitMessage(messages: readonly string[]): string {
  return messages.length <= 3
    ? messages.join("; ")
    : `Publish ${String(messages.length)} drafts: ${messages.slice(0, 2).join(", ")} and ${String(messages.length - 2)} more`;
}

/** An app of the set, checked once Cube has the whole model, and what its publish says. */
interface SetApp {
  readonly id: string;
  readonly version: number | undefined;
  prepared?: AppPublication;
  released?: Released;
}

function preparedOf({ id, prepared }: SetApp): AppPublication {
  if (prepared === undefined) {
    throw new Error(`The app ${id} was never checked.`);
  }
  return prepared;
}

/** Notebooks, custom apps, and spreadsheets publish what their drafts kept of the published model. */
async function mustJoin(context: Context, id: string): Promise<void> {
  const { publish } = await appDraftKind(context, id);
  if (publish !== publishAppDraft) {
    throw alone(id);
  }
}

const alone = (id: string): CommandError =>
  new CommandError(
    "invalid_input",
    `${id} can't be published with other drafts: a notebook, a custom app, and a spreadsheet are checked against the published model. Publish the others first, then run app.publish for ${id}.`,
  );

async function prepareApp(context: Context, all: Context, app: SetApp): Promise<void> {
  app.prepared = await prepareAppPublish(context, app.id, app.version, { over: all });
  if (app.prepared.app.analysis === true) {
    throw alone(app.id);
  }
}

const heldApp = (app: SetApp): HeldDraft => ({
  verify: async (held) => preparedOf(app).verify(held),
  clear: async () => {
    app.released = await preparedOf(app).release();
  },
});

/** What a set's publish says of one app. */
interface PublishedInSet extends Pick<Released, "warning"> {
  readonly app: string;
  readonly title: string;
}

function publishedApp(app: SetApp): PublishedInSet {
  const { title } = preparedOf(app).app;
  const warning = app.released?.warning;
  return { app: app.id, title, ...(warning === undefined ? {} : { warning }) };
}

function refuseRepeats(items: readonly SetItem[]): void {
  const seen = new Set<string>();
  for (const { kind, name } of items) {
    const key = `${kind}:${name}`;
    if (seen.has(key)) {
      throw new CommandError("invalid_input", `Duplicate draft ${kind} ${name} in drafts.`);
    }
    seen.add(key);
  }
}

/** The set's drafts, each read at its version. */
async function loadSet(
  context: Context,
  items: readonly SetItem[],
  loadOf: (kind: string) => LoadPart | undefined,
) {
  const parts = async (kinds: readonly string[]): Promise<Part[]> =>
    Promise.all(
      kinds.flatMap((kind) => {
        const load = loadOf(kind);
        return load === undefined
          ? []
          : items.filter((item) => item.kind === kind).map(async (item) => load(context, item));
      }),
    );
  const [before, members, after] = await Promise.all([
    parts(BEFORE_MEMBERS),
    Promise.all(
      items.flatMap(({ kind, name, version }) =>
        kind === "metric" || kind === "segment" || kind === "dimension"
          ? [loadItem(context, { kind, name, version })]
          : [],
      ),
    ),
    parts(AFTER_MEMBERS),
  ]);
  return { before, members, after };
}

type LoadedSet = Awaited<ReturnType<typeof loadSet>>;

async function planSet(context: Context, { before, members, after }: LoadedSet) {
  const set: SetPlan = { files: new Map(), inputs: [], steps: [] };
  await addParts(context, set, before);
  await addMembers(context, set, members);
  await addParts(context, set, after);
  const [first, ...also] = [...set.files].map(([file, text]): RepoChange => ({ file, text }));
  if (first === undefined) {
    throw new CommandError("invalid_input", "No drafts to publish.");
  }
  return { ...first, also, checkedInputs: JSON.stringify(set.inputs), set };
}

/** The set's apps. An app that needs no other draft has a publish of its own. */
function appsIn(items: readonly SetItem[]): SetApp[] {
  const apps = items.filter(({ kind }) => kind === "app");
  if (apps.length === items.length) {
    throw new CommandError(
      "invalid_input",
      "drafts holds only apps. Publish an app that needs no other draft with app.publish.",
    );
  }
  return apps.map(({ name, version }) => ({ id: name, version }));
}

/** Publishes the drafts in one commit, or none of them. `loadOf` says how each kind joins a set. */
export async function publishTogether(
  context: Context,
  items: readonly SetItem[],
  loadOf: (kind: string) => LoadPart | undefined,
): Promise<{ published: unknown[] }> {
  refuseRepeats(items);
  const apps = appsIn(items);
  await Promise.all(apps.map(async ({ id }) => mustJoin(context, id)));
  const loaded = await loadSet(context, items, loadOf);
  const steps = await writeChecked(
    context,
    {
      done: "published",
      plan: async () => planSet(context, loaded),
      first: async ({ set }) => {
        for (const step of set.steps) {
          await step.first?.();
        }
      },
      check:
        ({ set }) =>
        async (cube) => {
          const all = { ...context, cube, modelEdits: editsOf(set) };
          for (const step of set.steps) {
            await step.check(all);
          }
          for (const app of apps) {
            await prepareApp(context, all, app);
          }
        },
      commit: async ({ set, also }) => {
        for (const app of apps) {
          await preparedOf(app).mark();
        }
        return {
          also: [...also, ...apps.flatMap((app) => preparedOf(app).files)],
          message: commitMessage([
            ...set.steps.map(({ message }) => message),
            ...apps.map((app) => preparedOf(app).message),
          ]),
          result: set.steps.map(({ result }) => result),
        };
      },
    },
    [...loaded.before, ...loaded.members, ...loaded.after, ...apps.map(heldApp)],
  );
  return { published: [...steps, ...apps.map(publishedApp)] };
}
