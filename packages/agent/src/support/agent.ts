// Same Pi Durable conversations and chat events as Dipper. Only the signed-in workspace
// has a client repo, command context or warehouse. Nothing here resumes after the Mac exits.
import { lazyStream, type AssistantMessageEvent, type Models } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { startAgent, type Agent } from "../agent.ts";
import type { Workspace } from "./commands.ts";

// A provider failure or browser diagnostic can contain request headers and account info.
// Only a fixed explanation may enter the conversation or its browser events.
const failed =
  "Your Pi subscription could not answer. Check your Pi login, model and plan limits. No workspace model was used.";

async function* privateStream(
  open: () => ReturnType<Models["streamSimple"]>,
): AsyncGenerator<AssistantMessageEvent> {
  try {
    for await (const event of open()) {
      if (event.type === "error") {
        yield {
          ...event,
          error: { ...event.error, errorMessage: event.reason === "aborted" ? "Stopped." : failed },
        };
      } else {
        yield event;
      }
    }
  } catch {
    throw new Error(failed);
  }
}

/** Every request, including retries and compaction, must still belong to this window. */
function checkedModels(
  models: Pick<Models, "getModel" | "streamSimple">,
  check: Workspace["check"],
): Models {
  const stream: Models["streamSimple"] = (model, context, options) =>
    lazyStream(model, async () => {
      try {
        await check();
      } catch {
        throw new Error(
          "Dipper could not verify this developer session. Check your connection and sign in again.",
        );
      }
      options?.signal?.throwIfAborted();
      return privateStream(() => models.streamSimple(model, context, options));
    });
  return Object.assign(createModels(), {
    getModel: models.getModel.bind(models),
    streamSimple: stream,
    completeSimple: async (...args: Parameters<typeof stream>) => stream(...args).result(),
  });
}

export async function startSupportAgent(options: {
  readonly model: string;
  readonly models: Pick<Models, "getModel" | "streamSimple">;
  readonly workspace: Workspace;
}): Promise<Agent> {
  const unavailable = (): never => {
    throw new Error("Developer chat has no local client repo.");
  };
  return startAgent({
    storage: new MemoryStorage(),
    model: options.model,
    models: checkedModels(options.models, options.workspace.check),
    localCodex: true,
    workspace: options.workspace,
    discovery: options.workspace.discovery,
    contextOf: unavailable,
    clientOf: unavailable,
  });
}
