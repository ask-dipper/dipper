// The dipper extension: everything Dipper adds to Pi Durable, installed once per process.
import {
  CompactionTask,
  defineExtension,
  GenerationTask,
  hook,
  ToolTask,
  type Extension,
} from "@earendil-works/pi-durable";
import { afterRound, runAtLimit, withLimitNotice } from "./hooks/run-limits.ts";
import { labeled } from "./content/result-label.ts";
import { checkHost } from "./hooks/web-hosts.ts";
import { checkSetRules, forgetSetRules, withSetRules } from "./hooks/set-rules.ts";
import { askBatch, checkWrite } from "./hooks/writes.ts";
import { isUnattended, type Runtime } from "./runtime.ts";
import { sections } from "./sections/index.ts";
import { askTool } from "./tools/ask.ts";
import { planTool } from "./tools/plan.ts";
import { runCommandTool, typedTools } from "./tools/commands.ts";

export function dipperExtension(runtime: Runtime): Extension {
  return defineExtension({
    name: "dipper",
    tools: [...typedTools(runtime), runCommandTool(runtime), askTool(runtime), planTool(runtime)],
    sections: sections(runtime),
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) => {
          // A turn Dipper started asks nothing: the command layer refuses what it can't run.
          if (await isUnattended(runtime, api, api.conversationId, context)) {
            return undefined;
          }
          return (
            (await checkHost(runtime, call, api, context)) ??
            (await checkSetRules(runtime, call, api, context)) ??
            checkWrite(runtime, call, api, context)
          );
        },
        afterTool: async (call, result, api, context) => {
          const limited = await runAtLimit(runtime, api.conversationId, context);
          const asked = await askBatch(runtime, call, labeled(call, result), { api, context });
          const shown = await withSetRules(runtime, call, asked, { api, context });
          return limited ? withLimitNotice(shown) : shown;
        },
      }),
      hook(GenerationTask, {
        afterTools: async (_assistant, _results, api, context) => afterRound(runtime, api, context),
      }),
      hook(CompactionTask, {
        beforeCompact: async (_input, api, context) => {
          await forgetSetRules(runtime, api, context);
          return undefined;
        },
      }),
    ],
  });
}
