// Explains why the code sandbox is unavailable in the current process.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";

function sandboxUnavailableMessage(
  context: Pick<Context, "sandboxUnavailable">,
  feature: string,
): string {
  if (context.sandboxUnavailable === "no_runtime") {
    return `${feature} runs in the code sandbox, which is disabled on a hosted server without an isolated runtime. Set DIPPER_SANDBOX_RUNTIME (such as runsc for gVisor).`;
  }
  return `${feature} runs in the code sandbox, which isn't set up here. Set DIPPER_SANDBOX_IMAGE.`;
}

export function sandboxUnavailableError(
  context: Pick<Context, "sandboxUnavailable">,
  feature: string,
): CommandError {
  return new CommandError("not_set_up", sandboxUnavailableMessage(context, feature));
}
