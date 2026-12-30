// What a tool call sends back, as hosts read it: the same JSON as text, for hosts that read only
// text, and as structured content.
import { Screenshot, type Envelope } from "@dipper/core";
import { QueryRunInput } from "@dipper/core/browser";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { Value } from "typebox/value";

/** A successful tool result that carries this content. */
function structured(content: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(content) }], structuredContent: content };
}

/**
 * A success as `{ result, asOf }` in JSON, or a tool error with the code and message. `asOf` is
 * there only for a data result, such as query's or dataset.run's, and no tool declares an output
 * schema, so hosts that don't read it see only the result they always did.
 */
export function toolResult(envelope: Envelope): CallToolResult {
  if (!envelope.ok) {
    const text = `${envelope.error.code}: ${envelope.error.message}`;
    return { isError: true, content: [{ type: "text", text }] };
  }
  const { result, asOf } = envelope;
  const dated = asOf === undefined ? {} : { asOf };
  if (Value.Check(Screenshot, result)) {
    const { base64, mimeType, ...shown } = result;
    const body = { result: { ...shown, picture: "The screenshot follows as an image." }, ...dated };
    return appendPicture(structured(body), { base64, mimeType });
  }
  return structured({ result, ...dated });
}

/** Appends an image, or a note that there is none, while preserving structuredContent. */
export function appendPicture(
  called: CallToolResult,
  picture: { readonly base64: string; readonly mimeType: string } | string,
): CallToolResult {
  const extra: CallToolResult["content"][number] =
    typeof picture === "string"
      ? { type: "text", text: picture }
      : { type: "image", data: picture.base64, mimeType: picture.mimeType };
  return { ...called, content: [...called.content, extra] };
}

/** Give the view the filters that ran, without changing the tool's text or structured result. */
export function withQueryContext(called: CallToolResult, args: unknown): CallToolResult {
  if (called.isError === true || !Value.Check(QueryRunInput, args)) {
    return called;
  }
  const { timeDimensions, filters, segments, limit, sql } = args;
  const queryContext = { timeDimensions, filters, segments, limit, hasSql: sql !== undefined };
  return { ...called, _meta: { ...called._meta, queryContext } };
}
