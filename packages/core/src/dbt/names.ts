// The names of the client's dbt models, snapshots, and seeds (concept/data-stack.md): dbt names
// every one of them apart, and their drafts' checks go by the name, so a draft of one kind can't
// take a name another kind has, published or drafted. A draft command checks the name first, so a
// taken one is refused before Pipelines' rules run, and saving the draft checks it again under the
// repo lock (stored.ts), so two kinds drafted at once never both take it.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { readMarts } from "../marts/dbt.ts";
import { seedNames } from "./seed-files.ts";
import { snapshotNames } from "./snapshot-files.ts";
import { DBT_STORAGE, SEED_STORAGE, SNAPSHOT_STORAGE } from "./storage.ts";

/** A kind of the client's dbt project a draft holds. */
type Kind = "model" | "snapshot" | "seed";

interface DbtKind {
  readonly drafts: {
    readonly store: (
      context: Context,
    ) => { readonly get: (name: string) => Promise<{ readonly draft?: unknown }> } | undefined;
  };
  readonly publishedNames: (repoDir: string) => Promise<readonly string[]>;
}

const DBT_KINDS: Record<Kind, DbtKind> = {
  model: {
    drafts: DBT_STORAGE,
    publishedNames: async (repoDir) => (await readMarts(repoDir)).map((mart) => mart.name),
  },
  snapshot: { drafts: SNAPSHOT_STORAGE, publishedNames: snapshotNames },
  seed: { drafts: SEED_STORAGE, publishedNames: seedNames },
};

/** Whether the project has one of the kind by the name, and whether a draft of one has it. */
async function taken(context: Context, kind: Kind, name: string) {
  const { drafts, publishedNames } = DBT_KINDS[kind];
  const [names, drafted] = await Promise.all([
    publishedNames(context.repoDir),
    drafts.store(context)?.get(name),
  ]);
  return { published: names.includes(name), drafted: drafted?.draft };
}

/**
 * Refuses a draft of one kind a name that a model, a snapshot, or a seed of another kind has,
 * in the project or in a draft.
 */
export async function mustBeFreeName(context: Context, kind: Kind, name: string): Promise<void> {
  const others = (["model", "snapshot", "seed"] as const).filter((other) => other !== kind);
  for (const other of others) {
    const { published, drafted } = await taken(context, other, name);
    if (published || drafted !== undefined) {
      throw new CommandError(
        "invalid_input",
        `${name} is the name of a dbt ${other}${published ? "" : "'s draft"}, and dbt names every model, snapshot, and seed apart. Name the ${kind} something else.`,
      );
    }
  }
}

/** The kind's check that a name is free, as its drafts run it under the repo lock on a save. */
export function freeNameFor(kind: Kind): (context: Context, name: string) => Promise<void> {
  return async (context, name) => mustBeFreeName(context, kind, name);
}
