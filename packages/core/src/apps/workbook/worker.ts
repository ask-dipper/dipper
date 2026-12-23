import { Worker } from "node:worker_threads";
import Type, { type Static, type TSchema } from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../../errors.ts";

const Problem = Type.Object({ problem: Type.String() });

// Parsing a reference runs under the same resource limits as evaluating a formula.
// The worker answers with what the schema describes, or with the problem it found.
export async function workbookWorker<S extends TSchema>(
  url: URL,
  data: unknown,
  schema: S,
  unreadable: string,
): Promise<Static<S>> {
  const child = new Worker(url, {
    workerData: data,
    execArgv: [],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32 },
  });
  const done = Promise.withResolvers<unknown>();
  const fail = () => {
    done.reject(
      new CommandError(
        "upstream",
        "Couldn’t calculate this workbook. Check the formulas or simplify the calculation.",
      ),
    );
  };
  const timeout = setTimeout(fail, 15000);
  try {
    child.once("message", done.resolve);
    child.once("error", fail);
    child.once("exit", fail);
    const reply = await done.promise;
    if (Value.Check(schema, reply)) {
      return reply;
    }
    if (Value.Check(Problem, reply)) {
      throw new CommandError("invalid_input", reply.problem);
    }
    throw new CommandError("upstream", unreadable);
  } finally {
    clearTimeout(timeout);
    await child.terminate();
  }
}
