// What the UI sees when a response cannot be read or an API call fails.
import { CommandEnvelope as Envelope } from "@dipper/core/browser";
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";

/** A failure the page can show as it is, with the command's error code when it sent one. */
export class ApiError extends Error {
  override readonly name: string = "ApiError";
  /** One of core's `ErrorCode`s, such as restricted or not_found. */
  readonly code: string | undefined;

  constructor(message: string, options?: ErrorOptions & { readonly code?: string | undefined }) {
    super(message, options);
    this.code = options?.code;
  }
}

/** The server didn't answer, so the same request may work once it does. */
export class UnreachableError extends ApiError {
  override readonly name = "UnreachableError";
}

export const isUnreachable = (error: unknown): boolean => error instanceof UnreachableError;

export const UNREADABLE = "Dipper's server sent a reply the page can't read.";

export function parsed<T extends TSchema>(schema: T, value: unknown): Static<T> {
  if (!Value.Check(schema, value)) {
    throw new ApiError(UNREADABLE);
  }
  return value;
}

export async function readJson(response: Response): Promise<unknown> {
  return response.json().catch((cause: unknown) => {
    throw new ApiError(UNREADABLE, { cause });
  });
}

export function requestError(
  cause: unknown,
  signal: AbortSignal,
  deadline: AbortSignal,
  timeoutMs: number,
): ApiError {
  if (!signal.aborted) {
    return cause instanceof ApiError
      ? cause
      : new UnreachableError("Can't reach Dipper's server.", { cause });
  }
  const timedOut = deadline.aborted && signal.reason === deadline.reason;
  return new ApiError(
    timedOut
      ? `Dipper didn't answer within ${String(timeoutMs / 1000)} seconds.`
      : "The request was canceled.",
    { cause },
  );
}

/** A successful command envelope, or an ApiError with the command's message. */
export function successful(body: unknown): Extract<Static<typeof Envelope>, { ok: true }> {
  const envelope = parsed(Envelope, body);
  if (!envelope.ok) {
    throw new ApiError(envelope.error.message, { code: envelope.error.code });
  }
  return envelope;
}
