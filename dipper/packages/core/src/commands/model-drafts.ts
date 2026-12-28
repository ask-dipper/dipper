// Adapts metric, segment, and dimension planning to the shared versioned draft commands.
import Type, { type Static, type TSchema } from "typebox";
import { defineCommand, type Command } from "../command.ts";
import { Version } from "../drafts/schemas.ts";
import { modelKept, type DraftStep, type Kept, type KeptKind } from "../drafts/kind.ts";
import { saveDraft } from "../drafts/versioned.ts";
import { DraftRef } from "../metrics/draft-deps.ts";
import { plannedOf, publishDraft, type Publishing } from "../metrics/publish.ts";
import { compileDraftAhead } from "../model/cube-draft.ts";
import { MEMBER_NAME } from "../model/names.ts";
import { CommandError } from "../errors.ts";
import { FOR_AUTHORS, FOR_WAREHOUSE_READERS } from "./roles.ts";

/** A drafted metric's or segment's name in queries, which its draft is kept by. */
const nameOf = (noun: string) =>
  Type.String({
    pattern: MEMBER_NAME,
    description: `The drafted ${noun}'s name in queries, such as orders.big_orders.`,
  });

export const MetricName = nameOf("metric");
export const SegmentName = nameOf("segment");

/** What a planned change tells its author, whichever command planned it. */
export const Planned = {
  name: Type.String({ description: "Its name in queries, such as orders.big_orders." }),
  file: Type.String({ description: "The cube file in the client repo that holds it." }),
  visibleTo: Type.Array(Type.String(), {
    description:
      "The groups that can query it: those that see everything it is built from, narrowed to the groups asked for. everyone alone when everyone can.",
  }),
  warnings: Type.Array(Type.String(), {
    description: "What to settle that doesn't stop it, such as an alias a metric already has.",
  }),
  changes: Type.Boolean({
    description:
      "True when the model already has it, made in Dipper or written by hand: publishing then changes it in place. False for a new one.",
  }),
  uses: Type.Array(Type.String(), {
    description:
      "Everything that uses the one it changes: apps, hubs, skills, functions, settings files, other metrics, drafts, routines, and people's Home. Publishing changes what each shows, so tell the person before they publish. Empty for a new one.",
  }),
  retires: Type.Array(Type.Object({ id: Type.String(), title: Type.String() }), {
    description:
      "The terms that go by one of its names. A term is a word with no data yet, so publishing removes them in the same commit.",
  }),
  reliesOn: Type.Optional(
    Type.Array(DraftRef, {
      description:
        "Other open drafts this draft relies on. Publish them together with draft.publish using drafts.",
    }),
  ),
};

/** What a member's definition says whatever its kind: the cube it joins and its title. */
interface Definition {
  readonly cube: string;
  readonly title: string;
}

/** What a metric's, a segment's, or a dimension's draft brings to the commands they share. */
interface Kind<D extends Definition, I extends TSchema> extends Pick<
  Kept<D>,
  "approval" | "Named" | "Kept" | "batchable" | "unpreviewed" | "drafters" | "sees"
> {
  /** What draft.preview runs, for a kind that has a preview. */
  readonly preview?: DraftStep;
  /** What the draft command says it does, and what its result's definition is. */
  readonly drafting: string;
  readonly written: string;
  /** How the kind's drafts are kept, planned, and published. */
  readonly publishing: Publishing<D>;
  /** The draft command's input. */
  readonly Drafted: I;
  /** The definition in the draft command's input, and the version the caller read. */
  readonly drafted: (input: Static<I>) => { definition: D; expected: number | undefined };
}

/** The kind's draft command, which checks a definition and saves it. */
function draftCommand<D extends Definition, I extends TSchema>(
  kind: Pick<
    Kind<D, I>,
    "drafting" | "written" | "publishing" | "Drafted" | "drafted" | "drafters"
  >,
): Command {
  const { publishing, drafters } = kind;
  const { drafts } = publishing;
  return defineCommand({
    name: `${drafts.noun}.draft`,
    description: kind.drafting,
    input: kind.Drafted,
    output: Type.Object({
      ...Planned,
      definition: Type.String({ description: kind.written }),
      version: Version,
    }),
    effects: "write",
    // Nobody queries a draft, and the person sees it before it is published, so the in-app
    // agent saves one without asking.
    draft: true,
    ...(drafters === undefined ? FOR_AUTHORS : FOR_WAREHOUSE_READERS),
    run: async (input, context) => {
      if (drafters?.(context.person) === false) {
        throw new CommandError(
          "forbidden",
          `Drafting a ${drafts.noun} needs the editor role or higher.`,
        );
      }
      const { definition, expected } = kind.drafted(input);
      const plan = await publishing.plan(context, definition);
      const version = await saveDraft(drafts, context, { definition, expected });
      compileDraftAhead(context, [plan]);
      return { result: { ...plannedOf(plan), definition: plan.definition, version } };
    },
  });
}

/**
 * The kind's draft command, and its kind for the draft.* commands, with its preview and publish:
 * Cube runs the draft, then it is written and committed.
 */
export function draftCommands<D extends Definition, I extends TSchema>(
  kind: Kind<D, I>,
): { readonly draft: Command; readonly kept: KeptKind } {
  const { preview, publishing } = kind;
  return {
    draft: draftCommand(kind),
    kept: {
      ...modelKept({ ...kind, drafts: publishing.drafts }),
      ...(preview === undefined ? {} : { preview }),
      publish: {
        output: Type.Object(Planned),
        run: async ({ name, version }, context) =>
          publishDraft(context, publishing, { name, version }),
      },
    },
  };
}
