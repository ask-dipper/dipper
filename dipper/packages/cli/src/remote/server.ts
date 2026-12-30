// Runs commands on a Dipper web server through its JSON API, POST /api/commands/:name, and
// streams a CSV from a route of its own under POST /api/downloads.
import { CommandEnvelope, fits } from "@dipper/core/browser";
import { isStreamed, routeOf, type Caller, type Download, type Streamed } from "../caller.ts";
import { refused, type Reply } from "../io.ts";
import { ServerError } from "./errors.ts";
import { jsonOf, piecesOf, send, type HttpReply } from "./http.ts";

/** A server, and what says who is calling it. */
export interface Server {
  readonly url: string;
  /** Sent as a bearer credential. Read for each request, since an operator's lasts a minute. */
  readonly credential?: () => string;
  /** The person picked, on a stack with no sign-in. */
  readonly as?: string;
  /** What to do when the server doesn't accept the credential. */
  readonly signInHint: string;
}

/** Marks the call for the usage log. It grants nothing. */
const CLIENT = { "x-dipper-client": "cli" };

export function headersFor({ credential }: Pick<Server, "credential">): Record<string, string> {
  return credential === undefined
    ? { ...CLIENT }
    : { ...CLIENT, authorization: `Bearer ${credential()}` };
}

/** A failure the reply's status alone names, or undefined for one whose body says. */
function statusError({ url, signInHint }: Server, status: number): ServerError | undefined {
  if (status === 401) {
    return new ServerError("signed_out", signInHint);
  }
  return status === 413
    ? new ServerError("too_large", `The input is larger than ${url} accepts.`)
    : undefined;
}

async function envelopeOf(server: Server, url: URL, reply: HttpReply): Promise<Reply> {
  const failure = statusError(server, reply.status);
  if (failure !== undefined) {
    reply.body.resume();
    throw failure;
  }
  const value = await jsonOf(url, reply);
  if (!fits(CommandEnvelope, value)) {
    throw new ServerError(
      "unexpected",
      `${url.origin} answered ${String(reply.status)} without a command's result.`,
    );
  }
  return value;
}

/** The envelope the command gives in process. The server sends only the CSV, in pieces. */
async function csvEnvelope({ filename, pieces }: Download): Promise<Reply> {
  const decoder = new TextDecoder();
  let csv = "";
  for await (const piece of pieces) {
    csv += typeof piece === "string" ? piece : decoder.decode(piece, { stream: true });
    if (csv.length > LONGEST_CSV) {
      return refused("invalid_input", "This CSV is too long to print as JSON. Save it with --out.");
    }
  }
  return { ok: true, result: { filename, csv: csv + decoder.decode() } };
}

/** Well under the longest string Node allows, since JSON escapes each quote and line break. */
const LONGEST_CSV = 128 * 1024 * 1024;

const FILENAME = /filename="([^"/\\]+)"/u;

export function serverCaller(server: Server): Caller {
  const post = async (path: string, input: unknown): Promise<[URL, HttpReply]> => {
    const url = new URL(path, server.url);
    if (server.as !== undefined) {
      url.searchParams.set("as", server.as);
    }
    const headers = { ...headersFor(server), "content-type": "application/json" };
    return [url, await send(url, { method: "POST", headers, body: JSON.stringify(input) })];
  };
  const download = async (
    name: Streamed,
    input: unknown,
  ): Promise<Download | Extract<Reply, { ok: false }>> => {
    const [url, reply] = await post(routeOf(name), input);
    if (reply.status === 200 && reply.type.startsWith("text/csv")) {
      const filename = FILENAME.exec(reply.headers["content-disposition"] ?? "")?.[1];
      return { ok: true, filename: filename ?? "download.csv", pieces: piecesOf(url, reply) };
    }
    const envelope = await envelopeOf(server, url, reply);
    return envelope.ok ? refused("upstream", `${url.origin} answered without the CSV.`) : envelope;
  };
  return {
    download,
    call: async (name, input) => {
      if (isStreamed(name)) {
        const opened = await download(name, input);
        return opened.ok ? csvEnvelope(opened) : opened;
      }
      // encodeURIComponent keeps a mistyped name, such as one with a slash, inside this route.
      const [url, reply] = await post(`/api/commands/${encodeURIComponent(name)}`, input);
      return envelopeOf(server, url, reply);
    },
  };
}
