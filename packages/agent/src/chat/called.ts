// What the chat remembers of a call until its result comes: the command it runs, and a code run's
// script, which the chat keeps beside the run's result (concept/sandbox.md).
import Type from "typebox";
import { Value } from "typebox/value";
import { sourceOf } from "../hooks/results.ts";
import { CODE_RUN, type Called } from "../conversations/shown.ts";

const CodeInput = Type.Object({ input: Type.Object({ code: Type.String() }) });

/** The call's command, and its script when it is a code run. */
export function calledOf(call: Parameters<typeof sourceOf>[0]): Called {
  const tool = sourceOf(call);
  const args: unknown = call.arguments;
  return tool === CODE_RUN && Value.Check(CodeInput, args)
    ? { tool, code: args.input.code }
    : { tool };
}
