// What the UI sees when a response cannot be read or an API call fails.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";

/** A failure the page can show as it is, with the command's error code when it sent one. */
export class ApiError extends Error {
  override readonly name = "ApiError";
  /** One of core's `ErrorCode`s, such as restricted or not_found. */
  readonly code: string | undefined;

  constructor(message: string, options?: ErrorOptions & { readonly code?: string | undefined }) {
    super(message, options);
    this.code = options?.code;
  }
}

export const UNREADABLE = "Dipper's server sent a reply the page can't read.";

export function parsed<T extends TSchema>(schema: T, value: unknown): Static<T> {
  if (!Value.Check(schema, value)) {
    throw new ApiError(UNREADABLE);
  }
  return value;
}
