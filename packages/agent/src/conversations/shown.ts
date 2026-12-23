// What the chat shows of a successful call's result, read back out of the tool result's text
// blocks (command-runtime/result-label.ts labels them). A live run (events.ts) and a reloaded conversation
// (history.ts) both read it here, so they always show the same things:
// - an Analysis table from a fixed statistics command;
// - a chart or table the agent showed as an answer (concept/chat.md#answers);
// - a query.run result (concept/chat.md#numbers): the rows a number tag in the agent's text points
//   into, under the name the result's label gave it, so the chat can check each quoted number
//   against the stored value and show where it came from.
import {
  AnalysisResult,
  Answer,
  CodeResult,
  CubePreviewResult,
  type ChartResult,
  DraftPreview,
  KeyForm,
  QueryResult,
  queryPreview,
} from "@dipper/core";
import { Compile } from "typebox/schema";
import type { McpToolUsed } from "../browser.ts";
import { Value } from "typebox/value";
import { CODE_RUN, PLAN, QUERY } from "../command-runtime/command-names.ts";
import {
  resultNameIn,
  shownName,
  tableKindOf,
  type TableKind,
} from "../command-runtime/result-label.ts";
import { resultIn } from "../content/blocks.ts";
import {
  Plan,
  type CustomAppPreview,
  type SavedQuery,
  type Script,
  type ShownAnswer,
  type ToolDisplay,
} from "../browser.ts";
import Type from "typebox";

/** Includes the retired command so old conversations keep their charts and links. */
const SHOWS = new Set(["answer.show", "answer.chart", "answer.from_app"]);

/** The most rows kept for the chat. A tag for a later row shows as plain text. */
const SAVED_ROWS = 500;

const isAnalysis = (value: unknown): value is AnalysisResult => Value.Check(AnalysisResult, value);
const isAnswer = (value: unknown): value is Answer => Value.Check(Answer, value);
// Query previews may already have validated and discarded the rows past the display cap.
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
  const found = tableKindOf(tool) === "analysis" ? resultIn(blocks, isAnalysis) : undefined;
  return found === undefined ? {} : { analysis: found.result };
}

const isCode = (value: unknown): value is CodeResult => Value.Check(CodeResult, value);

function priorChart(blocks: readonly string[]): ChartResult | undefined {
  const found = resultIn(blocks, isAnswer);
  if (found === undefined || found.result.analysis === undefined) {
    return undefined;
  }
  const { current, columns, note } = found.result.result;
  const { rows, truncated, dates } = current;
  return { table: { columns, rows, truncated }, dates, note, asOf: found.asOf };
}

/** A code run's table: its answer's, or the nth query it showed. */
function codeTable(blocks: readonly string[], shown?: number): ChartResult | undefined {
  const run = resultIn(blocks, isCode)?.result;
  if (shown !== undefined) {
    const query = run?.shown?.[shown - 1];
    return query === undefined ? undefined : { table: query.result, asOf: query.asOf };
  }
  return run?.table === undefined ? undefined : { table: { ...run.table, truncated: false } };
}

/**
 * Read the typed table before applying the row cap for number tags. `shown` picks one of the
 * queries a code run showed, and no other result has any.
 */
export function chartTableOf(
  kind: TableKind,
  blocks: readonly string[],
  shown?: number,
): ChartResult | undefined {
  if (kind === "code") {
    return codeTable(blocks, shown);
  }
  if (shown !== undefined) {
    return undefined;
  }
  if (kind === "query") {
    const found = resultIn(blocks, isQuery);
    return found === undefined ? undefined : { table: found.result, asOf: found.asOf };
  }
  if (kind === "chart") {
    return priorChart(blocks);
  }
  const found = resultIn(blocks, isAnalysis);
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
  /** The tool of an MCP server it calls, by the server's ID and the tool's own name. */
  readonly mcp?: McpToolUsed;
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
  const name = resultNameIn(blocks);
  if (tool !== QUERY || name === undefined) {
    return {};
  }
  const found = resultIn(
    blocks.map((block) => queryPreview(block, SAVED_ROWS)),
    isQuery,
  );
  if (found === undefined) {
    return {};
  }
  const { columns, rows } = found.result;
  return { query: { name, columns, rows: rows.slice(0, SAVED_ROWS), asOf: found.asOf } };
}

/** The queries a script showed, which number tags point into as they do into a query's rows. */
function shownQueriesOf(tool: string, blocks: readonly string[]): { shown?: SavedQuery[] } {
  const name = resultNameIn(blocks);
  const queries = tool === CODE_RUN ? resultIn(blocks, isCode)?.result.shown : undefined;
  if (name === undefined || queries === undefined) {
    return {};
  }
  return {
    shown: queries.map(({ result: { columns, rows }, asOf }, index) => ({
      name: shownName(name, index + 1),
      columns,
      rows,
      asOf,
    })),
  };
}

const CUSTOM_DRAFT_TOOLS = new Set(["app.custom.create", "app.custom.edit"]);

const CustomDraftResult = Type.Object({
  id: Type.String(),
  version: Type.Integer({ minimum: 0 }),
  published: Type.Boolean(),
  path: Type.String(),
  app: Type.Union([Type.Object({ title: Type.String() }), Type.Null()]),
});

const isCustomDraftResult = (
  value: unknown,
): value is {
  id: string;
  version: number;
  published: boolean;
  path: string;
  app: { title: string } | null;
} => Value.Check(CustomDraftResult, value);

function customPreviewOf(
  tool: string,
  blocks: readonly string[],
): { customPreview?: CustomAppPreview } {
  const found = CUSTOM_DRAFT_TOOLS.has(tool) ? resultIn(blocks, isCustomDraftResult) : undefined;
  if (found === undefined) {
    return {};
  }
  const { id, version, published, path, app } = found.result;
  return {
    customPreview: { app: id, title: app?.title ?? id, version, published, path },
  };
}

const isPlan = (value: unknown): value is Plan => Value.Check(Plan, value);

function planOf(tool: string, blocks: readonly string[]): { plan?: Plan } {
  const found = tool === PLAN ? resultIn(blocks, isPlan) : undefined;
  return found === undefined ? {} : { plan: found.result };
}

/**
 * What the chat keeps of a successful call's result: an Analysis result, a code run's script and
 * result with the queries it showed, an answer shown, a query's rows, a new metric's, segment's, or cube's preview, a
 * source's key form, or the agent's plan.
 */
export function shownOf(called: Called, blocks: readonly string[]): Omit<ToolDisplay, "image"> {
  const { tool } = called;
  return {
    ...analysisOf(tool, blocks),
    ...scriptOf(called, blocks),
    ...answerOf(tool, blocks),
    ...queryOf(tool, blocks),
    ...shownQueriesOf(tool, blocks),
    ...previewOf(tool, blocks),
    ...cubePreviewOf(tool, blocks),
    ...customPreviewOf(tool, blocks),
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
