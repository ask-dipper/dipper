// Node's fetch can reduce a broken response to "terminated". Observe the transport before that
// happens. Only keep timing, address family and fixed codes, never headers, addresses or bodies.
import { channel } from "node:diagnostics_channel";
import Type from "typebox";
import { Value } from "typebox/value";

const Sent = Type.Object({
  request: Type.Object({
    method: Type.Literal("POST"),
    origin: Type.Literal("https://api.openai.com"),
    path: Type.Literal("/v1/responses"),
  }),
  socket: Type.Object({ remoteFamily: Type.Union([Type.Literal("IPv4"), Type.Literal("IPv6")]) }),
});
const Received = Type.Object({
  request: Type.Object({}),
  response: Type.Object({ statusCode: Type.Integer() }),
});
const Failed = Type.Object({
  request: Type.Object({}),
  error: Type.Object({ code: Type.Unknown() }),
});
const codes = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "UND_ERR_SOCKET",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "Z_BUF_ERROR",
  "Z_DATA_ERROR",
]);

interface RequestInfo {
  readonly family: string;
  readonly start: number;
  status?: number;
}

/** Undici shares the request object across channels, including on reused sockets. */
export function watchModelStreams(
  report: (fields: Record<string, string | number>) => void,
): () => void {
  const active = new WeakMap<object, RequestInfo>();
  const sent = (event: unknown): void => {
    if (Value.Check(Sent, event)) {
      active.set(event.request, { family: event.socket.remoteFamily, start: performance.now() });
    }
  };
  const received = (event: unknown): void => {
    if (Value.Check(Received, event)) {
      const info = active.get(event.request);
      if (info !== undefined) {
        info.status = event.response.statusCode;
      }
    }
  };
  const failed = (event: unknown): void => {
    if (!Value.Check(Failed, event)) {
      return;
    }
    const info = active.get(event.request);
    const { code } = event.error;
    // An explicit stop can surface as an Undici abort, a Node abort or a DOM AbortError.
    if (
      info === undefined ||
      code === "UND_ERR_ABORTED" ||
      code === "ABORT_ERR" ||
      code === DOMException.ABORT_ERR
    ) {
      return;
    }
    const { start, ...fields } = info;
    report({
      ...fields,
      code: typeof code === "string" && codes.has(code) ? code : "unknown",
      elapsed_ms: Math.round(performance.now() - start),
    });
  };
  const channels = [
    [channel("undici:client:sendHeaders"), sent],
    [channel("undici:request:headers"), received],
    [channel("undici:request:error"), failed],
  ] as const;
  for (const [source, listener] of channels) {
    source.subscribe(listener);
  }
  return () => {
    for (const [source, listener] of channels) {
      source.unsubscribe(listener);
    }
  };
}
