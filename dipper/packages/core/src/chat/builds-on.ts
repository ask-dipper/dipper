// Which of the changes allowed together can't go ahead once an earlier one failed
// (concept/commands.md). The rest go on.
import { fieldsOf } from "../json.ts";
import type { RunAsk } from "../sandbox/protocol.ts";

/** Whether the call loads the days that the earlier one makes room for. */
export function buildsOn(call: RunAsk, earlier: RunAsk): boolean {
  return (
    call.command === "load.history.start" &&
    earlier.command === "load.history.extend" &&
    fieldsOf(call.input).get("load") === fieldsOf(earlier.input).get("load")
  );
}
