// On-demand Python function execution for custom apps (concept/custom-apps.md):
// runs functions/<name>.py in Dipper's isolated, no-network Docker sandbox with bounded JSON I/O,
// AbortSignal cancellation, and an explicit label that its result isn't governed.
import { CUSTOM_CALCULATION } from "@dipper/contracts";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context } from "../../command.ts";
import type { Envelope } from "../../calls/command.ts";
import { CommandError } from "../../errors.ts";
import { sandboxUnavailableError } from "../../sandbox/unavailable.ts";
import { LIMITS, type Limits } from "../../sandbox/limits.ts";
import { calculationTurn } from "../../sandbox/turns.ts";
import { functionsUsedBy } from "../functions.ts";
import { readCustomPackage } from "./draft.ts";
import type { CustomPythonResult } from "./schema.ts";

const FN_NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
const FN_PATH_RE = /^functions\/([a-z][a-z0-9_]{0,63})\.py$/;
const MAX_INPUT_BYTES = 256_000;
const PRINTED_CAP = 4_000;

/** Bounded limits for on-demand custom app Python functions: 30s timeout, zero command calls. */
const PYTHON_LIMITS: Limits = {
  ...LIMITS,
  ms: 30_000,
  calls: 0,
};

const HarnessOutput = Type.Object({ output: Type.Unknown() });

/** Accepts either "simulate_winback" or "functions/simulate_winback.py". */
function normalizeFunctionName(raw: string): string {
  const pathMatch = FN_PATH_RE.exec(raw);
  if (pathMatch?.[1] !== undefined) {
    return pathMatch[1];
  }
  if (FN_NAME_RE.test(raw)) {
    return raw;
  }
  throw new CommandError(
    "invalid_input",
    `Invalid Python function name "${raw}". Name a file under functions/<name>.py.`,
  );
}

function buildPythonHarness(source: string, inputJson: string, fnName: string): string {
  return [
    "import json, dipper",
    `_dipper_source = ${JSON.stringify(source)}`,
    `_dipper_payload = json.loads(${JSON.stringify(inputJson)})`,
    "_dipper_ns = {'__name__': '__dipper_function__'}",
    `exec(compile(_dipper_source, ${JSON.stringify(`functions/${fnName}.py`)}, 'exec'), _dipper_ns, _dipper_ns)`,
    "_dipper_run = _dipper_ns.get('run')",
    "if not callable(_dipper_run):",
    `    raise RuntimeError('functions/${fnName}.py must define a callable def run(input): function.')`,
    "_dipper_result = _dipper_run(_dipper_payload)",
    "dipper.answer(json.dumps({'output': _dipper_result}, allow_nan=False))",
  ].join("\n");
}

const denyAllCalls = async (): Promise<Envelope> =>
  Promise.resolve({
    ok: false,
    error: {
      code: "forbidden",
      message: "Custom app Python functions cannot invoke Dipper commands directly.",
    },
  });

function parseOutput(answer: string | undefined, fnName: string): unknown {
  if (answer === undefined) {
    throw new CommandError(
      "invalid_input",
      `functions/${fnName}.py finished without returning a JSON result.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer);
  } catch (error) {
    throw new CommandError(
      "invalid_input",
      `functions/${fnName}.py returned output that isn't valid JSON.`,
      { cause: error },
    );
  }
  if (!Value.Check(HarnessOutput, parsed)) {
    throw new CommandError(
      "invalid_input",
      `functions/${fnName}.py returned an unexpected output envelope.`,
    );
  }
  return parsed.output;
}

/** Runs one declared functions/<name>.py inside the no-network sandbox. What it returns isn't governed. */
export async function runCustomPython(
  context: Context,
  input: {
    readonly app: string;
    readonly fn: string;
    readonly input?: unknown;
    readonly draft?: boolean | undefined;
  },
): Promise<CustomPythonResult> {
  const fnName = normalizeFunctionName(input.fn);
  const path = `functions/${fnName}.py`;
  const pkg = await readCustomPackage(context, input.app, input.draft === true, [path]);
  const declared = pkg.app.custom?.capabilities.functions ?? [];
  if (!declared.includes(fnName)) {
    throw new CommandError(
      "forbidden",
      `Python function ${fnName} isn't declared in ${pkg.app.title}'s capabilities.functions.`,
    );
  }
  const source = pkg.files[path];
  if (source === undefined) {
    throw new CommandError("not_found", `${path} wasn't found in ${pkg.app.title}.`);
  }
  if (context.sandbox === undefined) {
    throw sandboxUnavailableError(context, "Custom app Python");
  }
  const inputJson = JSON.stringify(input.input ?? {});
  if (Buffer.byteLength(inputJson, "utf8") > MAX_INPUT_BYTES) {
    throw new CommandError("invalid_input", "Python function input exceeds the 256 KB limit.");
  }
  const name = `apps.${input.app}.${fnName}`;
  const used = await functionsUsedBy(context, source, { from: name, draft: input.draft === true });
  if (used.reads) {
    throw new CommandError(
      "invalid_input",
      `${path} uses a function that reads through Dipper, which an app's Python can't. Run a dataset and pass its rows in.`,
    );
  }
  const finished = await calculationTurn(context.sandbox, context.person.email, {
    code: buildPythonHarness(source, inputJson, fnName),
    functions: used.sources,
    call: denyAllCalls,
    signal: context.signal,
    limits: PYTHON_LIMITS,
  });
  if (finished.done.error !== undefined) {
    throw new CommandError(
      "invalid_input",
      `functions/${fnName}.py failed: ${finished.done.error}`,
    );
  }
  return {
    label: CUSTOM_CALCULATION,
    function: fnName,
    draft: input.draft === true,
    output: parseOutput(finished.done.answer, fnName),
    printed: finished.done.printed.slice(-PRINTED_CAP),
    ms: finished.ms,
  };
}
