// A change a function asks for in another tool: a request through a connection, or a call of an MCP
// server's tool, which the chat can also call by itself. Whichever it is, it is recorded and sent the
// same way, and a function's count against one limit (make.ts).
import type { CommandError } from "../errors.ts";
import type { ChangeEnd } from "../usage/audit.ts";
import type { OutsideChange } from "../usage/outside-change.ts";
import type { Held } from "./schema.ts";

/** How one change ended, with the answer the function gets, or why it gets none. */
export type Sent<T> = { readonly end: ChangeEnd } & (
  { readonly answer: T } | { readonly refusal: CommandError }
);

export interface WantedChange<T> {
  /** The connection's or the server's ID. */
  readonly tool: string;
  readonly service: OutsideChange["service"];
  /** What it would send, as one line (words.ts). */
  readonly words: string;
  /**
   * What the record keeps in place of the words and the answer, for a change made with someone's own
   * sign-in: which tool it was, and nothing of what their account sent or said.
   */
  readonly keeps?: string | undefined;
  /** All it would send, to look through for contact details Dipper hid. */
  readonly sends: unknown;
  /** Why it may not be sent at all, such as a tool that asks first. It ends the run, a dry one too. */
  readonly refusal?: CommandError | undefined;
  /** Sends it, once. Throws where no answer came. */
  readonly send: (signal: AbortSignal | undefined) => Promise<Sent<T>>;
}

/** Makes the change and gives its answer, or in a dry run only keeps it. */
export type OnChange = <T>(wanted: WantedChange<T>) => Promise<T | Held>;
