import type { Envelope } from "@dipper/core";
import type { AgentContext } from "../runtime.ts";

/** Pass the final call context, including any conversation, chart reader and abort signal. */
export async function runAs(
  name: string,
  input: unknown,
  as: AgentContext,
  answered = false,
): Promise<Envelope> {
  const { origin, signal, chartResult, onCodeAsks, onScriptCall, confirmed } = as;
  return as.run(
    name,
    input,
    {
      activity: as.activity,
      operationId: as.operationId,
      partOf: as.partOf,
      ...(as.lastingYes === undefined ? {} : { lastingYes: as.lastingYes }),
      ...(as.approvedEvidence === undefined ? {} : { approvedEvidence: as.approvedEvidence }),
      ...(onCodeAsks === undefined ? {} : { onCodeAsks }),
      ...(onScriptCall === undefined ? {} : { onScriptCall }),
      ...(origin === undefined ? {} : { origin }),
      ...(signal === undefined ? {} : { signal }),
      ...(confirmed === undefined ? {} : { confirmed }),
      ...(chartResult === undefined ? {} : { chartResult }),
    },
    answered,
  );
}
