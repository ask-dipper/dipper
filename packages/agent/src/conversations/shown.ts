// What the chat shows of a successful call's result, read back out of the tool result's text
// blocks (hooks/results.ts labels them). A live run (events.ts) and a reloaded conversation
// (history.ts) both read it here, so they always show the same things:
// - an Analysis table from a fixed statistics command;
// - a chart or table the agent showed as an answer (concept/chat.md#answers);
// - a query.run result (concept/chat.md#numbers): the rows a number tag in the agent's text points
//   into, under the name the result's label gave it, so the chat can check each quoted number
//   against the stored value and show where it came from.
import { createHash } from "node:crypto";
import {
  AnalysisResult,
  Answer,
  CodeResult,
  CubePreviewResult,
  type ChartResult,
  DraftPreview,
  KeyForm,
  QueryResult,
} from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import Type from "typebox";
import { Compile } from "typebox/schema";
import { Value } from "typebox/value";
import {
  Plan,
  type SavedQuery,
  type Script,
  type ShownAnswer,
  type ToolDisplay,
} from "../browser.ts";

/** The command whose rows a number tag can point into. */
export const QUERY = "query.run";

/** The commands whose result the chat draws. */
const SHOWS = new Set(["answer.show", "answer.from_app", "answer.chart"]);

/** The most rows kept for the chat. A tag for a later row shows as plain text. */
const SAVED_ROWS = 500;

/** The name a call's result goes by in number tags, such as q3f9a1: short, and the same every time. */
export function resultName(callId: string): string {
  return `q${createHash("sha256").update(callId).digest("hex").slice(0, 5)}`;
}

const NAME = /^<tool-result [^>]*\bname="(q[0-9a-f]+)"/;

