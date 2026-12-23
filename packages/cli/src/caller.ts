// How the CLI runs a command: on a Dipper server, or in this process. Everything after the call,
// such as --out and --wait, works the same through either.
import type { Reply } from "./io.ts";

/** The one command whose result has its own route, since its file has no size limit. */
export const EXPORT_DATASET = "export.dataset";

/** A dataset's CSV, arriving in pieces. */
export interface Download {
  readonly ok: true;
  readonly filename: string;
  /** Throws for a failure after the first piece. */
  readonly pieces: AsyncIterable<Uint8Array | string>;
}

type Failed = Extract<Reply, { ok: false }>;

/** Each throws a CallError when the command couldn't be run at all. */
export interface Caller {
  readonly call: (name: string, input: unknown) => Promise<Reply>;
  /** export.dataset, whose CSV is never held whole. */
  readonly download: (input: unknown) => Promise<Download | Failed>;
}
