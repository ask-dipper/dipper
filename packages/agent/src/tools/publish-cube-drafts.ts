// Groups related model changes into one chat approval: existing, versioned drafts of metrics,
// dimensions, segments, cubes, Cube views, and dbt models, snapshots, and seeds, and joins between
// cubes. Each approved call still goes through draft.publish or cube.join.add and its usual access,
// version, and Cube checks, in the order given.
import { CommandError, DRAFT_KINDS, JoinInput, runCommand, type Context } from "@dipper/core";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import type { Question } from "../browser.ts";
import { batchQuestion } from "../hooks/approval.ts";
import { publishSummary } from "../hooks/wordings.ts";
import { keepBatch } from "../hooks/writes.ts";
import { callContext, type Runtime } from "../runtime.ts";

/** The deferred tool that publishes several cube drafts under one question. */
export const PUBLISH_CUBE_DRAFTS = "publish_cube_drafts";

const PUBLISH = "draft.publish";
const JOIN = "cube.join.add";

const BATCHABLE = DRAFT_KINDS.filter((kind) => kind.batchable !== undefined);

/** Each kind the batch publishes, and what its question calls several of them. */
const PLURALS: ReadonlyMap<string, string> = new Map([
  ...BATCHABLE.map(({ noun, plural }) => [noun, plural] as const),
  ["cube.join", "joins"],
]);

/** Kinds whose draft lives in dbt rather than the Cube model. */
const DBT = new Set<string>(
  BATCHABLE.filter((kind) => kind.batchable === "dbt").map((kind) => kind.noun),
);

/** What the question calls a single draft of a kind, as in "the dbt model orders_daily". */
const SINGULAR: ReadonlyMap<string, string> = new Map(
  DRAFT_KINDS.map(({ noun, singular }) => [noun, singular]),
);

const Draft = Type.Object(
  {
    kind: Type.Enum(BATCHABLE.map(({ noun }) => noun)),
    name: Type.String({
      description:
        "The full name the draft is kept by, such as orders.count, a cube's or view's name, or a dbt model's.",
    }),
    version: Type.Integer({ minimum: 1, description: "The version you showed the person." }),
  },
  { additionalProperties: false },
);
type Draft = Static<typeof Draft>;

const Join = Type.Object(
  {
    kind: Type.Literal("cube.join", {
      description: "A join that cube.join.add makes, with the input you previewed.",
    }),
    ...JoinInput.properties,
  },
  { additionalProperties: false },
);
type Join = Static<typeof Join>;

type Change = Draft | Join;

const Input = Type.Object(
  { drafts: Type.Array(Type.Union([Draft, Join]), { minItems: 2, maxItems: 50 }) },
  { additionalProperties: false },
);

const isJoin = (change: Change): change is Join => change.kind === "cube.join";

const keyOf = (change: Change): string =>
  isJoin(change) ? `cube.join:${change.cube}:${change.to}` : `${change.kind}:${change.name}`;

/** The draft's version as it stands now. Throws when the person can't read it. */
async function versionOf(as: Context, { kind, name }: Draft): Promise<unknown> {
  const read = await runCommand("draft.get", { kind, name }, as);
  if (!read.ok) {
    throw new CommandError(read.error.code, read.error.message);
  }
  const { result } = read;
  return typeof result === "object" && result !== null && "version" in result
    ? result.version
    : undefined;
}

const stale = (name: string): CommandError =>
  new CommandError(
    "conflict",
    `Couldn't review this version of ${name}. Read the draft again before asking to publish.`,
  );

/** One draft's line in the question: what publishing it changes, or what it publishes. */
async function draftLine(as: Context, draft: Draft): Promise<string> {
  const current = await versionOf(as, draft);
  const summary = await publishSummary(as, PUBLISH, draft);
  if (summary !== undefined) {
    return summary;
  }
  // A dbt draft's question says nothing of its changes, so only the version ties the Allow to it.
  if (DBT.has(draft.kind) && current === draft.version) {
    return `Publish the ${SINGULAR.get(draft.kind) ?? draft.kind} ${draft.name}, version ${String(draft.version)}.`;
  }
  throw stale(draft.name);
}

