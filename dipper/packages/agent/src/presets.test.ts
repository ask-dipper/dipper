// Core's AI providers are pi-ai's own: a preset with another address, format or key would send a
// workspace's chats or its key somewhere pi-ai doesn't.
import { describe, expect, it } from "bun:test";
import {
  AI_PRESETS,
  DEFAULT_FAST_MODEL,
  DEFAULT_PRIMARY_MODEL,
  RESERVED_PROVIDERS,
} from "@dipper/core";
import { findEnvKeys } from "@earendil-works/pi-ai/compat";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";

const models = builtinModels();

describe("the AI providers Dipper comes with", () => {
  it.each(AI_PRESETS.map((preset) => [preset.id, preset] as const))(
    "%s has pi-ai's address and a format its models speak",
    (id, preset) => {
      expect(models.getProvider(id)).toMatchObject({ id, baseUrl: preset.baseUrl });
      expect(models.getModels(id).map(({ api }) => api)).toContain(preset.api);
    },
  );

  it.each(AI_PRESETS.map((preset) => [preset.id, preset] as const))(
    "%s reads the settings pi-ai reads",
    (id, { envVars }) => {
      const env = Object.fromEntries(envVars.map((name) => [name, "x"]));
      expect(findEnvKeys(id, env)).toEqual([...envVars]);
    },
  );

  it("keeps every pi-ai provider's name from a provider an admin adds", () => {
    const names = models.getProviders().map(({ id }) => id);
    expect(names.filter((id) => !RESERVED_PROVIDERS.has(id))).toEqual([]);
  });

  it.each([DEFAULT_PRIMARY_MODEL, DEFAULT_FAST_MODEL])("%s is on a provider it knows", (model) => {
    expect(AI_PRESETS.map(({ id }) => id)).toContain(model.split("/")[0] ?? "");
  });
});
