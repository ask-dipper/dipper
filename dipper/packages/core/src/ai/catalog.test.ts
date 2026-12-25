import { afterEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { createServer, type RequestListener, type Server } from "node:http";
import { checkKey, listModels, modelsUrl, type AskProvider } from "./catalog.ts";
import type { AiNetwork } from "../config.ts";
import { resolveProvider, type ResolvedProvider } from "./providers.ts";
import type { AiModel } from "./schemas.ts";
import type { AiProvidersSettings } from "./settings-file.ts";

const LOCAL: AiNetwork = { privateHosts: [], local: true };
const KEY = "sk-very-secret-key";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return `http://127.0.0.1:${typeof address === "object" && address !== null ? String(address.port) : ""}`;
}

function provider(id: string, settings: AiProvidersSettings = {}): ResolvedProvider {
  const found = resolveProvider(settings, id);
  if (found === undefined) {
    throw new Error(`No provider ${id}`);
  }
  return found;
}

const at = (id: string, baseUrl: string): ResolvedProvider =>
  provider(id, { [id]: { baseUrl, models: [] } });
const custom = (baseUrl: string, api: "openai-completions" | "anthropic-messages") =>
  provider("acme", { acme: { name: "Acme gateway", api, baseUrl, models: [] } });
const ask = (from: ResolvedProvider, more: Partial<AskProvider> = {}): AskProvider => ({
  provider: from,
  key: KEY,
  network: LOCAL,
  ...more,
});

const known = (model: string): AiModel => ({
  model,
  name: model,
  contextWindow: 200_000,
  maxOutput: 16_000,
  images: true,
  reasoning: true,
  price: { input: 3, output: 15 },
  known: true,
});

const sends =
  (body: unknown): RequestListener =>
  (_, response) => {
    response.end(JSON.stringify(body));
  };

describe("where the list is", () => {
  it.each([
    ["openai", undefined, "https://api.openai.com/v1/models"],
    ["anthropic", undefined, "https://api.anthropic.com/v1/models"],
    ["anthropic", "https://ai.acme.com/v1", "https://ai.acme.com/v1/models"],
    ["openrouter", undefined, "https://openrouter.ai/api/v1/models/user"],
    ["fireworks", undefined, "https://api.fireworks.ai/inference/v1/models"],
    ["deepseek", undefined, "https://api.deepseek.com/models"],
  ])("%s at %p", (id, baseUrl, url) => {
    expect(modelsUrl(baseUrl === undefined ? provider(id) : at(id, baseUrl))).toBe(url);
  });
});

describe("listModels", () => {
  it("sends an OpenAI-shaped provider its key as a bearer token", async () => {
    const asked: unknown[] = [];
    const base = await serve((request, response) => {
      asked.push([request.url, request.headers.authorization]);
      response.end('{"object":"list","data":[{"id":"gpt-9"}]}');
    });
    const list = await listModels(ask(at("openai", `${base}/v1`)), []);
    expect(asked).toEqual([["/v1/models", `Bearer ${KEY}`]]);
    expect(list).toEqual({
      provider: "openai",
      from: "provider",
      models: [
        {
          model: "openai/gpt-9",
          name: "gpt-9",
          contextWindow: null,
          maxOutput: null,
          images: null,
          reasoning: null,
          price: null,
          known: false,
        },
      ],
    });
  });

  it("reads each page of an Anthropic-shaped list", async () => {
    const asked: unknown[] = [];
    const base = await serve((request, response) => {
      asked.push([
        request.url,
        request.headers["x-api-key"],
        request.headers["anthropic-version"],
        request.headers.authorization,
      ]);
      const last = request.url?.includes("after_id") === true;
      response.end(
        JSON.stringify(
          last
            ? { data: [{ type: "model", id: "claude-b" }], has_more: false, last_id: "claude-b" }
            : {
                data: [
                  {
                    type: "model",
                    id: "claude-a",
                    display_name: "Claude A",
                    max_input_tokens: 1_000_000,
                    max_tokens: 64_000,
                    capabilities: {
                      image_input: { supported: true },
                      thinking: { supported: true },
                    },
                  },
                ],
                has_more: true,
                last_id: "claude-a",
              },
        ),
      );
    });
    const { models } = await listModels(ask(custom(base, "anthropic-messages")), []);
    expect(asked).toEqual([
      ["/v1/models?limit=1000", KEY, "2023-06-01", undefined],
      ["/v1/models?limit=1000&after_id=claude-a", KEY, "2023-06-01", undefined],
    ]);
    expect(models).toMatchObject([
      {
        model: "acme/claude-a",
        name: "Claude A",
        contextWindow: 1_000_000,
        maxOutput: 64_000,
        images: true,
        reasoning: true,
      },
      { model: "acme/claude-b" },
    ]);
  });

  it("stops at a page that points to itself", async () => {
    let asked = 0;
    const base = await serve((_, response) => {
      asked += 1;
      response.end('{"data":[{"id":"m"}],"has_more":true,"last_id":"m"}');
    });
    const { models } = await listModels(ask(custom(base, "anthropic-messages")), []);
    expect(models).toHaveLength(1);
    expect(asked).toBe(2);
  });

  it("reads OpenRouter's prices per token, and leaves out one that varies", async () => {
    const base = await serve(
      sends({
        data: [
          {
            id: "acme/large",
            name: "Acme: Large",
            context_length: 200_000,
            architecture: { input_modalities: ["text", "image"] },
            supported_parameters: ["tools", "reasoning"],
            top_provider: { context_length: 128_000, max_completion_tokens: 16_000 },
            pricing: {
              prompt: "0.0000003",
              completion: "0.000015",
              input_cache_read: "0.00000003",
            },
          },
          { id: "auto", pricing: { prompt: "-1", completion: "-1" } },
          { id: "free", pricing: { prompt: "0", completion: "0" } },
        ],
      }),
    );
    const { models } = await listModels(ask(at("openrouter", base)), []);
    expect(models).toMatchObject([
      {
        model: "openrouter/acme/large",
        name: "Acme: Large",
        contextWindow: 128_000,
        maxOutput: 16_000,
        images: true,
        reasoning: true,
        price: { input: 0.3, output: 15, cacheRead: 0.03 },
        known: false,
      },
      { model: "openrouter/auto", price: null },
      { model: "openrouter/free", price: { input: 0, output: 0 } },
    ]);
  });

  it("reads Together's bare list, whose prices are per million", async () => {
    const base = await serve(
      sends([
        { id: "acme/chat", type: "chat", pricing: { input: 0.9, output: 1.2 } },
        { id: "acme/pictures", type: "image" },
      ]),
    );
    const { models } = await listModels(ask(at("together", base)), []);
    expect(models).toMatchObject([
      { model: "together/acme/chat", price: { input: 0.9, output: 1.2 } },
    ]);
  });

  it("puts the models Dipper knows first, in its order, and drops what can't chat", async () => {
    const base = await serve(
      sends({
        data: [
          "gpt-new",
          "text-embedding-3-large",
          "whisper-1",
          "tts-1",
          "dall-e-3",
          "omni-moderation-latest",
          "gpt-image-1",
          "gpt-realtime",
          "gpt-audio",
          "gpt-9-transcribe",
          "gpt-small",
          "gpt-big-2026-10-01",
          "known-image-reader",
          "gpt-new",
          "two words",
          7,
        ].map((id) => ({ id })),
      }),
    );
    const mine = ["gpt-big", "gpt-gone", "gpt-small", "known-image-reader"].map((id) =>
      known(`openai/${id}`),
    );
    const { models } = await listModels(ask(at("openai", base)), mine);
    expect(models.map(({ model, known: knows }) => [model, knows])).toEqual([
      ["openai/gpt-big", true],
      ["openai/gpt-small", true],
      ["openai/known-image-reader", true],
      ["openai/gpt-new", false],
    ]);
    expect(models[0]).toEqual(known("openai/gpt-big"));
  });

  it("sends no key to a provider that takes none", async () => {
    const asked: unknown[] = [];
    const base = await serve((request, response) => {
      asked.push(request.headers.authorization);
      response.end('{"data":[]}');
    });
    await listModels(ask(custom(base, "openai-completions"), { key: undefined }), []);
    expect(asked).toEqual([undefined]);
  });
});

