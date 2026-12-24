// Why a call to a Dipper server gave no envelope. Each kind says whether the command can have run,
// which decides whether the CLI may run it another way.
import { CallError } from "../io.ts";

type Kind =
  /** Nothing was sent: the address didn't answer. */
  | "unreachable"
  /** It was sent, and the connection broke before the reply ended. */
  | "broken"
  /** The server doesn't know who is calling, so it ran nothing. */
  | "signed_out"
  /** The input is over what the server reads, so it ran nothing. */
  | "too_large"
  /** The server is up but another part of it, such as its proxy, answered. */
  | "unexpected";

export class ServerError extends CallError {
  readonly kind: Kind;

  constructor(kind: Kind, message: string, options?: ErrorOptions) {
    const code = kind === "signed_out" ? "forbidden" : "upstream";
    super(kind === "too_large" ? "invalid_input" : code, message, options);
    this.name = "ServerError";
    this.kind = kind;
  }

  /** Whether a read is worth trying again. */
  get passing(): boolean {
    return this.kind === "unreachable" || this.kind === "broken" || this.kind === "unexpected";
  }

  /** Whether the server certainly ran nothing. */
  get ranNothing(): boolean {
    return !this.passing || this.kind === "unreachable";
  }
}
