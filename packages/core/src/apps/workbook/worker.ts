import { Worker } from "node:worker_threads";
import { CommandError } from "../../errors.ts";

// Parsing a reference runs under the same resource limits as evaluating a formula.
export async function workbookWorker<T>(
  url: URL,
  data: unknown,
  parse: (raw: unknown) => T,
): Promise<T> {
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
    return parse(await done.promise);
  } finally {
    clearTimeout(timeout);
    await child.terminate();
  }
}