describe("a provider that gives no list", () => {
  const mine = [known("openai/gpt-big")];
  const secret = `the key ${KEY} is wrong`;

  it.each([
    [401, "OpenAI refused this key."],
    [403, "OpenAI refused this key. It may not be allowed to list models."],
    [404, "OpenAI has no list of its models at this address."],
    [500, "OpenAI answered with an error (500)."],
  ])("gives what Dipper knows and why, for a %d", async (status, problem) => {
    const base = await serve((_, response) => {
      response.writeHead(status).end(secret);
    });
    expect(await listModels(ask(at("openai", base)), mine)).toEqual({
      provider: "openai",
      from: "dipper",
      problem,
      models: mine,
    });
  });

  it.each([
    ["words", secret],
    ["another shape", JSON.stringify({ error: secret })],
  ])("says it can't read %s, without repeating it", async (_, body) => {
    const base = await serve((_request, response) => {
      response.end(body);
    });
    const list = await listModels(ask(at("openai", base)), mine);
    expect(list.problem).toBe("OpenAI's list of models isn't one Dipper can read.");
  });

  it("stops reading a list over 5 MB", async () => {
    const base = await serve((_, response) => {
      response.end("x".repeat(5_000_001));
    });
    const { problem } = await listModels(ask(at("openai", base)), mine);
    expect(problem).toBe("OpenAI's list of models is too long to read.");
  });

  it.each([
    ["never answers", () => undefined],
    [
      "never finishes",
      (response: { write: (text: string) => unknown }) => {
        response.write("{");
      },
    ],
  ])("gives up on one that %s", async (_, answer) => {
    const base = await serve((_request, response) => {
      answer(response);
    });
    const { problem } = await listModels(ask(at("openai", base), { timeoutMs: 30 }), mine);
    expect(problem).toBe("OpenAI took too long to answer.");
  });

  it("says when nothing answers, or the address isn't allowed", async () => {
    const base = await serve(() => undefined);
    for (const server of servers.splice(0)) {
      await new Promise((resolve) => server.close(resolve));
    }
    const gone = await listModels(ask(at("openai", base)), mine);
    expect(gone.problem).toBe("Dipper couldn't reach OpenAI.");
    const refused = await listModels(
      ask(at("openai", "https://10.0.0.8"), { network: { privateHosts: [], local: false } }),
      mine,
    );
    expect(refused.problem).toContain("private or internal address");
  });

  it("stops when the caller does", async () => {
    const base = await serve(() => undefined);
    const stopped = listModels(
      ask(at("openai", base), { signal: AbortSignal.abort(new Error("The person left.")) }),
      mine,
    );
    expect((await rejectionOf(stopped)).message).toBe("The person left.");
  });
});

describe("checkKey", () => {
  it.each([
    [200, { result: "accepted" }],
    [401, { result: "refused", problem: "OpenAI refused this key." }],
    [404, { result: "unknown", problem: "OpenAI has no list of its models at this address." }],
  ] as const)("a %d", async (status, check) => {
    const base = await serve((_, response) => {
      response.writeHead(status).end('{"data":[]}');
    });
    expect(await checkKey(ask(at("openai", base)))).toEqual(check);
  });
});