const Result = Type.Object({
  result: Type.Unknown(),
  asOf: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

/** The text of a message's text blocks, joined. */
export function messageText(content: Message["content"]): string {
  if (typeof content === "string") {
    return content;
  }
  return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

/** The text blocks of a tool result's content, leaving out any that aren't text. */
export function textBlocks(content: Extract<Message, { role: "toolResult" }>["content"]): string[] {
  return content.flatMap((block) => (block.type === "text" ? [block.text] : []));
}

/**
 * The first block that is JSON holding a `result` the check accepts, with the result's as-of time
 * (null when it has none), or undefined.
 */
export function resultIn<T>(
  blocks: readonly string[],
  is: (value: unknown) => value is T,
): { result: T; asOf: string | null } | undefined {
  for (const block of blocks) {
    // Only an object can hold a result. The labels around every call are plain text.
    if (!block.trimStart().startsWith("{")) {
      continue;
    }
    const value = parsedJson(block);
    if (Value.Check(Result, value) && is(value.result)) {
      return { result: value.result, asOf: value.asOf ?? null };
    }
  }
  return undefined;
}

/** The JSON value in the text, or undefined when the text isn't JSON. */
export function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

const isAnalysis = (value: unknown): value is AnalysisResult => Value.Check(AnalysisResult, value);
const isAnswer = (value: unknown): value is Answer => Value.Check(Answer, value);
// Check all of the rows, including those past the display cap, once per read of the transcript.
const queryRows = Compile(QueryResult);
const isQuery = (value: unknown): value is QueryResult => queryRows.Check(value);
const isPreview = (value: unknown): value is DraftPreview => Value.Check(DraftPreview, value);

/** The command whose result the chat draws as a card, by the result's shape: a metric's or segment's numbers, or a cube's. */
const PREVIEW = "draft.preview";

function previewOf(tool: string, blocks: readonly string[]): { preview?: DraftPreview } {
  const found = tool === PREVIEW ? resultIn(blocks, isPreview) : undefined;
  return found === undefined ? {} : { preview: found.result };
}

const isCubePreview = (value: unknown): value is CubePreviewResult =>
  Value.Check(CubePreviewResult, value);

/** A new cube's preview, which the chat draws as a card too. */
function cubePreviewOf(
  tool: string,
  blocks: readonly string[],
): { cubePreview?: CubePreviewResult } {
  const found = tool === PREVIEW ? resultIn(blocks, isCubePreview) : undefined;
  return found === undefined ? {} : { cubePreview: found.result };
}

const isKeyForm = (value: unknown): value is KeyForm => Value.Check(KeyForm, value);

/**
 * A source's key form (concept/connectors.md#the-key), which the chat draws for the person to fill
 * in. What they enter goes from the form to the settings folder, never back through the agent.
 */
function keyFormOf(tool: string, blocks: readonly string[]): { keyForm?: KeyForm } {
  const found = tool === "source.key.form" ? resultIn(blocks, isKeyForm) : undefined;
  return found === undefined ? {} : { keyForm: found.result };
}

function analysisOf(tool: string, blocks: readonly string[]): { analysis?: AnalysisResult } {
  const found = tool.startsWith("stats.") ? resultIn(blocks, isAnalysis) : undefined;
  return found === undefined ? {} : { analysis: found.result };
}

export const isCode = (value: unknown): value is CodeResult => Value.Check(CodeResult, value);

function priorChart(blocks: readonly string[]): ChartResult | undefined {
  const found = resultIn(blocks, isAnswer);
  if (found === undefined || found.result.analysis === undefined) {
    return undefined;
  }
  const { current, columns, note } = found.result.result;
  const { rows, truncated, dates } = current;
  return { table: { columns, rows, truncated }, dates, note, asOf: found.asOf };
}

/** The command whose script and result the chat keeps beside its step. */
export const CODE_RUN = "code.run";

/** The results with typed tables that a later turn can display as a chart. */
export function canChartResult(tool: string): boolean {
  return (
    tool === QUERY || tool === CODE_RUN || tool === "answer.chart" || tool.startsWith("stats.")
  );
}

/** Read the typed table before applying the row cap for number tags. */
export function chartTableOf(tool: string, blocks: readonly string[]): ChartResult | undefined {
  if (tool === QUERY) {
    const found = resultIn(blocks, isQuery);
    return found === undefined ? undefined : { table: found.result, asOf: found.asOf };
  }
  if (tool === CODE_RUN) {
    const table = resultIn(blocks, isCode)?.result.table;
    return table === undefined ? undefined : { table: { ...table, truncated: false } };
  }
  if (tool === "answer.chart") {
    return priorChart(blocks);
  }
  const found = tool.startsWith("stats.") ? resultIn(blocks, isAnalysis) : undefined;
  return found === undefined
    ? undefined
    : {
        table: found.result.table,
        asOf: found.asOf,
        note: found.result.warnings.length === 0 ? null : found.result.warnings.join(" "),
      };
}

/** A call as the chat remembers it until its result comes: its command, and a code run's script. */
export interface Called {
  readonly tool: string;
  readonly code?: string;
}

function scriptOf({ tool, code }: Called, blocks: readonly string[]): { script?: Script } {
  const found = tool === CODE_RUN && code !== undefined ? resultIn(blocks, isCode) : undefined;
  return found === undefined || code === undefined
    ? {}
    : { script: { code, result: found.result } };
}

function answerOf(tool: string, blocks: readonly string[]): { answer?: ShownAnswer } {
  const found = SHOWS.has(tool) ? resultIn(blocks, isAnswer) : undefined;
  return found === undefined ? {} : { answer: { ...found.result, asOf: found.asOf } };
}

function queryOf(tool: string, blocks: readonly string[]): { query?: SavedQuery } {
  const name = NAME.exec(blocks[0] ?? "")?.[1];
  const found = tool === QUERY && name !== undefined ? resultIn(blocks, isQuery) : undefined;
  if (found === undefined || name === undefined) {
    return {};
  }
  const { columns, rows } = found.result;
  return { query: { name, columns, rows: rows.slice(0, SAVED_ROWS), asOf: found.asOf } };
}

/** The `plan` tool, whose result is the plan the chat draws (concept/chat.md#plans). */
export const PLAN = "plan";

const isPlan = (value: unknown): value is Plan => Value.Check(Plan, value);

function planOf(tool: string, blocks: readonly string[]): { plan?: Plan } {
  const found = tool === PLAN ? resultIn(blocks, isPlan) : undefined;
  return found === undefined ? {} : { plan: found.result };
}

/**
 * What the chat keeps of a successful call's result: an Analysis result, a code run's script and
 * result, an answer shown, a query's rows, a new metric's, segment's, or cube's preview, a
 * source's key form, or the agent's plan.
 */
export function shownOf(called: Called, blocks: readonly string[]): Omit<ToolDisplay, "image"> {
  const { tool } = called;
  return {
    ...analysisOf(tool, blocks),
    ...scriptOf(called, blocks),
    ...answerOf(tool, blocks),
    ...queryOf(tool, blocks),
    ...previewOf(tool, blocks),
    ...cubePreviewOf(tool, blocks),
    ...keyFormOf(tool, blocks),
    ...planOf(tool, blocks),
  };
}

/**
 * What the chat shows for a phrase Dipper settled itself (concept/agent-runtime.md#phrases), the
 * same when it streams and when the history is read back.
 */
export const phraseShown = ({
  command,
  blocks,
}: {
  command: string;
  blocks: readonly string[];
}): Omit<ToolDisplay, "image"> => shownOf({ tool: command }, blocks);
