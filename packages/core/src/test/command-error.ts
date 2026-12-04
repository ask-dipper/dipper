// For tests of work that must fail: the CommandError it fails with.
import { CommandError } from "../errors.ts";

/** The CommandError this work fails with. Work that succeeds, or fails another way, throws. */
export async function failure(work: Promise<unknown>): Promise<CommandError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  if (!(error instanceof CommandError)) {
    throw new Error(`Expected a CommandError, got ${String(error)}`);
  }
  return error;
}
