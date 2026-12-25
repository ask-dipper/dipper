import { afterAll, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readClientConfig, type ClientConfig } from "../client-config/file.ts";
import { customProviderId } from "../ai-presets.ts";
import { resolveProvider, resolveProviders } from "./providers.ts";
import { configuredModels, DEFAULT_PRIMARY_MODEL, routingChosen } from "./settings-file.ts";

const root = mkdtempSync(join(tmpdir(), "dipper-ai-settings-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

async function read(yaml: string): Promise<ClientConfig> {
  const repo = mkdtempSync(join(root, "repo-"));
  writeFileSync(join(repo, "dipper.config.yaml"), `timezone: America/New_York\n${yaml}`);
  return readClientConfig(repo);
}

const GATEWAY = `
ai_providers:
  openai: { base_url: https://eu.api.openai.com/v1/ }
  acme-gateway:
    name: Acme gateway
    api: openai-completions
    base_url: https://ai.acme.com/v1
    keyless: true
    models:
      - { id: acme/large, name: Acme Large, context_window: 200000, max_output: 16000, images: true,
          reasoning: false, price: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 } }
      - { id: tiny, price: { input: 0, output: 0 } }
`;

describe("ai_providers", () => {
  it("is empty when the file has none", async () => {
    expect((await read("")).aiProviders).toEqual({});
  });

  it("reads a provider's address, format and models", async () => {
    const { aiProviders, models } = await read(GATEWAY);
    // Chat stays off: only `models` turns it on.
    expect(models).toBeUndefined();
    expect(aiProviders).toEqual({
      openai: { baseUrl: "https://eu.api.openai.com/v1", models: [] },
      "acme-gateway": {
        name: "Acme gateway",
        api: "openai-completions",
        baseUrl: "https://ai.acme.com/v1",
        keyless: true,
        models: [
          {
            id: "acme/large",
            name: "Acme Large",
            contextWindow: 200_000,
            maxOutput: 16_000,
            images: true,
            reasoning: false,
            price: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
          },
          { id: "tiny", price: { input: 0, output: 0 } },
        ],
      },
    });
  });

  it.each([
    ["google: { api: openai-completions, base_url: https://ai.acme.com }", "another provider"],
    ["typesafe: { api: openai-completions, base_url: https://ai.acme.com }", "another provider"],
    ["openai-codex: { api: openai-completions, base_url: https://ai.acme.com }", "another"],
    ["openai: { api: openai-completions }", "only base_url and models"],
    ["openai: { keyless: true }", "only base_url and models"],
    ["acme: { base_url: https://ai.acme.com }", "Set api and base_url"],
    ["acme: { api: openai-completions }", "Set api and base_url"],
    ["acme: { api: openai-completions, base_url: ai.acme.com }", "acme.base_url"],
    ["openai: { base_url: https://sam:pw@ai.acme.com }", "openai.base_url"],
    ["openai: { api_key: sk-1 }", "api_key"],
    ["Acme Gateway: { api: openai-completions, base_url: https://ai.acme.com }", "Acme Gateway"],
    ["openai: { models: [{ id: a b, price: { input: 1, output: 1 } }] }", "models"],
    ["openai: { models: [{ id: a }] }", "price"],
    [
      "openai: { models: [{ id: a, price: { input: 1, output: 1 } }, { id: a, price: { input: 1, output: 1 } }] }",
      "a is there twice",
    ],
  ])("refuses %s", async (entry, message) => {
    expect((await rejectionOf(read(`ai_providers:\n  ${entry}\n`))).message).toContain(message);
  });
});

describe("models", () => {
  it("falls back to the default regular model, and keeps the router's settings", async () => {
    const { models } = await read("models: { fast_thinking: low, router: { sample_rate: 0 } }\n");
    expect(models).toEqual({
      primary: DEFAULT_PRIMARY_MODEL,
      fastThinking: "low",
      router: { sampleRate: 0 },
    });
  });

  it.each([
    ["", false],
    ["models: { primary: openai/a }", false],
    ["models: { fast: openai/b }", true],
    ["models: { router: {} }", true],
    ["models: { router: { sample_rate: 0.5 } }", true],
    ["models: { fast: openai/b, router: { sample_rate: 0 } }", false],
  ])("routes for %p: %p", async (yaml, routed) => {
    expect(routingChosen((await read(yaml)).models)).toBe(routed);
  });
});

describe("resolveProviders", () => {
  it("puts each address an admin set in place, and guards it", async () => {
    const { aiProviders } = await read(GATEWAY);
    expect(resolveProvider(aiProviders, "openai")).toMatchObject({
      custom: false,
      baseUrl: "https://eu.api.openai.com/v1",
      defaultBaseUrl: "https://api.openai.com/v1",
      guarded: true,
    });
    expect(resolveProvider(aiProviders, "anthropic")).toMatchObject({ guarded: false });
    expect(resolveProviders(aiProviders).at(-1)).toEqual({
      id: "acme-gateway",
      name: "Acme gateway",
      custom: true,
      api: "openai-completions",
      baseUrl: "https://ai.acme.com/v1",
      guarded: true,
      keyless: true,
      list: { path: "/models", shape: "openai" },
    });
    expect(resolveProvider(aiProviders, "google")).toBeUndefined();
  });

  it("gives the config's models as known ones", async () => {
    const { aiProviders } = await read(GATEWAY);
    expect(configuredModels(aiProviders, "acme-gateway")).toMatchObject([
      { model: "acme-gateway/acme/large", name: "Acme Large", known: true, entered: true },
      { model: "acme-gateway/tiny", name: "tiny", contextWindow: null, known: true },
    ]);
    expect(configuredModels(aiProviders, "groq")).toEqual([]);
  });
});

describe("customProviderId", () => {
  it.each([
    ["Acme gateway", [], "acme-gateway"],
    ["Café  AI!", [], "cafe-ai"],
    ["Acme gateway", ["acme-gateway", "acme-gateway-2"], "acme-gateway-3"],
    ["OpenAI", [], "openai-2"],
    ["Google", [], "google-2"],
    ["42", [], "custom"],
    ["x".repeat(60), ["x".repeat(40)], `${"x".repeat(38)}-2`],
  ])("names %p beside %p %s", (name, taken, id) => {
    expect(customProviderId(name, taken)).toBe(id);
  });
});
