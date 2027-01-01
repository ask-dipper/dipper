// The schema and store adapter shared by versioned draft kinds. A kind supplies its own
// steps for checking, previewing, and publishing through the command registry.
import Type, { type TInteger, type TObject, type TProperties, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { hasRole, type Person } from "../access/access.ts";
import type { Context } from "../command.ts";
import { retireAuthor, seesDraft } from "./authored.ts";
import { CommandError } from "../errors.ts";
import type { RepoChange } from "../repo/files.ts";
import type { Held } from "../repo/lock.ts";
import { ReadVersion, Version } from "./schemas.ts";
import {
  codeSummaryOf,
  dropDraft,
  listDrafts,
  missingDraft,
  mustBeVersion,
  readDraft,
  undoDraft,
  type DraftPublishApproval,
  type Drafts,
  type Kept as Stored,
  type Noun,
} from "./versioned.ts";

/** What draftShapes makes of a kind's name, its definition's fields, and its stored draft's. */
interface Shapes<N extends TProperties, D extends TProperties, B extends TProperties> {
  readonly Drafted: TObject<D & { version: typeof ReadVersion }>;
  readonly Named: TObject<N>;
  readonly Kept: TObject<B & { version: TInteger }>;
}

/**
 * The inputs and the stored draft of a kind whose draft command takes its definition's own fields
 * beside the version read, and whose other commands name a draft under its own key, such as
 * `{ segment: SegmentName }`.
 */
export function draftShapes<N extends TProperties, D extends TProperties, B extends TProperties>(
  name: N,
  { draft, body }: { readonly draft: D; readonly body: B },
): Shapes<N, D, B> {
  return {
    Drafted: Type.Object({ ...draft, version: ReadVersion }, { additionalProperties: false }),
    Named: Type.Object(name, { additionalProperties: false }),
    Kept: Type.Object({ ...body, version: Type.Integer() }),
  };
}

/** What the list tells of a draft beside its title, for a kind whose list tells more. */
interface Listing<D> {
  readonly fields: TProperties;
  readonly of: (definition: D) => Record<string, unknown>;
}

/** A draft.preview, draft.check, or draft.publish call once its kind is known: the draft's name, and the rest. */
export interface DraftCall {
  readonly name: string;
  readonly version?: number | undefined;
  /** Validated kind-specific extra fields declared by DraftStep.extraInput. */
  readonly extra?: Readonly<Record<string, unknown>> | undefined;
  /** The kind has no preview, so draft.get alone shows its draft and the version. */
  readonly unpreviewed?: boolean | undefined;
}

/** What draft.preview or draft.publish runs for one kind, and what that returns. */
export interface DraftStep {
  readonly output: TSchema;
  /** Kind-specific optional input fields merged into draft.preview or draft.publish. */
  readonly extraInput?: TProperties;
  readonly run: (call: DraftCall, context: Context) => Promise<unknown>;
}

/** Metadata a kind of draft carries for batch tools and plain-English chat prompts. */
export interface DraftKindMeta {
  readonly noun: Noun | "app";
  /** Singular label for chat prompts, e.g. "metric", "Cube view", "dbt model", "pipe". */
  readonly singular: string;
  /** Plural label for batch prompts, e.g. "metrics", "Cube views", "dbt models". */
  readonly plural: string;
  /** Model family when this kind joins run_command model batches. */
  readonly batchable?: "cube" | "dbt";
  /** Command that saves drafts of this kind (e.g. "metric.draft"). */
  readonly draftCommand: string;
}

/** What draft.get takes of an app's draft alone. */
interface DraftRead {
  readonly publishedCubes?: boolean | undefined;
}

/** The lock-side steps of a publish: refuse a draft that moved on, and clear it once committed. */
export interface HeldDraft {
  readonly verify: (held: Held) => Promise<void>;
  readonly clear: (held: Held) => Promise<unknown>;
}

/** One draft of a change set, planned over the drafts before it. */
interface PlannedPart {
  /** The files it writes, its own first. */
  readonly files: readonly RepoChange[];
  /** Other inputs that must still match when it is written. */
  readonly checkedInputs?: string;
  readonly message: string;
  /** What the kind's own publish answers with. */
  readonly result: unknown;
  /** The kind's own checks, over the drafts before it. */
  readonly first: () => Promise<void>;
  /** Has Cube run what it adds, in a context that holds the whole set. */
  readonly check: (all: Context) => Promise<void>;
}

/** A draft at the version a change set names (commands/change-set.ts). */
interface SetPart extends HeldDraft {
  readonly plan: (over: Context) => Promise<PlannedPart>;
}

export type LoadPart = (
  context: Context,
  named: { readonly name: string; readonly version?: number | undefined },
) => Promise<SetPart>;

/** The version a publish names, for a kind that publishes only the version the person saw. */
export function namedVersion({ name, version, unpreviewed }: DraftCall): number {
  if (version === undefined) {
    const shown = unpreviewed === true ? "draft.get" : "draft.preview or draft.get";
    throw new CommandError(
      "invalid_input",
      `Name the version of ${name}'s draft the person saw, from ${shown}.`,
    );
  }
  return version;
}

/**
 * One kind of versioned draft, as the draft.* commands (commands/draft.ts) take it. keptKind makes one from
 * how the kind keeps its drafts; the kind's own module adds its preview and publish, and its check when
 * Dipper Connectors checks its drafts (CheckedKind, loads/draft-checks.ts).
 */
export interface KeptKind {
  readonly approval: DraftPublishApproval;
  readonly noun: Noun | "app";
  /**
   * True when any editor keeps, reads and publishes drafts of the kind, as far as each app lets
   * them. Claude and ChatGPT do too, on either profile.
   */
  readonly forEditors?: true;
  readonly meta: DraftKindMeta;
  /** Why the kind has no preview, and what shows its draft instead. */
  readonly unpreviewed?: string;
  readonly openStore: Drafts<object>["openStore"];
  /** True when an admin may read and discard the kind's drafts too, as for who sees a cube. */
  readonly orAdmin?: true;
  /**
   * Who else may keep, read, preview, and discard their own drafts of the kind, and never publish
   * one: an editor for a function.
   */
  readonly drafters?: (person: Person) => boolean;
  /** Whether a name is one the kind's drafts may be kept by. */
  readonly names: (name: string) => boolean;
  /** Whether the context has somewhere to keep the kind's drafts. */
  readonly kept: (context: Context) => boolean;
  /** A stored draft as get and discard return it, and one row of the list. */
  readonly Kept: TSchema;
  readonly Listed: TSchema;
  readonly get: (context: Context, name: string, extra?: DraftRead) => Promise<unknown>;
  readonly list: (context: Context) => Promise<unknown[]>;
  readonly discard: (
    context: Context,
    named: { readonly name: string; readonly expected: number | undefined },
  ) => Promise<unknown>;
  /** Takes out the draft's last change, or the one named, and returns the draft as it then is. */
  readonly undo: (
    context: Context,
    named: {
      readonly name: string;
      readonly expected: number | undefined;
      readonly change?: string | undefined;
    },
  ) => Promise<unknown>;
  /** Keeps the drafts of someone who left under another name (authored.ts). */
  readonly retire: (context: Context, person: string, former: string) => Promise<void>;
  /** What draft.preview runs, when the kind has a preview. */
  readonly preview?: DraftStep;
  /** What draft.publish runs. */
  readonly publish?: DraftStep;
  /** How a draft joins others in one commit, for a kind that can. */
  readonly together?: LoadPart;
}

/** What any kind of draft brings to draft.get, draft.list, and draft.discard. */
export interface Kept<D extends object> {
  readonly approval: DraftPublishApproval;
  readonly drafts: Drafts<D>;
  /** The input key the kind's own commands name a draft under, when not its noun, such as model. */
  readonly key?: string;
  readonly singular?: string;
  readonly plural?: string;
  readonly batchable?: "cube" | "dbt";
  readonly unpreviewed?: string;
  /** The input that names a draft under that key, which says what a name may be. */
  readonly Named: TSchema;
  /** A stored draft as the commands return it. */
  readonly Kept: TSchema;
  readonly orAdmin?: true;
  readonly drafters?: KeptKind["drafters"];
  /** Which drafts the person may see, for a kind editors keep drafts of too. Everyone who may use the kind sees them all when left out. */
  readonly sees?: (context: Context, kept: Pick<Stored<D>, "by">) => boolean;
  /** What the list shows of each draft beside its name, who last changed it and when, and its version. */
  readonly listed: Listing<D>;
}

function metaOf<D extends object>(kind: Kept<D>): DraftKindMeta {
  const { noun, command } = kind.drafts;
  const singular = kind.singular ?? noun;
  return {
    noun,
    singular,
    plural: kind.plural ?? `${singular}s`,
    ...(kind.batchable === undefined ? {} : { batchable: kind.batchable }),
    draftCommand: command ?? `${noun}.draft`,
  };
}

/** The kind as draft.get, draft.list, draft.undo, and draft.discard take it. */
export function keptKind<D extends object>(kind: Kept<D>): KeptKind {
  const { drafts, listed, sees = () => true } = kind;
  const { noun } = drafts;
  const key = kind.key ?? noun;
  const seen = async (
    context: Context,
    { name, expected }: { readonly name: string; readonly expected?: number | undefined },
  ): Promise<Stored<D>> => {
    const kept = await readDraft(drafts, context, name);
    if (!sees(context, kept)) {
      throw missingDraft(drafts, name);
    }
    mustBeVersion(kept, expected);
    return kept;
  };
  return {
    noun,
    meta: metaOf(kind),
    ...(kind.unpreviewed === undefined ? {} : { unpreviewed: kind.unpreviewed }),
    approval: kind.approval,
    openStore: drafts.openStore,
    ...(kind.orAdmin === true ? { orAdmin: true as const } : {}),
    ...(kind.drafters === undefined ? {} : { drafters: kind.drafters }),
    names: (name) => Value.Check(kind.Named, { [key]: name }),
    kept: (context) => drafts.store(context) !== undefined,
    Kept: kind.Kept,
    Listed: Type.Object({
      kind: Type.Literal(noun),
      name: Type.String(),
      ...listed.fields,
      by: Type.String(),
      at: Type.String(),
      version: Version,
    }),
    get: async (context, name) => seen(context, { name }),
    retire: async (context, person, former) => retireAuthor(drafts.store(context), person, former),
    list: async (context) =>
      (await listDrafts(drafts, context))
        .filter((kept) => sees(context, kept))
        .map(({ name, definition, by, at, version }) => ({
          kind: noun,
          name,
          ...listed.of(definition),
          by,
          at,
          version,
        })),
    // Changes only the version whose author we checked, even if the caller omitted it.
    discard: async (context, named) => {
      const visible = await seen(context, named);
      return dropDraft(drafts, context, { name: named.name, expected: visible.version });
    },
    undo: async (context, named) => {
      const visible = await seen(context, named);
      await undoDraft(drafts, context, { name: named.name, expected: visible.version });
      return seen(context, { name: named.name });
    },
  };
}

/** The kind of a new part of the model, whose list shows each draft's title. */
export function modelKept<D extends { readonly title: string }>(
  kind: Omit<Kept<D>, "listed"> & { readonly listing?: Listing<D> },
): KeptKind {
  const { listing } = kind;
  return keptKind({
    ...kind,
    listed: {
      fields: { title: Type.String(), ...listing?.fields },
      of: (definition) => ({ title: definition.title, ...listing?.of(definition) }),
    },
  });
}

/** What publishing code everyone here shares would do: change what is there, and what uses it. */
interface Reach {
  readonly changes: boolean;
  readonly usedBy: readonly string[];
  /** The connections and MCP servers its own source reaches, for a function. */
  readonly connections?: readonly string[];
  readonly servers?: readonly string[];
}

/** Says what outside services the code reaches, which whoever publishes it allows everyone. */
function outsideWords({ connections = [], servers = [] }: Reach): string {
  const reached = [...connections, ...servers].length;
  return [
    connections.length === 0 ? "" : ` It uses these connections: ${connections.join(", ")}.`,
    servers.length === 0
      ? ""
      : ` It uses these MCP servers with the sign-in of whoever runs it: ${servers.join(", ")}.`,
    reached < 2 ? "" : ` It can pass what it reads in one to the other${reached > 2 ? "s" : ""}.`,
  ].join("");
}

/**
 * The kind of code everyone here shares, such as a function: an editor sees only the drafts they
 * made, and the question before a publish names what else changes with it.
 */
export function authoredKind<D extends { readonly name: string }>({
  guidance,
  reach,
  ...kind
}: Omit<Kept<D>, "approval" | "orAdmin" | "drafters" | "sees"> & {
  readonly guidance: string;
  readonly reach: (context: Context, definition: D) => Promise<Reach>;
}): KeptKind {
  const { drafts } = kind;
  return keptKind({
    ...kind,
    approval: {
      guidance,
      summary: codeSummaryOf(drafts, async ({ name, definition }, context) => {
        const reached = await reach(context, definition);
        const { changes, usedBy } = reached;
        const also = usedBy.length === 0 ? "" : ` It changes ${usedBy.join(", ")} too.`;
        const summary = `${changes ? "Changes" : "Adds"} the ${drafts.noun} ${name} for everyone.${also}${outsideWords(reached)}`;
        return { summary, described: null };
      }),
    },
    orAdmin: true,
    drafters: (person) => hasRole(person, "editor"),
    sees: seesDraft,
  });
}
