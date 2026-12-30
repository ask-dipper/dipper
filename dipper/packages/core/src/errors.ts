// Shared with the app contracts and the browser-facing core API.
import { CommandError, type ErrorCode, type Explained } from "@dipper/contracts";

export { CommandError, invalidInput } from "@dipper/contracts";
export type { ErrorCode, Explained } from "@dipper/contracts";

/** The part of the stack a command needs, or the refusal where this Dipper has none. */
export function required<T>(
  part: T | undefined,
  why: string | Explained,
  code: ErrorCode = "not_set_up",
): T {
  if (part === undefined) {
    throw new CommandError(code, why);
  }
  return part;
}

/** For a promise's catch: a refusal with one of the codes gives the fallback, and other errors pass through. */
export function ifRefused<T>(fallback: T, ...codes: ErrorCode[]): (error: unknown) => T {
  return (error) => {
    if (error instanceof CommandError && codes.includes(error.code)) {
      return fallback;
    }
    throw error;
  };
}

/** For a promise's catch: a missing file gives the fallback, and other errors pass through. */
export function ifMissing<T>(fallback: T): (error: unknown) => T {
  return (error) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return fallback;
    }
    throw error;
  };
}
