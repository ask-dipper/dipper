// What the chat shows of a successful call's result, read back out of the tool result's text
// blocks (content/result-label.ts labels them). A live run (events.ts) and a reloaded conversation
// (history.ts) both read it here, so they always show the same things:
// - what a function worked out (function.run), or an AI model filled in (ai.ask);
// - a chart or table the agent showed as an answer (concept/chat.md#answers);
// - a query.run result (concept/chat.md#numbers): the rows a number tag in the agent's text points
//   into, under the name the result's label gave it, so the chat can check each quoted number
//   against the stored value and show where it came from.
import {
  AI_NOTE,
  FunctionResult,
  MemoryLearned,
  Answer,
  CodeResult,
  CubePreviewResult,
  type ChartResult,
  DraftPreview,
  ConnectionKeyForm,
  KeyForm,
  QueryResult,
  queryPreview,
  type ChatStep,
} from "@dipper/core";
import { Compile } from "typebox/schema";
import { CODE_RUN, PLAN, QUERY } from "../content/command-names.ts";
import { resultNameIn, shownName, tableKindOf, type TableKind } from "../content/result-label.ts";
import { fits, resultIn } from "../content/blocks.ts";
import {
  ContextRead,
  Plan,
  type CustomAppPreview,
  type ImageRef,
  type McpToolUsed,
  type MemorySaved,
  type SavedQuery,
  type Script,
  type ShownAnswer,
  type ToolDisplay,
} from "../browser.ts";
import { cardsIn } from "./script-cards.ts";
import { customPreviewIn, scriptSteps } from "./script-steps.ts";

/** The most rows kept for the chat. A tag for a later row shows as plain text. */
const SAVED_ROWS = 500;

// Query previews may already have validated and discarded the rows past the display cap.
const queryRows = Compile(QueryResult);
const isQuery = (value: unknown): value is QueryResult => queryRows.Check(value);

/** A metric's or segment's numbers. The result's shape tells them from a cube's. */
function previewOf(blocks: readonly string[]): { preview?: DraftPreview } {
  const found = resultIn(blocks, fits(DraftPreview));
  return found === undefined ? {} : { preview: found.result };
}

/** A new cube's preview, which the chat draws as a card too. */
function cubePreviewOf(blocks: readonly string[]): { cubePreview?: CubePreviewResult } {
  const found = resultIn(blocks, fits(CubePreviewResult));
  return found === undefined ? {} : { cubePreview: found.result };
}

/**
 * A source's key form (concept/connectors.md#the-key), which the chat draws for the person to fill
 * in. What they enter goes from the form to the settings folder, never back through the agent.
 */
function keyFormOf(blocks: readonly string[]): { keyForm?: KeyForm } {
  const found = resultIn(blocks, fits(KeyForm));
  return found === undefined ? {} : { keyForm: found.result };
}

/** An outside API's key form (concept/connections.md#saving-one), drawn the same way. */
function connectionFormOf(blocks: readonly string[]): { connectionForm?: ConnectionKeyForm } {
  const found = resultIn(blocks, fits(ConnectionKeyForm));
  return found === undefined ? {} : { connectionForm: found.result };
}

/** What people wrote that the agent read. The result is already masked for whoever asked. */
function contextOf(blocks: readonly string[]): { context?: ContextRead } {
  const found = resultIn(blocks, fits(ContextRead));
  if (found === undefined) {
    return {};
  }
  const { text, sources, more } = found.result;
  return { context: { text, sources, more } };
}

/** A preference Dipper saved, which the chat shows as a receipt with Undo. */
function memoryOf(blocks: readonly string[]): { memory?: MemorySaved } {
  const receipt = resultIn(blocks, fits(MemoryLearned))?.result.receipt;
  if (receipt === undefined) {
    return {};
  }
  const { action, category, revision } = receipt;
  return { memory: { action, category, revision } };
}

function analysisOf(tool: string, blocks: readonly string[]): { analysis?: FunctionResult } {
  const found =
    tableKindOf(tool) === "function" ? resultIn(blocks, fits(FunctionResult)) : undefined;
  return found === undefined ? {} : { analysis: found.result };
}

function priorChart(blocks: readonly string[]): ChartResult | undefined {
  const found = resultIn(blocks, fits(Answer));
  if (found === undefined || found.result.analysis === undefined) {
    return undefined;
  }
  const { current, columns, note } = found.result.result;
  const { rows, truncated, dates } = current;
  return { table: { columns, rows, truncated }, dates, note, asOf: found.asOf };
}

/** A code run's table: its answer's, or the nth query it showed. */
function codeTable(blocks: readonly string[], shown?: number): ChartResult | undefined {
  const run = resultIn(blocks, fits(CodeResult))?.result;
  if (shown !== undefined) {
    const query = run?.shown?.[shown - 1];
    return query === undefined ? undefined : { table: query.result, asOf: query.asOf };
  }
  return run?.table === undefined
    ? undefined
    : {
        table: { ...run.table, truncated: false },
        ...(run.ai === true ? { note: AI_NOTE } : {}),
      };
}

