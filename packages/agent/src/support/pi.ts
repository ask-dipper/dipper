// A developer-only Pi extension. Pi owns its login and provider requests. The workspace
// gets no provider configuration, credentials or mechanism for starting a conversation.
import type { Models } from "@earendil-works/pi-ai";
import type { ExtensionFactory, ModelRegistry } from "@earendil-works/pi-coding-agent";
import type { Agent } from "../agent.ts";
import { startSupportAgent } from "./agent.ts";
import type { Workspace } from "./commands.ts";

const provider = "openai-codex";
type Registry = Pick<
  ModelRegistry,
  "find" | "getProvider" | "hasConfiguredAuth" | "isUsingOAuth" | "streamSimple"
>;

export function subscriptionModels(
  registry: Registry,
  id: string,
): Pick<Models, "getModel" | "streamSimple"> {
  function selected() {
    const model = registry.find(provider, id);
    if (
      !model ||
      model.id !== id ||
      model.provider !== provider ||
      !registry.hasConfiguredAuth(model) ||
      !registry.isUsingOAuth(model) ||
      registry.getProvider(provider)?.auth.oauth?.isSubscription !== true
    ) {
      throw new Error(
        "No matching Pi subscription. Check the model and sign in to OpenAI Codex in Pi.",
      );
    }
    return model;
  }
  const model = selected();
  return {
    getModel: (name, modelId) => (name === provider && modelId === id ? model : undefined),
    streamSimple: (requested, context, options) => {
      if (requested.provider !== provider || requested.id !== id) {
        throw new Error("Unexpected developer model.");
      }
      return registry.streamSimple(selected(), context, { ...options, maxRetries: 0 });
    },
  };
}

export type SupportWindow = (open: (workspace: Workspace) => Promise<Agent>) => Promise<void>;

/** Run in a dedicated CLI process. The window owns the extension's lifetime. */
export async function runSupportPi(id: string, launch: SupportWindow): Promise<void> {
  const { main } = await import("@earendil-works/pi-coding-agent");
  const window = Promise.withResolvers<undefined>();
  const extension: ExtensionFactory = (pi) => {
    pi.on("session_start", async (_event, context) => {
      try {
        const models = subscriptionModels(context.modelRegistry, id);
        await launch(async (workspace) =>
          startSupportAgent({ workspace, model: `${provider}/${id}`, models }),
        );
        window.resolve(undefined);
      } catch (error) {
        window.reject(error);
      } finally {
        context.shutdown();
      }
    });
  };
  // No prompt or command-line text goes to Pi. The extension runs before the RPC input loop.
  const running = main(
    [
      "--mode",
      "rpc",
      "--offline",
      "--no-session",
      "--no-approve",
      "--no-tools",
      "--no-extensions",
      "--no-mcp",
      "--no-context-files",
      "--no-prompt-templates",
      "--no-skills",
      "--no-themes",
      "--provider",
      provider,
      "--model",
      id,
    ],
    { extensionFactories: [extension] },
  );
  await Promise.race([window.promise, running]);
}
