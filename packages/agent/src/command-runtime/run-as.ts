import type { Envelope } from "@dipper/core";
import type { AgentContext } from "../runtime.ts";

/** Pass the final call context, including any conversation, chart reader and abort signal. */
export async function runAs(
  name: string,
  input: unknown,
  as: AgentContext,
  answered = false,
): Promise<Envelope> {
  const { origin, signal, chartResult, onCodeAsks, withoutNote } = as;
  return as.run(
    name,
    input,
    {
      ...(onCodeAsks === undefined ? {} : { onCodeAsks }),
      ...(origin === undefined ? {} : { origin }),
      ...(withoutNote === undefined ? {} : { withoutNote }),
      ...(signal === undefined ? {} : { signal }),
      ...(chartResult === undefined ? {} : { chartResult }),
    },
    answered,
  );
}