/** A function's nth table, or its first. */
function functionTable(blocks: readonly string[], shown = 1): ChartResult | undefined {
  const found = resultIn(blocks, fits(FunctionResult));
  const table = Object.values(found?.result.tables ?? {})[shown - 1];
  return found === undefined || table === undefined
    ? undefined
    : {
        table,
        asOf: found.asOf,
        note: found.result.warnings.length === 0 ? null : found.result.warnings.join(" "),
      };
}

/**
 * Read the typed table before applying the row cap for number tags. `shown` picks one of the
 * queries a code run showed, or one of the tables a function returned.
 */
export function chartTableOf(
  kind: TableKind,
  blocks: readonly string[],
  shown?: number,
): ChartResult | undefined {
  if (kind === "code") {
    return codeTable(blocks, shown);
  }
  if (kind === "function") {
    return functionTable(blocks, shown);
  }
  if (shown !== undefined) {
    return undefined;
  }
  if (kind === "query") {
    const found = resultIn(blocks, isQuery);
    return found === undefined ? undefined : { table: found.result, asOf: found.asOf };
  }
  return priorChart(blocks);
}

/** A call as the chat remembers it until its result comes: its command, and a code run's script. */
export interface Called {
  readonly tool: string;
  /** The tool of an MCP server it calls, by the server's ID and the tool's own name. */
  readonly mcp?: McpToolUsed;
  /** Set while Dipper may try out what a routine's function would change, before it asks. */
  readonly tries?: true;
  readonly code?: string;
}

function scriptOf({ tool, code }: Called, blocks: readonly string[]): { script?: Script } {
  const found =
    tool === CODE_RUN && code !== undefined ? resultIn(blocks, fits(CodeResult)) : undefined;
  return found === undefined || code === undefined
    ? {}
    : { script: { code, result: found.result } };
}

function answerOf(blocks: readonly string[]): { answer?: ShownAnswer } {
  const found = resultIn(blocks, fits(Answer));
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
  const queries = tool === CODE_RUN ? resultIn(blocks, fits(CodeResult))?.result.shown : undefined;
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

function customPreviewOf(blocks: readonly string[]): { customPreview?: CustomAppPreview } {
  const customPreview = customPreviewIn(blocks);
  return customPreview === undefined ? {} : { customPreview };
}

/** What a script's custom app writes show, which stays when the script fails after them. */
function scriptPreviewsOf(
  tool: string,
  blocks: readonly string[],
): { customPreviews?: CustomAppPreview[] } {
  const customPreviews = tool === CODE_RUN ? scriptSteps(blocks)?.customPreviews : undefined;
  return customPreviews === undefined ? {} : { customPreviews };
}

type Card = (blocks: readonly string[]) => Omit<ToolDisplay, "image" | "images">;

/** The commands whose own result the chat draws. A script refuses each or carries it. */
const CARDS: Readonly<Partial<Record<ChatStep, Card>>> = {
  "answer.show": answerOf,
  recall: contextOf,
  "memory.learn": memoryOf,
  "draft.preview": (blocks) => ({ ...previewOf(blocks), ...cubePreviewOf(blocks) }),
  "app.custom.create": customPreviewOf,
  "app.custom.edit": customPreviewOf,
  "connection.key.form": connectionFormOf,
  "source.key.form": keyFormOf,
};
const cards = new Map<string, Card>([
  ...Object.entries(CARDS),
  // No script can run these: one is for the chat alone, and old conversations keep the others.
  ["answer.chart", answerOf],
  ["answer.from_app", answerOf],
  ["context.assemble", contextOf],
]);

function planOf(tool: string, blocks: readonly string[]): { plan?: Plan } {
  const found = tool === PLAN ? resultIn(blocks, fits(Plan)) : undefined;
  return found === undefined ? {} : { plan: found.result };
}

/**
 * What the chat keeps of a successful call's result: a function's result, a code run's script and
 * result with the queries it showed, an answer shown, a query's rows, a new metric's, segment's, or cube's preview, a
 * source's key form, what people wrote that it read, or the agent's plan.
 */
export function shownOf(
  called: Called,
  blocks: readonly string[],
): Omit<ToolDisplay, "image" | "images"> {
  const { tool } = called;
  return {
    ...analysisOf(tool, blocks),
    ...scriptOf(called, blocks),
    ...queryOf(tool, blocks),
    ...shownQueriesOf(tool, blocks),
    ...scriptPreviewsOf(tool, blocks),
    ...cards.get(tool)?.(blocks),
    ...planOf(tool, blocks),
  };
}

/** A call's result as its conversation keeps it. */
export interface Ended {
  readonly ok: boolean;
  readonly blocks: readonly string[];
  /** What the result keeps for the chat alone. */
  readonly details?: unknown;
  readonly images: readonly ImageRef[];
}

function picturesOf({ ok, images }: Ended): Pick<ToolDisplay, "image" | "images"> {
  const [image, ...rest] = ok ? images : [];
  if (image === undefined) {
    return {};
  }
  return rest.length === 0 ? { image } : { images: [image, ...rest] };
}

/** What the chat shows after a call ended. Of a failed one, only what a script did before it failed. */
export function shownAfter(called: Called, ended: Ended): ToolDisplay {
  const { ok, blocks, details } = ended;
  return {
    ...(ok ? shownOf(called, blocks) : scriptPreviewsOf(called.tool, blocks)),
    ...cardsIn(called.tool, details),
    ...picturesOf(ended),
  };
}
