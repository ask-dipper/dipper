/**
 * Why a command failed. The envelope's compatibility rules are deferred (CONCEPT.md), so codes
 * are added only when a caller needs to tell a new failure apart.
 */
export type ErrorCode =
  | "invalid_input"
  | "forbidden"
  /** The query names a Cube member that is in the model but the caller's groups can't query. */
  | "restricted"
  | "unknown_command"
  | "upstream"
  /** The stack has no service or database for the command, such as no Dagster. Retrying won't help. */
  | "not_set_up"
  /** A file in the client repo has problems, which `dipper validate` lists. Retrying won't help. */
  | "invalid_file"
  /** The thing doesn't exist, or the caller's groups can't see it. */
  | "not_found"
  /** The app was archived, and the caller could see it before. Restoring it brings it back. */
  | "archived"
  /** Someone changed the thing since the caller read it, or two changes collide. Read it again. */
  | "conflict"
  /** A change in another tool may or may not have happened. Someone has to look before trying again. */
  | "unsure"
  /** A run stopped after it changed another tool. A new one would start over, so look there first. */
  | "partway"
  /** Dipper is still trying out what the command would do. The same command again goes on from there. */
  | "still_checking";

/** Why something failed, in exact words and in words for someone who isn't technical. */
export interface Explained {
  readonly message: string;
  readonly plain: string;
}

/** An expected failure. The command layer turns it into a failure envelope. */
export class CommandError extends Error {
  readonly code: ErrorCode;
  /** The message in everyday words, where it has them. Only Dipper's own pages show it. */
  readonly plain: string | undefined;

  constructor(code: ErrorCode, why: string | Explained, options?: ErrorOptions) {
    super(typeof why === "string" ? why : why.message, options);
    this.name = "CommandError";
    this.code = code;
    this.plain = typeof why === "string" ? undefined : why.plain;
  }
}

/** The caller's input can't be used, for the reason the message gives. */
export const invalidInput = (message: string): CommandError =>
  new CommandError("invalid_input", message);
