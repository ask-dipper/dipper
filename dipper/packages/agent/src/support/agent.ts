// Same Pi Durable conversations and chat events as Dipper. Only the signed-in workspace
// has a client repo, command context or warehouse. Nothing here resumes after the Mac exits.
import {
  lazyStream,
  type AssistantMessageEvent,
  type Model,
  type Models,
} from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { MemoryStorage } from "@earendil-works/pi-durable";
import { startAgent, type Agent } from "../agent.ts";
import { workspaceBackend } from "./context.ts";
import type { Workspace } from "./commands.ts";

// A provider failure or browser diagnostic can contain request headers and account info.
// Only a fixed explanation may enter the conversation or its browser events.
const failed =
  "Your Pi subscription could not answer. Check your Pi login, model and plan limits. No workspace model was used.";

export type SupportModels = Pick<Models, "getModel" | "stream" | "streamSimple">;
type OpenStream = () => ReturnType<Models["streamSimple"]>;

async function* privateStream(open: OpenStream): AsyncGenerator<AssistantMessageEvent> {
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
function checkedModels(models: SupportModels, check: Workspace["check"]): Models {
  const checked = (model: Model<string>, signal: AbortSignal | undefined, open: OpenStream) =>
    lazyStream(model, async () => {
      try {
        await check();
      } catch {
        throw new Error(
          "Dipper could not verify this developer session. Check your connection and sign in again.",
        );
      }
      signal?.throwIfAborted();
      return privateStream(open);
    });
  // Fast uses the full stream to request priority service. Both paths must stay on Pi.
  const stream: Models["stream"] = (model, context, options) =>
    checked(model, options?.signal, () => models.stream(model, context, options));
  const streamSimple: Models["streamSimple"] = (model, context, options) =>
    checked(model, options?.signal, () => models.streamSimple(model, context, options));
  return Object.assign(createModels(), {
    getModel: models.getModel.bind(models),
    stream,
    streamSimple,
    completeSimple: async (...args: Parameters<typeof streamSimple>) =>
      streamSimple(...args).result(),
  });
}

export async function startSupportAgent(options: {
  readonly model: string;
  readonly modelIds?: readonly string[];
  readonly models: SupportModels;
  readonly workspace: Workspace;
}): Promise<Agent> {
  return startAgent({
    storage: new MemoryStorage(),
    model: options.model,
    modelIds: options.modelIds,
    models: checkedModels(options.models, options.workspace.check),
    localCodex: true,
    backend: workspaceBackend(options.workspace),
  });
}
