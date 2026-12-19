// A developer-only Pi extension. Pi owns its login and provider requests. The workspace
// gets no provider configuration, credentials or mechanism for starting a conversation.
import type { Model } from "@earendil-works/pi-ai";
import type { ExtensionFactory, ModelRegistry } from "@earendil-works/pi-coding-agent";
import type { Agent } from "../agent.ts";
import { startSupportAgent, type SupportModels } from "./agent.ts";
import type { Workspace } from "./commands.ts";

const provider = "openai-codex";
type Registry = Pick<
  ModelRegistry,
  | "getAvailable"
  | "find"
  | "getProvider"
  | "hasConfiguredAuth"
  | "isUsingOAuth"
  | "stream"
  | "streamSimple"
>;

export function subscriptionModels(
  registry: Registry,
  initial: string,
): SupportModels & { readonly ids: string[] } {
  function selected(id: string) {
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
  const model = selected(initial);
  // Attachments are enabled for the whole window. Only offer compatible models.
  const choices = new Map([[initial, model]]);
  for (const candidate of registry.getAvailable()) {
    if (
      candidate.provider === provider &&
      /^gpt-[a-zA-Z0-9.-]+$/.test(candidate.id) &&
      candidate.input.includes("image") === model.input.includes("image") &&
      registry.isUsingOAuth(candidate) &&
      registry.hasConfiguredAuth(candidate)
    ) {
      choices.set(candidate.id, candidate);
    }
  }
  function subscribed(requested: Model<string>) {
    if (requested.provider !== provider || !choices.has(requested.id)) {
      throw new Error("Unexpected developer model.");
    }
    return selected(requested.id);
  }
  return {
    ids: [...choices.keys()],
    getModel: (name, modelId) => (name === provider ? choices.get(modelId) : undefined),
    stream: (requested, context, options) =>
      registry.stream(subscribed(requested), context, { ...options, maxRetries: 0 }),
    streamSimple: (requested, context, options) =>
      registry.streamSimple(subscribed(requested), context, { ...options, maxRetries: 0 }),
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
          startSupportAgent({
            workspace,
            modelIds: models.ids,
            model: `${provider}/${id}`,
            models,
          }),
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
