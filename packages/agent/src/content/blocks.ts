// Read and write Pi message content without knowing which command ran or what the chat displays.
import type { Message } from "@earendil-works/pi-ai";
import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";

const Result = Type.Object({
  result: Type.Unknown(),
  asOf: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

/** A tool's reply, in words. */
export const said = (text: string): ToolExecutionResult => ({ output: [{ type: "text", text }] });

/** A tool's refusal, in words. */
export const failed = (text: string): ToolExecutionResult => ({ ...said(text), isError: true });

/** The result with these words after its output. */
export const withText = (result: ToolExecutionResult, ...texts: string[]): ToolExecutionResult => ({
  ...result,
  output: [...(result.output ?? []), ...texts.map((text) => ({ type: "text" as const, text }))],
});

/** Keep each text block separate so a label and the result it wraps can be read independently. */
export function textBlocks(content: Exclude<Message["content"], string>): string[] {
  return content.flatMap((block) => (block.type === "text" ? [block.text] : []));
}

/** The text a person reads, with non-text blocks left out. */
export function messageText(content: Message["content"]): string {
  return typeof content === "string" ? content : textBlocks(content).join("");
}

/** A check that a value fits the schema, for resultIn. */
export const fits =
  <T extends TSchema>(schema: T) =>
  (value: unknown): value is Static<T> =>
    Value.Check(schema, value);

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
