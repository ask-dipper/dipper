// Runs one access.edit op the way the people page does, and answers with that op's result alone,
// so a test reads like the op it checks. Any other command runs as it is.
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context, Envelope } from "../command.ts";
import { runCommand } from "../registry.ts";

const Results = Type.Object({ results: Type.Array(Type.Unknown()) });

/**
 * access.edit with the one op, such as runAccess("group.create", { group: "brand", ... }, as), or
 * the command by that name, such as access.list.
 */
export async function runAccess(name: string, input: unknown, context: Context): Promise<Envelope> {
  if (!/^(?:group|scope|person)\./u.test(name)) {
    return runCommand(name, input, context);
  }
  const fields = typeof input === "object" && input !== null ? input : {};
  const ran = await runCommand("access.edit", { ops: [{ op: name, ...fields }] }, context);
  if (!ran.ok || !Value.Check(Results, ran.result)) {
    return ran;
  }
  return { ok: true, result: ran.result.results[0] };
}
