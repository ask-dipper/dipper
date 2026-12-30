// Native batching for run_command: handles both general write batches (formerly ask_together) and
// model draft / cube join batches (formerly publish_cube_drafts) under one approval, or unasked in
// Auto when the person already asked for each change (run-together.ts).
import {
  CommandError,
  DRAFT_KINDS,
  JoinInput,
  exactCall,
  personKey,
  resultOf,
  type RunAsk,
} from "@dipper/core";
import type { Context as PiContext } from "@earendil-works/chord/context";
import type {
  ConversationId,
  DocumentReader,
  ToolExecutionResult,
} from "@earendil-works/pi-durable";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { runAs } from "../command-runtime/run-as.ts";
import { failed, said } from "../content/blocks.ts";
import { batchQuestion, detailsOf } from "../hooks/approval.ts";
import { DRAFTED, togetherQuestion, writeQuestion } from "../hooks/wordings.ts";
import { batchProblem, selectionProblem } from "../hooks/write-checks.ts";
import { keepBatch } from "../hooks/writes.ts";
import { callContext, type AgentContext, type Runtime, type WritePreview } from "../runtime.ts";
import { ranTogether } from "./run-together.ts";

const PUBLISH = "draft.publish";
const JOIN = "cube.join.add";

const BATCHABLE = DRAFT_KINDS.filter((kind) => kind.batchable !== undefined);
const PLURALS: ReadonlyMap<string, string> = new Map([
  ...BATCHABLE.map(({ noun, plural }) => [noun, plural] as const),
  ["cube.join", "joins"],
]);
const DBT = new Set<string>(
  BATCHABLE.filter((kind) => kind.batchable === "dbt").map((kind) => kind.noun),
);
const APP_PUBLISH = "app.publish";

