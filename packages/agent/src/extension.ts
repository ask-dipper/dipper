// The dipper extension: everything Dipper adds to Pi Durable, installed once per process.
import {
  CompactionTask,
  defineExtension,
  GenerationTask,
  hook,
  ToolTask,
  type Extension,
} from "@earendil-works/pi-durable";
import { contextSummary } from "./hooks/context-history.ts";
import { withNoteContext } from "./hooks/note-context.ts";
import { withCubeBatch } from "./hooks/cube-batch.ts";
import { afterRound, runAtLimit, withLimitNotice } from "./hooks/run-limits.ts";
import { labeled } from "./command-runtime/result-label.ts";
import { checkHost } from "./hooks/web-hosts.ts";
import { checkSetRules, forgetSetRules, withSetRules } from "./hooks/set-rules.ts";
import { askBatch, checkWrite, checkPreview } from "./hooks/writes.ts";
import type { Runtime } from "./runtime.ts";
import { sections } from "./sections/index.ts";
import { askTool } from "./tools/ask.ts";
import { askTogetherTool } from "./tools/ask-together.ts";
import { gapTool } from "./tools/gap.ts";
import { publishCubeDraftsTool } from "./tools/publish-cube-drafts.ts";
import { planTool } from "./tools/plan.ts";
import { thinkingTool } from "./tools/thinking.ts";
import { runCommandTool, typedTools } from "./tools/commands.ts";

export function dipperExtension(runtime: Runtime): Extension {
  return defineExtension({
    name: "dipper",
    tools: [
      ...typedTools(runtime),
      runCommandTool(runtime),
      publishCubeDraftsTool(runtime),
      askTogetherTool(runtime),
      askTool(),
      planTool(runtime),
      thinkingTool(runtime),
      ...(runtime.gaps === undefined && !runtime.backend.offerGapTool
        ? []
        : [gapTool(runtime, runtime.gaps)]),
    ],
    sections: sections(runtime),
    hooks: [
      hook(ToolTask, {
        beforeTool: async (call, api, context) =>
          (await checkPreview(call, api, context)) ??
          (await checkHost(runtime, call, api, context)) ??
          (await checkSetRules(runtime, call, api, context)) ??
          checkWrite(runtime, call, api, context),
        afterTool: async (call, result, api, context) => {
          const limited = await runAtLimit(runtime, api.conversationId, context);
          const asked = await askBatch(runtime, call, labeled(call, result), { api, context });
          const offered = withCubeBatch(call, asked);
          const shown = await withSetRules(runtime, call, offered, { api, context });
          return limited ? withLimitNotice(runtime, shown) : shown;
        },
      }),
      hook(GenerationTask, {
        beforeRequest: async ({ messages }, api, context) =>
          withNoteContext(runtime, messages, api, context),
        afterTools: async (_assistant, _results, api, context) => afterRound(runtime, api, context),
      }),
      hook(CompactionTask, {
        beforeCompact: async ({ messages }, api, context) => {
          await forgetSetRules(runtime, api, context);
          return contextSummary(messages);
        },
      }),
    ],
  });
}
