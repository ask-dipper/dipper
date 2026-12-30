// Publishes a drafted metric or segment (concept/metrics.md#adding-a-metric): Cube runs it first
// from a draft the live model never holds, then the cube's file is written and committed as the
// person, with any term it replaces removed in the same commit.
import type { Context } from "../command.ts";
import type { CubeQuery } from "../cube/schema.ts";
import type { Drafts } from "../drafts/versioned.ts";
import { CommandError } from "../errors.ts";
import { publishChecked } from "../model/publish.ts";
import type { DraftRef } from "./draft-deps.ts";
import type { Plan } from "./plan.ts";
import { withoutTerms } from "./retire.ts";

/** What a draft or a publish tells its author about the change it planned. */
export interface Planned {
  readonly name: string;
  readonly file: string;
  readonly visibleTo: string[];
  readonly warnings: string[];
  readonly retires: { id: string; title: string }[];
  readonly changes: boolean;
  readonly uses: string[];
  readonly reliesOn?: DraftRef[];
}

/** The parts of a plan its author is told. */
export function plannedOf(plan: Plan): Planned {
  const { name, file, visibleTo, warnings, retires, changes, uses, reliesOn } = plan;
  return {
    changes,
    uses,
    name,
    file,
    visibleTo,
    warnings,
    retires: retires.map(({ id, title }) => ({ id, title })),
    ...(reliesOn.length > 0 ? { reliesOn: [...reliesOn] } : {}),
  };
}

/** How one kind of draft is published. */
export interface Publishing<D extends { readonly cube: string; readonly title: string }> {
  readonly drafts: Drafts<D>;
  readonly plan: (context: Context, definition: D) => Promise<Plan>;
  /** A query that makes Cube compile and run what the plan adds, for one row. */
  readonly check: (plan: Plan) => CubeQuery;
}

/** Publishes the draft kept by this name, at the version the caller read. */
export async function publishDraft<D extends { readonly cube: string; readonly title: string }>(
  context: Context,
  { drafts, plan, check }: Publishing<D>,
  { name, version }: { readonly name: string; readonly version: number | undefined },
): Promise<Planned> {
  return publishChecked(
    context,
    {
      drafts,
      plan,
      first: async (_, planned) => {
        if (planned.reliesOn.length > 0) {
          const deps = planned.reliesOn.map(({ kind, name: dep }) => `${kind} ${dep}`).join(", ");
          return Promise.reject(
            new CommandError(
              "conflict",
              `${planned.name} relies on drafts that aren't published yet: ${deps}. Publish those first, or ask Dipper in the chat to publish them together, which draft.publish does with drafts.`,
            ),
          );
        }
        return Promise.resolve();
      },
      check: (planned) => ({ what: planned.name, query: check(planned) }),
      commit: async (_, planned, definition) => {
        const replaced = planned.retires.map((term) => `"${term.title}"`).join(", ");
        const added = `${planned.changes ? "Change" : "Add"} ${drafts.noun} "${definition.title}"`;
        return {
          also: await withoutTerms(context, planned.retires),
          message: replaced === "" ? added : `${added}, in place of the term ${replaced}`,
          result: plannedOf(planned),
        };
      },
    },
    { name, version },
  );
}
