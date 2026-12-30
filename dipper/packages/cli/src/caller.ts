// How the CLI runs a command: on a Dipper server, or in this process. Everything after the call,
// such as --out and --wait, works the same through either.
import { fits, type Static, type TSchema } from "@dipper/core/browser";
import { CallError, type Reply } from "./io.ts";

/** The commands whose CSV can be too big to hold, each with the server's route that streams it. */
const STREAMED = {
  "export.dataset": "/api/downloads/dataset",
  "warehouse.export": "/api/downloads/warehouse",
} as const;

export type Streamed = keyof typeof STREAMED;

export const isStreamed = (name: string): name is Streamed => Object.hasOwn(STREAMED, name);

export const routeOf = (name: Streamed): string => STREAMED[name];

/** A CSV, arriving in pieces. */
export interface Download {
  readonly ok: true;
  readonly filename: string;
  /** A local stream's outcome waits for the final file write. HTTP is accounted for by the server. */
  readonly finish?: (delivered: boolean) => Promise<void>;
  /** Throws for a failure after the first piece. */
  readonly pieces: AsyncIterable<Uint8Array | string>;
}

type Failed = Extract<Reply, { ok: false }>;

/** Each throws a CallError when the command couldn't be run at all. */
export interface Caller {
  readonly call: (name: string, input: unknown) => Promise<Reply>;
  /** A command whose CSV is never held whole. */
  readonly download: (name: Streamed, input: unknown) => Promise<Download | Failed>;
}

/** A command's input, or another object by its fields. */
export type Fields = Readonly<Record<string, unknown>>;

/** Reads a command's result, checked. Throws a CallError when it fails or has another form. */
export async function readOf<S extends TSchema>(
  caller: Caller,
  name: string,
  input: unknown,
  schema: S,
): Promise<Static<S>> {
  const answer = await caller.call(name, input);
  if (!answer.ok) {
    throw new CallError(answer.error.code, answer.error.message);
  }
  if (!fits(schema, answer.result)) {
    throw new CallError("upstream", `${name} answered in a form this CLI can't read.`);
  }
  return answer.result;
}