/** A join's line in the question, as in "Join orders to customers on customer_id = id.". */
function joinLine({ cube, to, column, to_column: toColumn, columns }: Join): string {
  const pairs = columns?.map((pair) => `${pair.column} = ${pair.to_column}`) ?? [];
  const named = [column, toColumn].filter((each) => each !== undefined);
  const on =
    pairs.length > 0
      ? ` on ${pairs.join(" and ")}`
      : named.length > 0
        ? ` on ${named.join(" = ")}`
        : ", on the columns dbt's relationships test names";
  return `Join ${cube} to ${to}${on}.`;
}

async function lineOf(as: Context, change: Change): Promise<string> {
  return isJoin(change) ? joinLine(change) : draftLine(as, change);
}

/** "Publish these 3 cubes?", "Add these 2 joins?", or a count of changes when the kinds differ. */
function wording(changes: readonly Change[]): string {
  const count = String(changes.length);
  const first = changes[0]?.kind ?? "";
  if (changes.every(({ kind }) => kind === first)) {
    const verb = first === "cube.join" ? "Add" : "Publish";
    return `${verb} these ${count} ${PLURALS.get(first) ?? "changes"}?`;
  }
  const verb = changes.some(isJoin) ? "Make" : "Publish";
  const cubeOnly = changes.every(({ kind }) => !DBT.has(kind));
  return `${verb} these ${count} ${cubeOnly ? "cube edits" : "model changes"}?`;
}

function questionFor(changes: readonly Change[], lines: readonly string[]): Question {
  return batchQuestion({
    question: wording(changes),
    lines,
    after: "Dipper makes each separately, in this order, and reports any that fail.",
    none: "Make none of them.",
  });
}

/** The exact call each change runs once allowed. */
function askOf(change: Change): { readonly command: string; readonly input: unknown } {
  if (isJoin(change)) {
    const input = Object.fromEntries(Object.entries(change).filter(([key]) => key !== "kind"));
    return { command: JOIN, input };
  }
  return { command: PUBLISH, input: change };
}

const DESCRIPTION =
  "Asks once to make 2 to 50 related model changes together in chat: publishing drafted metrics, dimensions, segments, cubes, Cube views, dbt models, dbt snapshots, or dbt seeds, and adding joins between cubes (kind cube.join, with cube.join.add's input). Review each first as its own rules say: preview drafts, run cube.join.preview for each join, and check each dbt draft. Include each exact reviewed draft version, and only the changes the person asked for, in the order they must happen, such as a cube before a join to it and joins before a view that reaches through them. On Allow, Dipper makes them separately in the order given and reports each result. Use draft.publish or cube.join.add instead for one change.";

export function publishCubeDraftsTool(runtime: Runtime): ToolRegistration {
  return defineTool({
    name: PUBLISH_CUBE_DRAFTS,
    deferred: true,
    description: DESCRIPTION,
    parameters: Input,
    replay: "unsafe",
    execute: async ({ drafts }, api, context) => {
      const as = await callContext(runtime, api, context);
      if (new Set(drafts.map(keyOf)).size !== drafts.length) {
        return { isError: true, output: [{ type: "text", text: "List each change only once." }] };
      }
      try {
        const lines = await Promise.all(drafts.map(async (change) => lineOf(as, change)));
        const asks = drafts.map(askOf);
        await keepBatch(runtime, api, { asks, question: questionFor(drafts, lines) }, context);
      } catch (error) {
        if (!(error instanceof CommandError)) {
          throw error;
        }
        return { isError: true, output: [{ type: "text", text: error.message }] };
      }
      return {
        output: [
          {
            type: "text",
            text: "Dipper asked the person once about these changes. End your turn. Dipper makes the approved changes itself and tells you how each went.",
          },
        ],
      };
    },
  });
}
