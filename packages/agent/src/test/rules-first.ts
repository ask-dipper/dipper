// A script that reads each command set's rules before it uses the set, as the agent's instructions
// say to (concept/agent-runtime.md#command-sets). Tests of what a write does play the agent that
// followed them; set-rules.test.ts covers the one that didn't.
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { setOf, setRules } from "../sections/sets.ts";
import { RUN_COMMAND } from "../command-runtime/command-names.ts";

/** The commands a scripted turn runs through run_command. */
function commandsIn(step: AssistantMessage): string[] {
  return step.content.flatMap((item) => {
    if (item.type !== "toolCall" || item.name !== RUN_COMMAND) {
      return [];
    }
    const { command } = item.arguments;
    return typeof command === "string" ? [command] : [];
  });
}

/** A turn that describes the command, which brings its set's rules. */
function describing(command: string, set: string): AssistantMessage {
  const call = fauxToolCall(
    RUN_COMMAND,
    { command: "command.describe", input: { name: command } },
    { id: `rules-${set}` },
  );
  return fauxAssistantMessage(call, { stopReason: "toolUse" });
}

/** The script with a describe before the first use of each set that has rules. */
export function rulesFirst(steps: readonly FauxResponseStep[]): FauxResponseStep[] {
  const read = new Set<string>();
  return steps.flatMap((step): FauxResponseStep[] => {
    if (typeof step === "function") {
      return [step];
    }
    const first = commandsIn(step).flatMap((command) => {
      const set = setOf(command);
      if (set === undefined || setRules(set) === undefined || read.has(set)) {
        return [];
      }
      read.add(set);
      return [describing(command, set)];
    });
    return [...first, step];
  });
}
