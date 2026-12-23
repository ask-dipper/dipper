// The ai.* commands behind Settings → AI chat. api.ts passes its own `run`, as for stack-api.ts.
import { AiSetupView, AiTestResult, type AiProviderId } from "@dipper/core/browser";
import type { Run } from "./stack-api.ts";

interface AiCommands {
  readonly getAiSetup: () => Promise<AiSetupView>;
  /** The key goes one way: no reply holds it. */
  readonly saveAiKey: (provider: AiProviderId, key: string) => Promise<AiSetupView>;
  readonly removeAiKey: (provider: AiProviderId) => Promise<AiSetupView>;
  /** Costs a little: the provider charges for one short reply. */
  readonly testAi: (model: string) => Promise<AiTestResult>;
  readonly setAi: (enabled: boolean, model?: string) => Promise<AiSetupView>;
}

export function aiCommands(run: Run): AiCommands {
  return {
    getAiSetup: async () => run("ai.get", {}, AiSetupView),
    saveAiKey: async (provider, key) => run("ai.key.set", { provider, key }, AiSetupView),
    removeAiKey: async (provider) => run("ai.key.remove", { provider }, AiSetupView),
    testAi: async (model) => run("ai.test", { model }, AiTestResult),
    setAi: async (enabled, model) =>
      run("ai.set", { enabled, ...(model === undefined ? {} : { model }) }, AiSetupView),
  };
}
