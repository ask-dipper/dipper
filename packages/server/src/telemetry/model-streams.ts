// Node's fetch can reduce a broken response to "terminated". Observe the transport and decoder,
// never recording request data, addresses, response content, or the error's own words.
import { AsyncLocalStorage } from "node:async_hooks";
import { channel } from "node:diagnostics_channel";
import { finished as bodyFinished } from "node:stream/promises";
import Type from "typebox";
import { Value } from "typebox/value";

// Node has accepted web streams here since 18.14. The installed types list only Node streams.
declare module "stream/promises" {
  function finished(
    stream: NonNullable<Response["body"]>,
    options: { cleanup: true },
  ): Promise<void>;
}

const Created = Type.Object({ request: Type.Object({}) });
const Sent = Type.Object({
  request: Type.Object({}),
  socket: Type.Object({ remoteFamily: Type.Union([Type.Literal("IPv4"), Type.Literal("IPv6")]) }),
});
const Coded = Type.Object({ code: Type.Unknown() });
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
  family?: string;
  status?: number;
}

type Report = (fields: Record<string, string | number>) => void;

/** A socket can be reused or queued. Match its headers to the request created inside this fetch. */
function watchSockets(current: AsyncLocalStorage<RequestInfo>): () => void {
  const active = new WeakMap<object, RequestInfo>();
  const created = (event: unknown): void => {
    const info = current.getStore();
    if (info !== undefined && Value.Check(Created, event)) {
      active.set(event.request, info);
    }
  };
  const sent = (event: unknown): void => {
    if (Value.Check(Sent, event)) {
      const info = active.get(event.request);
      if (info !== undefined) {
        info.family = event.socket.remoteFamily;
      }
    }
  };
  const create = channel("undici:request:create");
  const send = channel("undici:client:sendHeaders");
  create.subscribe(created);
  send.subscribe(sent);
  return () => {
    create.unsubscribe(created);
    send.unsubscribe(sent);
    current.disable();
  };
}

function failureCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  const code = Value.Check(Coded, cause) ? cause.code : undefined;
  if (code === "UND_ERR_ABORTED" || code === "ABORT_ERR" || code === DOMException.ABORT_ERR) {
    return undefined;
  }
  return typeof code === "string" && codes.has(code) ? code : "unknown";
}

type Transport = typeof globalThis.fetch;

function isModelResponse(input: Request | URL | string, init?: RequestInit): boolean {
  const url = input instanceof Request ? input.url : String(input);
  const method = init?.method ?? (input instanceof Request ? input.method : undefined);
  return url === "https://api.openai.com/v1/responses" && method === "POST";
}

export function watchModelStreams(
  report: Report,
  send: Transport,
): { fetch: Transport; close: () => void } {
  const current = new AsyncLocalStorage<RequestInfo>();
  return {
    close: watchSockets(current),
    fetch: async (input, init) => {
      if (!isModelResponse(input, init)) {
        return send(input, init);
      }
      const info: RequestInfo = {};
      const start = performance.now();
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      const failed = (error: unknown): void => {
        const code = failureCode(error);
        // The SDK also aborts on cleanup after a real failure. Only ignore the abort itself.
        if (code !== undefined && !(signal?.aborted === true && signal.reason === error)) {
          report({ ...info, code, elapsed_ms: Math.round(performance.now() - start) });
        }
      };
      try {
        const response = await current.run(info, async () => send(input, init));
        info.status = response.status;
        // Decoding can fail after Undici has finished the HTTP request. Observe the body without
        // locking it, copying it, or changing the stream the provider reads and cancels.
        if (response.body !== null) {
          void bodyFinished(response.body, { cleanup: true }).catch(failed);
        }
        return response;
      } catch (error) {
        failed(error);
        throw error;
      }
    },
  };
}
