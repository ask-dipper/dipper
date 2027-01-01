// An admin changes the AI settings while Dipper runs (concept/models-and-usage.md#providers-and-keys):
// the next message goes by them with no restart, and no key ever goes to another address.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aiKeysOf,
  CHAT_OFF,
  contextFor,
  fixtureRepo,
  memoryKeychain,
  readClientConfig,
  TYPESAFE,
  TYPESAFE_ORIGIN,
  type AiKeys,
  type Config,
  type StoredRoutine,
} from "@dipper/core";
import { beforeEach, describe, expect, it, onTestFinished } from "bun:test";
import { createModels, type Provider } from "@earendil-works/pi-ai/models";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { ModelNotReady, openAgent, type Agent } from "../index.ts";
import { startModelServer, type ModelServer } from "../test/model-server.ts";
import { writePreview } from "../write-preview.ts";
import { openSettings } from "./live-settings.ts";

const SAM = "sam@acme.com";
const KEY = "sk-first-key-0001";
const HELLO = { text: "Hello" };

let keychain = memoryKeychain();
beforeEach(() => {
  keychain = memoryKeychain();
});

/** A workspace of its own, whose AI settings a test writes as an admin's commands would. */
async function workspace(settings = "") {
  const repoDir = await fixtureRepo();
  const file = join(repoDir, "dipper.config.yaml");
  const before = await readFile(file, "utf8");
  const write = async (text: string) => writeFile(file, `${before}\n${text}`);
  await write(settings);
  const config: Config = {
    repoDir,
    cube: { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" },
    dataDir: await mkdtemp(join(tmpdir(), "dipper-live-")),
    auth: { secret: "a sign-in secret of 32 characters" },
    aiLocal: true,
  };
  const keys = aiKeysOf(config, { keychain });
  return { config, keys, write, save: saver(keys) };
}

const saver = (keys: AiKeys) => async (provider: string, address: string, key: string) =>
  keys.save({ provider, address, key, setBy: "maya@acme.com", setAt: new Date() });

/** The settings alone, on pi-ai's own models. */
async function settingsFor(config: Config) {
  const pi = builtinModels();
  return openSettings({
    read: async () => readClientConfig(config.repoDir),
    keys: aiKeysOf(config, { keychain }),
    network: { privateHosts: [], local: true },
    base: pi,
    builtin: pi,
    localCodex: false,
    jev: "jev-test",
    onError: (error) => {
      throw error;
    },
  });
}

async function open(config: Config, options: Parameters<typeof openAgent>[1] = {}): Promise<Agent> {
  const agent = await openAgent(config, { keychain, ...options });
  onTestFinished(async () => agent.close());
  return agent;
}

/** Sends a message, waits for the answer, and returns the last thing said or gone wrong. */
async function say(agent: Agent, id: string) {
  await agent.send(SAM, id, HELLO);
  await agent.idle(SAM, id);
  return (await agent.get(SAM, id))?.history.at(-1);
}

/** The settings of one custom provider with one priced model. */
const custom = (id: string, server: ModelServer, more = "") => `  ${id}:
    api: openai-completions
    base_url: ${server.origin}/v1
${more}    models:
      - { id: ${id}-large, price: { input: 2, output: 10 } }
`;

const chosen = (model: string) => `models: { primary: ${model} }\n`;

/** A routine due once in the conversation. */
function routineIn(conversation: string): StoredRoutine {
  const at = "2026-11-18T14:00:00.000Z";
  return {
    id: "r-1",
    name: "Morning numbers",
    owner: SAM,
    kind: "one_off",
    schedule: null,
    runAt: at,
    prompt: "How were sales?",
    skill: null,
    skillInputs: {},
    delivery: "always",
    conversation,
    state: "active",
    pausedReason: null,
    createdAt: at,
    updatedAt: at,
  };
}

const keysSent = ({ asked }: ModelServer) => asked.map(({ headers }) => headers.authorization);

describe("the next message, with no restart", () => {
  it("asks no AI model while an admin has chat off, and keeps the conversation", async () => {
    const server = await startModelServer();
    const model = "models: { primary: mine/mine-large, fast: mine/mine-large";
    const provider = `ai_providers:\n${custom("mine", server, "    keyless: true\n")}`;
    const { config, write } = await workspace(`${model} }\n${provider}`);
    const agent = await open(config);
    const { id } = await agent.create(SAM);
    await say(agent, id);
    await write(`${model}, enabled: false }\n${provider}`);
    const refusal = await rejectionOf(agent.send(SAM, id, HELLO));
    expect([refusal.name, refusal.message]).toEqual(["ModelNotReady", CHAT_OFF.off]);
    expect([agent.available(), agent.offReason()]).toEqual([false, "off"]);
    expect(agent.summaryWriter).toBeUndefined();
    const options = { requestId: "routine:r-1", at: new Date("2026-11-18T14:00:00.000Z") };
    expect(await agent.routineRunner.start(routineIn(id), options)).toEqual({
      outcome: "held",
      conversation: id,
      error: CHAT_OFF.off,
    });
    expect(server.asked).toHaveLength(1);
    // An admin can still try a model before turning chat on again.
    expect(await agent.aiCatalog?.test("mine/mine-large")).toMatchObject({ ok: true });
    await write(`${model} }\n${provider}`);
    expect(await say(agent, id)).toMatchObject({ type: "agent", text: "OK" });
    expect(agent.offReason()).toBeUndefined();
    // The one that was held left nothing behind, so the same request runs now.
    const started = await agent.routineRunner.start(routineIn(id), options);
    if (!("turn" in started)) {
      throw new Error(started.outcome);
    }
    await agent.settled(SAM, id, { ms: 5000 });
    expect(await agent.routineRunner.look(routineIn(id), { ...options, ...started })).toMatchObject(
      { outcome: "ran" },
    );
  });

  it("leaves a routine undone, and says why, while no model can answer", async () => {
    const server = await startModelServer();
    const { config } = await workspace(
      `${chosen("mine/mine-large")}ai_providers:\n${custom("mine", server)}`,
    );
    const agent = await open(config);
    const { id } = await agent.create(SAM);
    const options = { requestId: "routine:r-1", at: new Date("2026-11-18T14:00:00.000Z") };
    expect(await agent.routineRunner.start(routineIn(id), options)).toMatchObject({
      outcome: "failed",
      error: new ModelNotReady().message,
      fatal: false,
    });
    expect(server.asked).toEqual([]);
  });

  it("follows TypeSafe's key for the approval modes", async () => {
    const { config, keys, save } = await workspace();
    const agent = await open(config);
    expect(agent.approvals().modes).toEqual(["manual"]);
    await save(TYPESAFE, TYPESAFE_ORIGIN, KEY);
    await agent.refresh();
    expect(agent.approvals()).toEqual({ default: "auto", modes: ["manual", "auto"] });
    await keys.remove(TYPESAFE);
    await agent.refresh();
    expect(agent.approvals().default).toBe("manual");
  });

  it("keeps the last settings while the file can't be read", async () => {
    const server = await startModelServer();
    const { config, write } = await workspace(
      `${chosen("mine/mine-large")}ai_providers:\n${custom("mine", server, "    keyless: true\n")}`,
    );
    const errors: unknown[] = [];
    const agent = await open(config, { onError: (error) => errors.push(error) });
    await write("models: 7");
    await agent.refresh();
    expect(agent.available()).toBe(true);
    expect(errors).toHaveLength(1);
  });
});

describe("a key", () => {
  it("is never sent to an address it wasn't entered for", async () => {
    const [first, second] = [await startModelServer(), await startModelServer()];
    const { config, write, save } = await workspace(
      `${chosen("mine/mine-large")}ai_providers:\n${custom("mine", first)}`,
    );
    await save("mine", `${first.origin}/v1`, KEY);
    const agent = await open(config);
    const { id } = await agent.create(SAM);
    await say(agent, id);
    // Another account's path on the same host is another address too.
    const nearby = custom("mine", first).replace("/v1", "/other/v1");
    for (const elsewhere of [custom("mine", second), nearby]) {
      await write(`${chosen("mine/mine-large")}ai_providers:\n${elsewhere}`);
      expect((await rejectionOf(agent.send(SAM, id, HELLO))).name).toBe("ModelNotReady");
    }
    expect(first.asked).toHaveLength(1);
    expect(second.asked).toEqual([]);
  });

  it("set on the server is used at the provider's own address, and nowhere else", async () => {
    const server = await startModelServer();
    const { config, write, save } = await workspace(chosen("openai/gpt-6.1-sol"));
    const sent: (string | undefined)[] = [];
    const pi = builtinModels();
    const openai = pi.getProvider("openai");
    if (openai === undefined) {
      throw new Error("pi-ai has no OpenAI provider.");
    }
    const recorded = createModels();
    const recording: Provider = {
      ...openai,
      auth: {
        apiKey: {
          name: "OpenAI",
          resolve: async () => Promise.resolve({ auth: { apiKey: "server-key" } }),
        },
      },
      streamSimple: (model, _transcript, options) => {
        sent.push(`${model.baseUrl} ${options?.apiKey ?? ""}`);
        throw new Error("Nothing is sent from this test.");
      },
    };
    recorded.setProvider(recording);
    const live = await openSettings({
      read: async () => readClientConfig(config.repoDir),
      keys: aiKeysOf(
        { ...config, aiServerKeys: ["openai"] },
        { keychain, serverKey: () => undefined },
      ),
      network: { privateHosts: [], local: true },
      base: recorded,
      builtin: recorded,
      localCodex: false,
      jev: "jev-test",
      onError: (error) => {
        throw error;
      },
    });
    const ref = { provider: "openai", modelId: "gpt-6.1-sol" };
    const ask = async () => {
      const model = live.models.getModel(ref.provider, ref.modelId);
      if (model === undefined) {
        throw new Error("The model is gone.");
      }
      // As OpenAI's library adds from the server's OPENAI_ORG_ID.
      const headers = { "openai-organization": "org-of-the-server" };
      return live.models.completeSimple(model, { messages: [] }, { headers });
    };
    expect(await live.ready(ref)).toBe(true);
    await ask();
    expect(sent).toEqual(["https://api.openai.com/v1 server-key"]);

    await write(
      `${chosen("openai/gpt-6.1-sol")}ai_providers: { openai: { base_url: "${server.origin}/v1" } }`,
    );
    await live.refresh();
    expect(await live.ready(ref)).toBe(false);
    expect((await ask()).stopReason).toBe("error");
    expect(server.asked).toEqual([]);

    await save("openai", `${server.origin}/v1`, KEY);
    await live.refresh();
    await ask();
    expect(keysSent(server)).toEqual([`Bearer ${KEY}`]);
    expect(server.asked[0]?.headers).not.toHaveProperty("openai-organization");
    expect(sent).toHaveLength(1);
  });

  it("isn't repeated when a long error is cut inside it", async () => {
    const server = await startModelServer();
    const { config, save } = await workspace(
      `${chosen("mine/mine-large")}ai_providers:\n${custom("mine", server)}`,
    );
    await save("mine", `${server.origin}/v1`, KEY);
    const live = await settingsFor(config);
    const model = live.models.getModel("mine", "mine-large");
    if (model === undefined) {
      throw new Error("The model is gone.");
    }
    // pi-ai cuts the error at 4,000 characters, here one short of the key's end.
    const before = "x".repeat(4001 - '{"message":"'.length - KEY.length);
    const body = JSON.stringify({ error: { message: `${before}${KEY} and more` } });
    server.replies.push(() => ({ status: 401, body }));
    const { errorMessage = "" } = await live.models.completeSimple(model, { messages: [] });
    expect(errorMessage).toContain("[key]");
    expect(errorMessage).not.toContain(KEY.slice(0, 8));
    expect(errorMessage.length).toBeLessThanOrEqual(4003);
  });

  it("goes in Anthropic's header to a server of that format", async () => {
    const server = await startModelServer();
    const { config, save } = await workspace(`${chosen("mine/mine-large")}ai_providers:
  mine:
    api: anthropic-messages
    base_url: ${server.origin}/v1
    models: [{ id: mine-large, price: { input: 2, output: 10 } }]
`);
    await save("mine", `${server.origin}/v1`, KEY);
    const agent = await open(config);
    const { id } = await agent.create(SAM);
    expect(await say(agent, id)).toMatchObject({ text: "OK" });
    const [asked] = server.asked;
    expect(asked?.path).toBe("/v1/messages");
    expect(asked?.headers).toMatchObject({ "x-api-key": KEY });
    expect(asked?.headers.authorization).toBeUndefined();
  });
});

describe("what Dipper knows of AI models", () => {
  it("lists a provider's newest first, and finds one by name", async () => {
    const { config } = await workspace();
    const { aiCatalog } = await open(config);
    const openai = aiCatalog?.known("openai") ?? [];
    expect(openai.at(0)).toMatchObject({ known: true, reasoning: true });
    expect(openai.some(({ model }) => model.includes("realtime"))).toBe(false);
    expect(aiCatalog?.find("openai/gpt-6.2-sol")).toMatchObject({ known: true, images: true });
    expect(aiCatalog?.find("openai/no-such-model")).toBeUndefined();
    expect(aiCatalog?.pinnedModel).toBeUndefined();
  });

  it("tries a model, and says in plain words why one didn't answer", async () => {
    const server = await startModelServer();
    const { config, save } = await workspace(
      `${chosen("mine/mine-large")}ai_providers:\n${custom("mine", server)}`,
    );
    const { aiCatalog } = await open(config);
    expect(await aiCatalog?.test("mine/mine-large")).toMatchObject({ ok: false });
    expect(server.asked).toEqual([]);
    await save("mine", `${server.origin}/v1`, KEY);
    const passed = await aiCatalog?.test("mine/mine-large");
    expect(passed).toMatchObject({ ok: true, usage: { inputTokens: 1000 } });
    server.replies.push(() => ({ status: 401, body: `{"error":{"message":"No: ${KEY}"}}` }));
    expect(await aiCatalog?.test("mine/mine-large")).toEqual({
      ok: false,
      problem: "The provider refused this key.",
    });
    expect(await aiCatalog?.test("mine/other")).toMatchObject({ ok: false });
  });

  it("hands on who hears of a trial's cost, and the pinned model the switch's question names", async () => {
    const onAlert = (): void => undefined;
    const { config } = await workspace();
    const { aiCatalog } = await open(config, { model: "openai/gpt-6.2-sol", onAlert });
    expect(aiCatalog?.alert).toBe(onAlert);
    const as = { ...(await contextFor(config, SAM, { name: "chat" })), aiCatalog };
    expect(await writePreview(as, "ai.models.set", { enabled: false })).toMatchObject({
      summary: "openai/gpt-6.2-sol",
    });
  });
});
