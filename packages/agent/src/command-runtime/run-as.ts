import type { Envelope } from "@dipper/core";
import type { AgentContext } from "../runtime.ts";

/** Pass the final call context, including any conversation, chart reader and abort signal. */
export async function runAs(
  name: string,
  input: unknown,
  as: AgentContext,
  answered = false,
): Promise<Envelope> {
  const { origin, signal, chartResult } = as;
  return as.run(
    name,
    input,
    {
      ...(origin === undefined ? {} : { origin }),
      ...(signal === undefined ? {} : { signal }),
      ...(chartResult === undefined ? {} : { chartResult }),
    },
    answered,
  );
}
