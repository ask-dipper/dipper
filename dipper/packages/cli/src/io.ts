// What every part of the CLI prints through: the command's envelope on stdout as JSON, and
// everything else on stderr.
import type { Readable, Writable } from "node:stream";
import type { ClientSettings } from "@dipper/core";
import type { CommandEnvelope } from "@dipper/core/browser";
import { USAGE } from "./usage.ts";

/** A command's envelope as it arrives. A newer server may send an error code this CLI lacks. */
export type Reply = CommandEnvelope;

/** Where the CLI reads its settings and prints. */
export interface Io {
  /** The environment the settings come from. Left out, the process's. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** Shows a question at the terminal, with no line break after it. Left out, `err` does. */
  readonly prompt?: (text: string) => void;
  /** How the CLI waits between reads of a run or a sign-in. Left out, it waits that long. */
  readonly pause?: (ms: number) => Promise<void>;
  /** Opens a page in the person's browser. Left out, the machine's own. */
  readonly openPage?: (url: string, settings: ClientSettings) => void;
  /**
   * The process's stdin and stdout: where `dipper mcp` reads and writes JSON-RPC, `--out -`
   * writes a file, and a key is typed.
   */
  readonly streams?: { readonly input: Readable; readonly output: Writable };
}

/** Io with whether --json asks for failures as envelopes too. */
export type Output = Io & { readonly json: boolean };

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const refused = (code: string, message: string): Extract<Reply, { ok: false }> => ({
  ok: false,
  error: { code, message },
});

/** Prints an envelope, and returns the exit code it means. */
export function outputEnvelope(io: Pick<Io, "out">, envelope: Reply): number {
  io.out(JSON.stringify(envelope, null, 2));
  return envelope.ok ? 0 : 1;
}

export function reportFailure(io: Output, code: string, message: string): number {
  if (io.json) {
    return outputEnvelope(io, refused(code, message));
  }
  complain(io, message);
  return 1;
}

export function argumentError(io: Output, message: string): number {
  return reportFailure(io, "invalid_input", io.json ? message : `${message}\n\n${USAGE}`);
}

/**
 * Text without control characters but line breaks and tabs. A reply can quote a web page or a
 * customer's words, and a server's error is whatever it sent, which must not drive the terminal.
 */
export const printable = (text: string): string => text.replaceAll(/(?![\n\t])\p{Cc}/gu, "");

/** Prints an error, or a message already in words, on stderr beside the result. */
export function complain(io: Pick<Io, "err">, error: unknown): void {
  io.err(`dipper: ${printable(messageOf(error))}`);
}

/** A failure to report as the envelope the command would have given. */
export class CallError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CallError";
    this.code = code;
  }
}