/** An app published with the model changes it reads (concept/edit-lifecycle.md#change-sets). */
const AppInput = Type.Object(
  { app: Type.String(), version: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);
interface AppDraft {
  readonly kind: "app";
  readonly name: string;
  readonly version: number;
}

const Draft = Type.Object(
  {
    kind: Type.Enum(BATCHABLE.map(({ noun }) => noun)),
    name: Type.String(),
    version: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false },
);
type Draft = Static<typeof Draft>;

type Join = Static<typeof JoinInput> & { readonly kind: "cube.join" };
type ModelChange = Draft | AppDraft | Join;

const isJoin = (change: ModelChange): change is Join => change.kind === "cube.join";
/** One commit holds Cube-model drafts and the apps that read them. dbt builds each of its own. */
const goesTogether = (change: ModelChange): boolean => !isJoin(change) && !DBT.has(change.kind);
const keyOf = (change: ModelChange): string =>
  isJoin(change) ? `cube.join:${change.cube}:${change.to}` : `${change.kind}:${change.name}`;

interface Line {
  readonly line: string;
  readonly details?: string | undefined;
  readonly question: string;
  readonly shown?: WritePreview;
}

/** The calls as model changes, when each publishes a draft or adds a join, and not all are apps. */
function asModelBatch(asks: readonly RunAsk[]): ModelChange[] | undefined {
  const changes: ModelChange[] = [];
  for (const { command, input } of asks) {
    if (command === PUBLISH && Value.Check(Draft, input)) {
      changes.push(input);
    } else if (command === JOIN && Value.Check(JoinInput, input)) {
      changes.push({ kind: "cube.join", ...input });
    } else if (command === APP_PUBLISH && Value.Check(AppInput, input)) {
      changes.push({ kind: "app", name: input.app, version: input.version });
    } else {
      return undefined;
    }
  }
  return changes.every(({ kind }) => kind === "app") ? undefined : changes;
}

async function versionOf(as: AgentContext, { kind, name }: Draft): Promise<unknown> {
  const result = resultOf(await runAs("draft.get", { kind, name }, as));
  return typeof result === "object" && result !== null && "version" in result
    ? result.version
    : undefined;
}

async function draftLine(as: AgentContext, draft: Draft | AppDraft): Promise<Line> {
  const shown = await as.preview(PUBLISH, draft);
  const { summary, details } = shown;
  const { question } = writeQuestion(PUBLISH, draft, shown);
  if (summary !== undefined) {
    return { line: summary, details, question, shown };
  }
  if (
    draft.kind !== "app" &&
    DBT.has(draft.kind) &&
    (await versionOf(as, draft)) === draft.version
  ) {
    return {
      line: `Publish the ${DRAFTED.get(draft.kind) ?? draft.kind} ${draft.name}, version ${String(draft.version)}.`,
      question,
    };
  }
  throw new CommandError(
    "conflict",
    `Couldn't review this version of ${draft.name}. Read the draft again before asking to publish.`,
  );
}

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

async function lineOf(as: AgentContext, change: ModelChange): Promise<Line> {
  if (!isJoin(change)) {
    return draftLine(as, change);
  }
  const line = joinLine(change);
  return { line, question: line.replace(/\.$/, "?") };
}

function modelWording(changes: readonly ModelChange[]): string {
  const count = String(changes.length);
  const first = changes[0]?.kind ?? "";
  if (changes.every(({ kind }) => kind === first)) {
    const verb = first === "cube.join" ? "Add" : "Publish";
    return `${verb} these ${count} ${PLURALS.get(first) ?? "changes"}?`;
  }
  const verb = changes.some(isJoin) ? "Make" : "Publish";
  const what = changes.some(({ kind }) => kind === "app")
    ? "changes"
    : changes.some(({ kind }) => DBT.has(kind))
      ? "model changes"
      : "cube edits";
  return `${verb} these ${count} ${what}?`;
}

function afterWords(changes: readonly ModelChange[], asks: readonly RunAsk[]): string {
  if (asks.length === 1) {
    return "Dipper publishes them together in one commit, or none of them if any can't run.";
  }
  return asks.length === changes.length
    ? "Dipper makes each separately, in this order, and reports any that fail."
    : "Dipper makes them in this order and reports any that fail. Cube drafts, and the apps that read them, listed next to each other are published together in one commit, or none of them if any can't run.";
}

function askOf(change: ModelChange): RunAsk {
  if (isJoin(change)) {
    const { kind, ...input } = change;
    return { command: JOIN, input };
  }
  return change.kind === "app"
    ? { command: APP_PUBLISH, input: { app: change.name, version: change.version } }
    : { command: PUBLISH, input: change };
}

function runsOf(changes: readonly ModelChange[]): ModelChange[][] {
  const runs: ModelChange[][] = [];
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

function asksOf(changes: readonly ModelChange[]): RunAsk[] {
  return runsOf(changes).flatMap((run) =>
    run.length === 1 || run.every(({ kind }) => kind === "app")
      ? run.map(askOf)
      : [{ command: PUBLISH, input: { drafts: run } }],
  );
}

type BatchApi = DocumentReader & {
  readonly conversationId: ConversationId;
  readonly callId: string;
  readonly taskId: unknown;
};

async function runModelBatch(
  runtime: Runtime,
  as: AgentContext,
  drafts: readonly ModelChange[],
  api: BatchApi,
  context: PiContext,
): Promise<ToolExecutionResult> {
  if (new Set(drafts.map(keyOf)).size !== drafts.length) {
    return failed("List each change only once.");
  }
  try {
    const lines = await Promise.all(drafts.map(async (change) => lineOf(as, change)));
    const asks = asksOf(drafts);
    const question = batchQuestion({
      question: modelWording(drafts),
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
    const ran = await ranTogether(
      runtime,
      { as, question: question.question, changes, asks },
      api,
      context,
    );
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
}

/** Runs a batch of commands submitted via run_command's `calls` field. */
export async function runBatch(
  runtime: Runtime,
  asks: readonly RunAsk[],
  api: BatchApi,
  context: PiContext,
): Promise<ToolExecutionResult> {
  const as = await callContext(runtime, api, context);
  const model = asModelBatch(asks);
  if (model !== undefined) {
    return runModelBatch(runtime, as, model, api, context);
  }
  const problem =
    batchProblem(as, asks) ??
    (await selectionProblem(asks, api, personKey(as.person.email), context));
  if (problem !== undefined) {
    return failed(problem);
  }
  const together = await togetherQuestion(as, asks);
  if ("refused" in together) {
    return failed(together.refused);
  }
  const { question, changes } = together;
  const ran = await ranTogether(
    runtime,
    { as, question: question.question, changes, asks },
    api,
    context,
  );
  if (ran !== undefined) {
    return ran;
  }
  await keepBatch(runtime, api, { asks, question }, context);
  return said(
    `Dipper asked the person once about these ${String(asks.length)} changes. End your turn now. If they allow it, Dipper makes each itself, one by one, and their answer arrives as their next message with each result. Don't run them yourself.`,
  );
}
