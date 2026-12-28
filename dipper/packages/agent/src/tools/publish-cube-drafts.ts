// Groups related model changes into one chat approval: existing, versioned drafts of metrics,
// dimensions, segments, cubes, Cube views, and dbt models, snapshots, and seeds, and joins between
// cubes. Each approved call still goes through draft.publish or cube.join.add and its usual access,
// version, and Cube checks, in the order given. Metric, segment, and dimension drafts listed next to
// each other go in one draft.publish, so they are checked together and land in one commit, as
// drafts that rely on each other must (concept/metrics.md#adding-a-metric). In Auto, changes the
// person clearly asked for run without the question (run-together.ts).
import { runAs } from "../command-runtime/run-as.ts";
import {
  CommandError,
  DRAFT_KINDS,
  exactCall,
  JoinInput,
  resultOf,
  type RunAsk,
} from "@dipper/core";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { PUBLISH_CUBE_DRAFTS } from "../content/command-names.ts";
import { failed, said } from "../content/blocks.ts";
import { batchQuestion, detailsOf } from "../hooks/approval.ts";
import { DRAFTED, writeQuestion } from "../hooks/wordings.ts";
import { keepBatch } from "../hooks/writes.ts";
import { callContext, type AgentContext, type Runtime, type WritePreview } from "../runtime.ts";
import { ranTogether } from "./run-together.ts";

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

/** The kinds draft.publish takes several of, under drafts, to publish in one commit. */
const TOGETHER = new Set<string>(["metric", "segment", "dimension"]);

const goesTogether = (change: Change): change is Draft => TOGETHER.has(change.kind);

const keyOf = (change: Change): string =>
  isJoin(change) ? `cube.join:${change.cube}:${change.to}` : `${change.kind}:${change.name}`;

/** The draft's version as it stands now. Throws when the person can't read it. */
async function versionOf(as: AgentContext, { kind, name }: Draft): Promise<unknown> {
  const result = resultOf(await runAs("draft.get", { kind, name }, as));
  return typeof result === "object" && result !== null && "version" in result
    ? result.version
    : undefined;
}

const stale = (name: string): CommandError =>
  new CommandError(
    "conflict",
    `Couldn't review this version of ${name}. Read the draft again before asking to publish.`,
  );

/** What the question says of one change, and what its Details add. */
interface Line {
  readonly line: string;
  readonly details?: string | undefined;
  /** The question the change would have on its own, for the judge. */
  readonly question: string;
  /** The preview of a draft at the version named, for the judge. */
  readonly shown?: WritePreview;
}

/** One draft's line in the question: what publishing it changes, or what it publishes. */
async function draftLine(as: AgentContext, draft: Draft): Promise<Line> {
  const current = await versionOf(as, draft);
  const shown = await as.preview(PUBLISH, draft);
  const { summary, details } = shown;
  const { question } = writeQuestion(PUBLISH, draft, shown);
  if (summary !== undefined) {
    return { line: summary, details, question, shown };
  }
  // A dbt draft's question says nothing of its changes, so only the version ties the Allow to it.
  if (DBT.has(draft.kind) && current === draft.version) {
    return {
      line: `Publish the ${DRAFTED.get(draft.kind) ?? draft.kind} ${draft.name}, version ${String(draft.version)}.`,
      question,
    };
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
        : ", on the columns dbt or a review of the cube relates";
  return `Join ${cube} to ${to}${on}.`;
}

async function lineOf(as: AgentContext, change: Change): Promise<Line> {
  if (!isJoin(change)) {
    return draftLine(as, change);
  }
  const line = joinLine(change);
  return { line, question: line.replace(/\.$/, "?") };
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

/** What happens once allowed, by how many calls the changes make. */
function afterWords(changes: readonly Change[], asks: readonly RunAsk[]): string {
  if (asks.length === 1) {
    return "Dipper publishes them together in one commit, or none of them if any can't run.";
  }
  return asks.length === changes.length
    ? "Dipper makes each separately, in this order, and reports any that fail."
    : "Dipper makes them in this order and reports any that fail. Metrics, segments, and dimensions listed next to each other are published together in one commit, or none of them if any can't run.";
}

/** The exact call one change runs once allowed. */
function askOf(change: Change): RunAsk {
  if (isJoin(change)) {
    const { kind, ...input } = change;
    return { command: JOIN, input };
  }
  return { command: PUBLISH, input: change };
}

/** The changes in the order given, with each run of metric, segment, and dimension drafts as one. */
function runsOf(changes: readonly Change[]): Change[][] {
  const runs: Change[][] = [];
  for (const change of changes) {
    const last = runs.at(-1);
    if (last !== undefined && goesTogether(change) && last.every(goesTogether)) {
      last.push(change);
    } else {
      runs.push([change]);
    }
  }
  return runs;
}

/** The exact calls the changes run once allowed: one for each run of drafts that go together. */
function asksOf(changes: readonly Change[]): RunAsk[] {
  return runsOf(changes).map((run) => {
    const [only, ...more] = run;
    return only !== undefined && more.length === 0
      ? askOf(only)
      : { command: PUBLISH, input: { drafts: run } };
  });
}

const DESCRIPTION =
  "Asks once to make 2 to 50 related model changes together in chat: publishing drafted metrics, dimensions, segments, cubes, Cube views, dbt models, dbt snapshots, or dbt seeds, and adding joins between cubes (kind cube.join, with cube.join.add's input). Review each first as its own rules say: preview drafts, run cube.join.preview for each join, and check each dbt draft. Include each exact reviewed draft version, and only the changes the person asked for, in the order they must happen, such as a cube before a join to it and joins before a view that reaches through them. On Allow, or at once if the person already asked for each, Dipper makes them in the order given and reports each result. Metric, segment, and dimension drafts listed next to each other are published together in one commit, all or none, so list drafts that rely on each other side by side. Use draft.publish or cube.join.add instead for one change.";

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
        return failed("List each change only once.");
      }
      try {
        const lines = await Promise.all(drafts.map(async (change) => lineOf(as, change)));
        const asks = asksOf(drafts);
        const question = batchQuestion({
          question: wording(drafts),
          lines: lines.map(({ line }) => line),
          after: afterWords(drafts, asks),
          details: detailsOf(
            ...lines.map(({ details }) => details),
            ...asks.map(({ command, input }) => exactCall(command, input)),
          ),
        });
        const changes = drafts.map((change, index) => ({
          ...askOf(change),
          question: lines[index]?.question ?? "",
          shown: lines[index]?.shown,
        }));
        const together = { as, question: question.question, changes, asks };
        const ran = await ranTogether(runtime, together, api, context);
        if (ran !== undefined) {
          return ran;
        }
        await keepBatch(runtime, api, { asks, question }, context);
      } catch (error) {
        if (!(error instanceof CommandError)) {
          throw error;
        }
        return failed(error.message);
      }
      return said(
        "Dipper asked the person once about these changes. End your turn. Dipper makes the approved changes itself and tells you how each went.",
      );
    },
  });
}
