// Resolves a reference against the private, durable transcript, not the model's possibly compacted
// context or the capped rows used for number tags.
import { CommandError, Day, QueryInput, type ChartResult } from "@dipper/core";
import type { Context } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";
import type { Conversation, Cursor } from "@earendil-works/pi-durable";
import { Value } from "typebox/value";
import { sourceOf } from "../hooks/results.ts";
import { RUN_COMMAND } from "../command-runtime/command-names.ts";
import { textBlocks } from "../content/blocks.ts";
import { canChartResult, chartTableOf, QUERY, resultName } from "./shown.ts";

interface Source {
  readonly tool: string;
  readonly dates?: ChartResult["dates"];
  table?: ChartResult;
}

/** Reuse explicit query boundaries when the query had one fixed inclusive period. */
function queryDates(input: unknown): ChartResult["dates"] {
  if (!Value.Check(QueryInput, input) || input.timeDimensions?.length !== 1) {
    return undefined;
  }
  const dateRange = input.timeDimensions[0]?.dateRange;
  if (!Array.isArray(dateRange)) {
    return undefined;
  }
  const [first, last] = dateRange;
  return Value.Check(Day, first) && Value.Check(Day, last)
    ? { match: "in", periods: [{ first, last }] }
    : undefined;
}

function rememberCalls(
  message: Extract<Message, { role: "assistant" }>,
  ref: string,
  sources: Map<string, Source>,
): void {
  for (const block of message.content) {
    if (block.type !== "toolCall" || resultName(block.id) !== ref) {
      continue;
    }
    const tool = sourceOf(block);
    if (canChartResult(tool)) {
      const input = block.name === RUN_COMMAND ? block.arguments["input"] : block.arguments;
      sources.set(block.id, { tool, dates: tool === QUERY ? queryDates(input) : undefined });
    }
  }
}

function remember(message: Message, ref: string, sources: Map<string, Source>): void {
  if (message.role === "assistant") {
    rememberCalls(message, ref, sources);
  } else if (message.role === "toolResult" && !message.isError) {
    const source = sources.get(message.toolCallId);
    if (source !== undefined) {
      const table = chartTableOf(source.tool, textBlocks(message.content));
      if (table !== undefined) {
        source.table = { ...table, ...(source.dates === undefined ? {} : { dates: source.dates }) };
      }
    }
  }
}

/** A previously successful result from this conversation, or no result. Never searches other chats. */
export async function chartResultIn(
  conversation: Conversation,
  ref: string,
  context: Context,
): Promise<ChartResult | undefined> {
  const sources = new Map<string, Source>();
  let cursor: Cursor | undefined;
  do {
    const page = await conversation.entries({ order: "ascending" }, 200, cursor, context);
    for (const entry of page.items) {
      for (const message of entry.model ?? []) {
        remember(message, ref, sources);
      }
    }
    cursor = page.next;
  } while (cursor !== undefined);
  const tables = [...sources.values()].flatMap(({ table }) => (table === undefined ? [] : [table]));
  if (tables.length > 1) {
    throw new CommandError(
      "invalid_input",
      "More than one saved result has that name. Give the exact rows instead if you know which result to use.",
    );
  }
  return tables[0];
}
