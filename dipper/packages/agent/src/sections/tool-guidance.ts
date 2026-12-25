// What the prompt says about when to use the typed tools.
import { commandDefinition } from "@dipper/core";
import { toolName, TYPED_COMMANDS } from "../content/command-names.ts";

/**
 * One line for each typed tool whose command says when to reach for it, such as "query_run: Use
 * it for…". The commands hold the text, so it changes only when Dipper is upgraded.
 */
export function toolGuidance(): string {
  return TYPED_COMMANDS.flatMap((name) => {
    const guidance = commandDefinition(name)?.guidance;
    return guidance === undefined ? [] : [`${toolName(name)}: ${guidance}`];
  }).join("\n");
}
