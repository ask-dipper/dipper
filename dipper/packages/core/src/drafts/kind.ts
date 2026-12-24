// The schema and store adapter shared by versioned draft kinds. A kind supplies its own
// steps for checking, previewing, and publishing through the command registry.
import Type, { type TInteger, type TObject, type TProperties, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { ReadVersion, Version, type Started } from "./schemas.ts";
import {
  dropDraft,
  listDrafts,
  readDraft,
  type DraftPublishApproval,
  type Drafts,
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
}

/** What draft.preview or draft.publish runs for one kind, and what that returns. */
export interface DraftStep {
  readonly output: TSchema;
  /** Kind-specific optional input fields merged into draft.preview or draft.publish. */
  readonly extraInput?: TProperties;
  readonly run: (call: DraftCall, context: Context) => Promise<unknown>;
}

/** What draft.check and draft.check.get run for one kind, and what they say of its check. */
export interface DraftCheck {
  /** What the kind's check does, as draft.check's description says it. */
  readonly about: string;
  /** What the kind's latest check tells, as draft.check.get's description says it. */
  readonly reading: string;
  /** Commits the version named and starts the kind's check of it. */
  readonly start: (call: DraftCall, context: Context) => Promise<Started>;
  /** The draft's version now and its latest check, as the kind reports it. */
  readonly output: TSchema;
  readonly latest: (name: string, context: Context) => Promise<unknown>;
}

/** Metadata a kind of draft carries for batch tools and plain-English chat prompts. */
export interface DraftKindMeta {
  readonly noun: Noun;
  /** Singular label for chat prompts, e.g. "metric", "Cube view", "dbt model", "pipe". */
  readonly singular: string;
  /** Plural label for batch prompts, e.g. "metrics", "Cube views", "dbt models". */
  readonly plural: string;
  /** Model family when this kind joins publish_cube_drafts batch approvals. */
  readonly batchable?: "cube" | "dbt";
  /** Command that saves drafts of this kind (e.g. "metric.draft"). */
  readonly draftCommand: string;
}

/** The version a publish names, for a kind that publishes only the version the person saw. */
export function namedVersion({ name, version }: DraftCall): number {
  if (version === undefined) {
    throw new CommandError(
      "invalid_input",
      `Name the version of ${name}'s draft the person saw, from draft.preview or draft.get.`,
    );
  }
  return version;
}

/**
 * One kind of versioned draft, as the draft.* commands (commands/draft.ts) take it. keptKind makes one from
 * how the kind keeps its drafts; the kind's own module adds its check, preview, and publish.
 */
export interface KeptKind {
  readonly approval: DraftPublishApproval;
  readonly noun: Noun;
  readonly meta: DraftKindMeta;
  /** Why the kind has no preview, and what shows its draft instead. */
  readonly unpreviewed?: string;
  readonly openStore: Drafts<object>["openStore"];
  /** True when an admin may read and discard the kind's drafts too, as for who sees a cube. */
  readonly orAdmin?: true;
  /** True when an editor may keep, read, and discard their own drafts of the kind, as a function's. */
  readonly editors?: true;
  /** Whether a name is one the kind's drafts may be kept by. */
  readonly names: (name: string) => boolean;
  /** Whether the context has somewhere to keep the kind's drafts. */
  readonly kept: (context: Context) => boolean;
  /** A stored draft as get and discard return it, and one row of the list. */
  readonly Kept: TSchema;
  readonly Listed: TSchema;
  readonly get: (context: Context, name: string) => Promise<unknown>;
  readonly list: (context: Context) => Promise<unknown[]>;
  readonly discard: (
    context: Context,
    named: { readonly name: string; readonly expected: number | undefined },
  ) => Promise<unknown>;
  /** What draft.check and draft.check.get run, when Dipper Connectors checks the kind's drafts. */
  readonly check?: DraftCheck;
  /** What draft.preview runs, when the kind has a preview. */
  readonly preview?: DraftStep;
  /** What draft.publish runs. */
  readonly publish?: DraftStep;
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
  /** What the list shows of each draft beside its name, who last changed it and when, and its version. */
  readonly listed: Listing<D>;
}

/** The kind as draft.get, draft.list, and draft.discard take it. */
export function keptKind<D extends object>(kind: Kept<D>): KeptKind {
  const { drafts, listed } = kind;
  const { noun } = drafts;
  const key = kind.key ?? noun;
  const singular = kind.singular ?? noun;
  const meta: DraftKindMeta = {
    noun,
    singular,
    plural: kind.plural ?? `${singular}s`,
    ...(kind.batchable === undefined ? {} : { batchable: kind.batchable }),
    draftCommand: drafts.command ?? `${noun}.draft`,
  };
  return {
    noun,
    meta,
    ...(kind.unpreviewed === undefined ? {} : { unpreviewed: kind.unpreviewed }),
    approval: kind.approval,
    openStore: drafts.openStore,
    ...(kind.orAdmin === true ? { orAdmin: true as const } : {}),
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
    get: async (context, name) => readDraft(drafts, context, name),
    list: async (context) =>
      (await listDrafts(drafts, context)).map(({ name, definition, by, at, version }) => ({
        kind: noun,
        name,
        ...listed.of(definition),
        by,
        at,
        version,
      })),
    discard: async (context, named) => dropDraft(drafts, context, named),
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
