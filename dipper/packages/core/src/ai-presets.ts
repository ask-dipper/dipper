// The AI providers Dipper comes with. Their names, addresses and settings are pi-ai's own, since
// packages/agent runs their models through it (packages/agent/src/core-presets.test.ts holds them
// together). A provider with no preset still works when dipper.config.yaml names its model.
import Type, { type Static } from "typebox";

/** The request formats a provider can speak. */
export const AiApi = Type.Enum(["openai-responses", "openai-completions", "anthropic-messages"], {
  description:
    "The request format the provider speaks: openai-responses, openai-completions (most OpenAI-compatible servers), or anthropic-messages.",
});
export type AiApi = Static<typeof AiApi>;

/** TypeSafe, which serves Jev. It holds a key like a provider's and serves no chat models. */
export const TYPESAFE = "typesafe";

/** How a provider lists its models: where, under its base URL, and in whose shape. */
interface ModelsList {
  readonly path: string;
  readonly shape: "openai" | "anthropic";
}

export interface AiPreset {
  readonly id: string;
  readonly name: string;
  readonly api: AiApi;
  readonly baseUrl: string;
  readonly list: ModelsList;
  /**
   * The server's settings that give it a key, in the order pi-ai reads them. Any of them means
   * the server has a key; only `keyVar` holds one that Dipper sends itself.
   */
  readonly envVars: readonly string[];
  readonly keyVar: string;
  /** Where a person makes a key. */
  readonly keysUrl: string;
}

/** OpenAI's shape is a list under the base URL. */
const OPENAI_LIST: ModelsList = { path: "/models", shape: "openai" };
/** Anthropic's base URL leaves out the version. */
const ANTHROPIC_LIST: ModelsList = { path: "/v1/models", shape: "anthropic" };

export const AI_PRESETS: readonly AiPreset[] = [
  {
    id: "openai",
    name: "OpenAI",
    api: "openai-responses",
    baseUrl: "https://api.openai.com/v1",
    list: OPENAI_LIST,
    envVars: ["OPENAI_API_KEY"],
    keyVar: "OPENAI_API_KEY",
    keysUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    list: ANTHROPIC_LIST,
    envVars: ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_OAUTH_TOKEN", "ANTHROPIC_API_KEY"],
    keyVar: "ANTHROPIC_API_KEY",
    keysUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    api: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
    // /models answers without a key. This one checks the key, and lists what it may use.
    list: { path: "/models/user", shape: "openai" },
    envVars: ["OPENROUTER_API_KEY"],
    keyVar: "OPENROUTER_API_KEY",
    keysUrl: "https://openrouter.ai/settings/keys",
  },
  {
    id: "fireworks",
    name: "Fireworks",
    api: "anthropic-messages",
    baseUrl: "https://api.fireworks.ai/inference",
    // Its models speak Anthropic's format, and its list OpenAI's.
    list: { path: "/v1/models", shape: "openai" },
    envVars: ["FIREWORKS_API_KEY"],
    keyVar: "FIREWORKS_API_KEY",
    keysUrl: "https://app.fireworks.ai/settings/users/api-keys",
  },
  {
    id: "groq",
    name: "Groq",
    api: "openai-completions",
    baseUrl: "https://api.groq.com/openai/v1",
    list: OPENAI_LIST,
    envVars: ["GROQ_API_KEY"],
    keyVar: "GROQ_API_KEY",
    keysUrl: "https://console.groq.com/keys",
  },
  {
    id: "together",
    name: "Together",
    api: "openai-completions",
    baseUrl: "https://api.together.ai/v1",
    list: OPENAI_LIST,
    envVars: ["TOGETHER_API_KEY"],
    keyVar: "TOGETHER_API_KEY",
    keysUrl: "https://api.together.ai/settings/api-keys",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    api: "openai-completions",
    baseUrl: "https://api.deepseek.com",
    list: OPENAI_LIST,
    envVars: ["DEEPSEEK_API_KEY"],
    keyVar: "DEEPSEEK_API_KEY",
    keysUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "xai",
    name: "xAI",
    api: "openai-responses",
    baseUrl: "https://api.x.ai/v1",
    list: OPENAI_LIST,
    envVars: ["XAI_API_KEY"],
    keyVar: "XAI_API_KEY",
    keysUrl: "https://console.x.ai",
  },
];

export function aiPreset(id: string): AiPreset | undefined {
  return AI_PRESETS.find((preset) => preset.id === id);
}

/** How a provider an admin added lists its models, by the format it speaks. */
export function modelsListOf(api: AiApi): ModelsList {
  return api === "anthropic-messages" ? ANTHROPIC_LIST : OPENAI_LIST;
}

/** pi-ai's other providers. A custom one with such a name would run on the wrong server. */
const OTHER_PI_PROVIDERS = [
  "amazon-bedrock",
  "ant-ling",
  "azure",
  "baseten",
  "cerebras",
  "cloudflare-ai-gateway",
  "cloudflare-workers-ai",
  "github-copilot",
  "google",
  "google-vertex",
  "huggingface",
  "kimi-coding",
  "meta",
  "minimax",
  "minimax-cn",
  "mistral",
  "moonshotai",
  "moonshotai-cn",
  "nvidia",
  "openai-codex",
  "opencode",
  "opencode-go",
  "qwen-token-plan",
  "qwen-token-plan-cn",
  "qwen-token-plan-individual",
  "radius",
  "vercel-ai-gateway",
  "xiaomi",
  "xiaomi-token-plan-ams",
  "xiaomi-token-plan-cn",
  "xiaomi-token-plan-sgp",
  "zai",
  "zai-coding-cn",
];

/** Every provider ID a provider an admin adds can't take. */
export const RESERVED_PROVIDERS: ReadonlySet<string> = new Set([
  TYPESAFE,
  ...AI_PRESETS.map(({ id }) => id),
  ...OTHER_PI_PROVIDERS,
]);

const MAX_ID = 40;

/** An ID made from a custom provider's name, that no other provider has. */
export function customProviderId(name: string, taken: readonly string[]): string {
  const words = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^[^a-z]+|-+$/gu, "");
  const base = words === "" ? "custom" : words;
  const used = new Set([...RESERVED_PROVIDERS, ...taken]);
  for (let count = 1; ; count += 1) {
    const suffix = count === 1 ? "" : `-${String(count)}`;
    const id = base.slice(0, MAX_ID - suffix.length).replace(/-+$/u, "") + suffix;
    if (!used.has(id)) {
      return id;
    }
  }
}
