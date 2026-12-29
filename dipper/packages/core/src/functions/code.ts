// A short name for what someone allowed, such as a function's code, which differs once any of it
// changes.
import { createHash } from "node:crypto";
import { CommandError } from "../errors.ts";
import { canonical } from "../json.ts";

export const codeName = (value: unknown): string =>
  createHash("sha256").update(canonical(value)).digest("hex").slice(0, 16);

/** Refuses a run of other code than the caller allowed. */
export function checkCode(
  name: string,
  allowed: string | undefined,
  sources: Readonly<Record<string, string>>,
): void {
  if (allowed !== undefined && codeName(sources) !== allowed) {
    throw new CommandError(
      "forbidden",
      `${name} or a function it uses was changed since someone allowed this, so it didn't run. Try it again with function.run, then allow it with the new code.`,
    );
  }
}
