// AI use on the host's keys (concept/models-and-usage.md#caps): what their limit stops, what it
// leaves alone, and that a run counts as theirs whenever any of its requests really used their key.
import { openWorkspace } from "../test/fixtures.ts";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aiHostOf,
  aiKeysOf,
  aiNetworkOf,
  contextFor,
  fixtureRepo,
  heldLimitUsd,
  hostLimitUsd,
  limitMessage,
  memoryAudit,
  memoryKeychain,
  memoryLedger,
  readClientConfig,
  runCommand,
  type Config,
  type Keychain,
  type StoredRoutine,
  type UsageAlert,
  type UsageLedger,
} from "@dipper/core";
import { describe, expect, it, onTestFinished } from "bun:test";
import {
  lazyStream,
  type Api,
  type AssistantMessageEvent,
  type Model,
} from "@earendil-works/pi-ai";
import { calculateCost, createModels, type Provider } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import { MemoryStorage, type Storage } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { startAgent } from "../agent.ts";
import type { AgentEvent } from "../types.ts";
import { openSettings, type LiveSettings } from "./live-settings.ts";

const SAM = "sam@acme.com";
const OPENAI = "https://api.openai.com/v1";
const ANTHROPIC = "https://api.anthropic.com";
const HOSTS = "host-key-made-up";
const OWN = "sk-made-up-key-1234";
const REGULAR = "openai/gpt-6.2-sol";
const MONTH = "2026-11";
const HOST_USED = limitMessage("host");

const cost = { input: 1000, output: 1000, cacheRead: 100, cacheWrite: 1000 };
const free = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** The made-up provider, whose answers cost what its models' prices say. */
function billed(provider: Provider): Provider {
  const streamSimple: Provider["streamSimple"] = (model, context, options) => {
    const answer = provider.streamSimple(model, context, options);
    async function* events(): AsyncGenerator<AssistantMessageEvent> {
      for await (const event of answer) {
        if (event.type === "done") {
          const { usage } = event.message;
          const message = {
            ...event.message,
            usage: { ...usage, cost: calculateCost(model, usage) },
          };
          yield { ...event, message };
        } else {
          yield event;
        }
      }
    }
    return lazyStream(model, async () => Promise.resolve(events()));
  };
  return { ...provider, streamSimple };
}

interface Options {
  readonly settings?: string;
  readonly limit?: number | "none";
  readonly ledger?: UsageLedger;
  readonly storage?: Storage;
  readonly dataDir?: string;
  readonly keychain?: Keychain;
  readonly localCodex?: boolean;
  /** The providers whose key is the host's. Left out, OpenAI alone. */
  readonly serverKeys?: readonly string[];
  /** Turns routing on, and holds a word for each time it asked which model a message needs. */
  readonly asked?: string[];
  /** Changes how OpenAI answers. */
  readonly wrap?: (provider: Provider) => Provider;
}

/** Three providers, whose answers say OK until a test gives OpenAI's others. */
function madeUpModels(wrap: (provider: Provider) => Provider = (provider) => provider) {
  const sent: string[] = [];
  const faux = fauxProvider({
    provider: "openai",
    models: [
      { id: "gpt-6.2-sol", cost },
      { id: "gpt-6-luna", cost },
      { id: "gpt-6-unpriced", cost: free },
    ],
  });
  const claude = fauxProvider({ provider: "anthropic", models: [{ id: "claude-large", cost }] });
  const google = fauxProvider({
    provider: "google",
    models: [
      { id: "gemini-9", cost },
      { id: "gemma-9", cost: free },
    ],
  });
  /** The step, with the model and the key it was asked with written down. */
  const answering =
    (step?: FauxResponseStep): FauxResponseStep =>
    async (context, request, state, model) => {
      sent.push(`${model.provider}/${model.id} ${request?.apiKey ?? "no key"}`);
      if (typeof step === "function") {
        return step(context, request, state, model);
      }
      return Promise.resolve(step ?? fauxAssistantMessage("OK"));
    };
  const base = createModels();
  for (const each of [faux, claude, google]) {
    each.setResponses(Array.from({ length: 20 }, () => answering()));
    base.setProvider(billed(each === faux ? wrap(each.provider) : each.provider));
  }
  return { base, faux, answering, sent };
}

/** The settings with a decision model that finds the fast model enough, writing down each time. */
function routed(live: LiveSettings, asked: string[]): LiveSettings {
  const router = {
    fast: "openai/gpt-6-luna",
    decide: async () => {
      asked.push("jev");
      return Promise.resolve({ ok: true as const, probabilities: { needs_frontier: 0 } });
    },
  };
  return { ...live, now: () => ({ ...live.now(), router }) };
}

const keychainIn = ({ keychain }: { readonly keychain?: Keychain }): Keychain =>
  keychain ?? memoryKeychain();

/** An agent whose OpenAI key is the host's, over made-up providers that say OK and cost real money. */
async function hosted(options: Options = {}) {
  const { limit, ledger = memoryLedger(), storage = new MemoryStorage() } = options;
  const repoDir = await fixtureRepo();
  const file = join(repoDir, "dipper.config.yaml");
  const before = await readFile(file, "utf8");
  await writeFile(file, `${before}\n${options.settings ?? `models: { primary: ${REGULAR} }\n`}`);
  const config: Config = {
    repoDir,
    cube: { apiUrl: "http://127.0.0.1:1/cubejs-api/v1", secret: "test" },
    dataDir: options.dataDir ?? (await mkdtemp(join(tmpdir(), "dipper-host-"))),
    auth: { secret: "a sign-in secret of 32 characters", databaseUrl: "unused" },
    aiServerKeys: options.serverKeys ?? ["openai"],
    ...(limit === undefined ? {} : { aiHostLimit: limit }),
  };
  const keys = aiKeysOf(config, { keychain: keychainIn(options), serverKey: () => HOSTS });
  const { base, faux, answering, sent } = madeUpModels(options.wrap);
  const live = await openSettings({
    read: async () => readClientConfig(repoDir),
    keys,
    network: aiNetworkOf(config),
    base,
    builtin: base,
    localCodex: options.localCodex ?? false,
    jev: "jev-test",
    onError: (error) => {
      throw error;
    },
  });
  const alerts: UsageAlert[] = [];
  const now = () => new Date("2026-11-18T14:00:00.000Z");
  const audit = memoryAudit();
  const agent = await startAgent({
    workspace: openWorkspace,
    storage,
    models: live.models,
    live: options.asked === undefined ? live : routed(live, options.asked),
    ...live.now(),
    contextOf: async (email) => ({
      ...(await contextFor(config, email, { name: "chat" })),
      aiKeys: keys,
      audit,
      now,
    }),
    clientOf: async () => readClientConfig(repoDir),
    ledger,
    hostLimitUsd: hostLimitUsd(aiHostOf(config)),
    heldLimitUsd: async () => heldLimitUsd({ aiKeys: keys, aiHost: aiHostOf(config) }),
    onAlert: (alert) => alerts.push(alert),
    onError: () => undefined,
    now,
  });
  onTestFinished(async () => agent.close());
  const ownKey = async (provider = "openai", address = OPENAI) =>
    keys.save({ provider, address, key: OWN, setBy: "maya@acme.com", setAt: now() });
  /** Runs a command as Maya, an admin signed in on the web. */
  const command = async (name: string, input: unknown = {}) =>
    runCommand(name, input, {
      ...(await contextFor(config, "maya@acme.com", { name: "web", via: "session" })),
      aiKeys: keys,
      audit,
      now,
      ledger,
      aiCatalog: live.catalog,
    });
  return {
    agent,
    command,
    ledger,
    alerts,
    faux,
    keys,
    live,
    sent,
    ownKey,
    answering,
    /** Sends a message in a conversation, waits for its answer, and for the ledger to have it. */
    say: async (id: string) => {
      const rows = await ledger.conversation(id);
      await agent.send(SAM, id, { text: "How many orders came in?" });
      await agent.idle(SAM, id);
      for (let tries = 0; tries < 200; tries += 1) {
        if (JSON.stringify(await ledger.conversation(id)) !== JSON.stringify(rows)) {
          return;
        }
        await Bun.sleep(5);
      }
      throw new Error("The run never reached the ledger.");
    },
    chat: async () => (await agent.create(SAM)).id,
    /** Writes other AI settings to the client's config. */
    configure: async (settings: string) => writeFile(file, `${before}\n${settings}`),
    all: async () => (await ledger.spend(MONTH)).reduce((total, { costUsd }) => total + costUsd, 0),
    host: async () => ledger.hostSpend(MONTH),
  };
}

const refused = async (sending: Promise<unknown>) => (await rejectionOf(sending)).message;

const spentOnHost = async (costUsd: number): Promise<UsageLedger> => {
  const ledger = memoryLedger();
  await ledger.add({
    at: "2026-11-10T12:00:00Z",
    month: MONTH,
    person: "maya@acme.com",
    surface: "chat",
    conversation: "before",
    model: REGULAR,
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd,
    hostKey: true,
  });
  return ledger;
};

describe("the host's limit", () => {
  it("stops messages on the host's key, tells the host once, and lets the workspace's own go on", async () => {
    const { chat, say, agent, alerts, ownKey, sent, host, all } = await hosted({ limit: 0.000001 });
    const id = await chat();
    await say(id);
    const spent = await host();
    expect(spent).toBeGreaterThan(0);
    expect(await all()).toBe(spent);
    expect(alerts).toEqual([
      { alert: "host_80", month: MONTH, spentUsd: spent, hostLimitUsd: 0.000001 },
      { alert: "host_limit", month: MONTH, spentUsd: spent, hostLimitUsd: 0.000001 },
    ]);
    expect(await refused(agent.send(SAM, id, { text: "And now?" }))).toBe(HOST_USED);
    expect(await refused(agent.answer(SAM, id, "q-1", []))).toBe(HOST_USED);
    expect(sent).toEqual([`${REGULAR} ${HOSTS}`]);

    await ownKey();
    await say(id);
    expect(sent.at(-1)).toBe(`${REGULAR} ${OWN}`);
    expect(await host()).toBe(spent);
    expect(await all()).toBeGreaterThan(spent);
    expect(alerts).toHaveLength(2);
  });

  it.each([
    ["not set", undefined],
    ["none", "none"],
    ["not reached", 10],
  ] as const)("stops nothing when it is %s", async (_name, limit) => {
    const { chat, say, sent } = await hosted({
      ledger: await spentOnHost(9),
      ...(limit === undefined ? {} : { limit }),
    });
    await say(await chat());
    expect(sent).toEqual([`${REGULAR} ${HOSTS}`]);
  });

  it.each([
    ["host_limit", { spent: 0, limit: 0 }, HOST_USED],
    ["ceiling", { spent: 150, limit: undefined }, limitMessage("workspace", { canRaise: false })],
  ])("skips a routine for %s, and says what an admin can do", async (reason, at, error) => {
    const { agent, chat } = await hosted({
      ledger: await spentOnHost(at.spent),
      ...(at.limit === undefined ? {} : { limit: at.limit }),
    });
    const routine: StoredRoutine = {
      id: "r-1",
      name: "Morning numbers",
      owner: SAM,
      kind: "one_off",
      schedule: null,
      runAt: "2026-11-18T14:00:00.000Z",
      prompt: "How were sales?",
      skill: null,
      skillInputs: {},
      delivery: "always",
      conversation: await chat(),
      state: "active",
      pausedReason: null,
      createdAt: "2026-11-17T14:00:00.000Z",
      updatedAt: "2026-11-17T14:00:00.000Z",
      grants: [],
    };
    const started = await agent.routineRunner.start(routine, {
      requestId: "routine:r-1",
      at: new Date("2026-11-18T14:00:00.000Z"),
    });
    expect(started).toMatchObject({ outcome: "skipped", reason, error });
  });

  it("keeps a chat on the regular model when only the fast one is used up", async () => {
    const asked: string[] = [];
    const settings = "models: { primary: anthropic/claude-large, fast: openai/gpt-6-luna }\n";
    const { chat, say, ownKey, sent } = await hosted({
      settings,
      asked,
      ledger: await spentOnHost(5),
      limit: 5,
    });
    await ownKey("anthropic", ANTHROPIC);
    await say(await chat());
    expect(asked).toEqual([]);
    expect(sent).toEqual([`anthropic/claude-large ${OWN}`]);
  });

  it("starts a chat on the workspace's own fast model when only the regular one is used up", async () => {
    const asked: string[] = [];
    const settings = "models: { primary: anthropic/claude-large, fast: openai/gpt-6-luna }\n";
    const { chat, say, ownKey, sent } = await hosted({
      settings,
      asked,
      serverKeys: ["anthropic"],
      ledger: await spentOnHost(5),
      limit: 5,
    });
    await ownKey();
    const id = await chat();
    await say(id);
    await say(id);
    expect(asked).toEqual([]);
    expect(sent).toEqual([`openai/gpt-6-luna ${OWN}`, `openai/gpt-6-luna ${OWN}`]);
    // Without routing nothing sends a message to the fast model, so the host's limit holds.
    const unrouted = await hosted({
      settings,
      serverKeys: ["anthropic"],
      ledger: await spentOnHost(5),
      limit: 5,
    });
    await unrouted.ownKey();
    const other = await unrouted.chat();
    expect(await refused(unrouted.agent.send(SAM, other, { text: "Hi" }))).toBe(HOST_USED);
    expect(unrouted.sent).toEqual([]);
  });

  it("moves a chat off a used-up fast model to a regular one on the workspace's key", async () => {
    const asked: string[] = [];
    const ledger = memoryLedger();
    const { chat, say, ownKey, sent } = await hosted({
      settings: "models: { primary: anthropic/claude-large, fast: openai/gpt-6-luna }\n",
      asked,
      ledger,
      limit: 0.000001,
    });
    await ownKey("anthropic", ANTHROPIC);
    const id = await chat();
    await say(id);
    await say(id);
    expect(asked).toEqual(["jev"]);
    expect(sent).toEqual([`openai/gpt-6-luna ${HOSTS}`, `anthropic/claude-large ${OWN}`]);
  });
});

const toolRound = () =>
  fauxAssistantMessage([fauxToolCall("no_such_tool", {})], { stopReason: "toolUse" });

describe("a run under way at the host's limit", () => {
  it("counts before it ends, so it takes no more messages", async () => {
    const { agent, chat, faux, answering, sent } = await hosted({ limit: 0.000001 });
    const id = await chat();
    const other = await chat();
    const said: string[] = [];
    const rounds: FauxResponseStep[] = [
      toolRound(),
      async () => {
        said.push(await refused(agent.send(SAM, id, { text: "And now?" })));
        said.push(await refused(agent.send(SAM, other, { text: "And here?" })));
        return toolRound();
      },
      fauxAssistantMessage("OK"),
    ];
    faux.setResponses(rounds.map(answering));
    await agent.send(SAM, id, { text: "Go" });
    await agent.idle(SAM, id);
    expect(said).toEqual([HOST_USED, HOST_USED]);
    // The run itself was let through, so it finishes.
    expect(sent).toHaveLength(3);
  });

  it("doesn't move onto the host's key from the workspace's own", async () => {
    const { chat, say, faux, answering, ownKey, keys, sent, host, agent } = await hosted({
      ledger: await spentOnHost(5),
      limit: 5,
    });
    const id = await chat();
    const events: AgentEvent[] = [];
    await agent.watch(SAM, id, (event) => events.push(event));
    for (const round of [1, 2]) {
      await ownKey();
      faux.setResponses([
        answering(async () => {
          await keys.remove("openai");
          return toolRound();
        }),
        ...Array.from({ length: 5 }, () => answering(toolRound())),
      ]);
      await say(id);
      expect(sent).toEqual(Array.from({ length: round }, () => `${REGULAR} ${OWN}`));
    }
    expect(await host()).toBe(5);
    expect(events).toContainEqual({ type: "error", message: HOST_USED });
  });

  it("goes on with a regular model on the workspace's key when its own key is gone", async () => {
    const { chat, say, faux, answering, ownKey, keys, sent, agent, configure } = await hosted({
      ledger: await spentOnHost(5),
      limit: 5,
    });
    await ownKey();
    await ownKey("anthropic", ANTHROPIC);
    const id = await chat();
    await configure("models: { primary: anthropic/claude-large }\n");
    faux.setResponses([
      answering(async () => {
        await keys.remove("openai");
        return toolRound();
      }),
    ]);
    await say(id);
    await agent.idle(SAM, id);
    expect(sent).toEqual([`${REGULAR} ${OWN}`, `anthropic/claude-large ${OWN}`]);
  });
});

describe("an answer stopped before the provider said what it used", () => {
  /** What OpenAI's own format does: the use comes with the last event alone. */
  const cutOff = (provider: Provider): Provider => ({
    ...provider,
    streamSimple: (model, _context, options) =>
      lazyStream(model, async () => Promise.resolve(halfAnswer(model, options?.signal))),
  });

  async function* halfAnswer(
    model: Model<Api>,
    signal: AbortSignal | undefined,
  ): AsyncGenerator<AssistantMessageEvent> {
    const text = "word ".repeat(700);
    const partial = {
      ...fauxAssistantMessage(text),
      api: model.api,
      provider: model.provider,
      model: model.id,
    };
    yield { type: "start", partial: { ...partial, content: [] } };
    yield { type: "text_delta", contentIndex: 0, delta: text, partial };
    while (signal !== undefined && !signal.aborted) {
      await Bun.sleep(5);
    }
    const reason = signal === undefined ? "error" : "aborted";
    yield { type: "error", reason, error: { ...partial, stopReason: reason } };
  }

  it("counts as about what it took on the host's key, and stops the next message", async () => {
    const { agent, chat, host } = await hosted({ limit: 0.000001, wrap: cutOff });
    const id = await chat();
    await agent.send(SAM, id, { text: "Tell me a long story" });
    for (let tries = 0; tries < 200; tries += 1) {
      if (JSON.stringify((await agent.get(SAM, id))?.history).includes("word word")) {
        break;
      }
      await Bun.sleep(5);
    }
    await agent.abort(SAM, id);
    await agent.idle(SAM, id);
    for (let tries = 0; tries < 200 && (await host()) === 0; tries += 1) {
      await Bun.sleep(5);
    }
    // 3,500 characters are about 1,000 tokens, at $1,000 a million, and the question comes on top.
    expect(await host()).toBeGreaterThan(1);
    expect(await refused(agent.send(SAM, id, { text: "Again" }))).toBe(HOST_USED);
  });

  it("counts for a call that was cut off, and leaves the workspace's own as it was", async () => {
    const { live, ownKey } = await hosted({ wrap: cutOff });
    const model = live.models.getModel("openai", "gpt-6.2-sol");
    const ask = async () =>
      model === undefined
        ? undefined
        : (await live.models.completeSimple(model, { systemPrompt: "Be brief.", messages: [] }))
            .usage;
    const usage = await ask();
    expect(usage?.output).toBe(1000);
    expect(usage?.input).toBeGreaterThan(0);
    expect(usage?.cost.total).toBeGreaterThan(1);
    await ownKey();
    expect((await ask())?.cost.total).toBe(0);
  });
});

describe("a request on the host's key that Pi Durable drops when a person stops it", () => {
  /** Holds what `held` picks until it is stopped, after these events, and answers the rest. */
  const holding =
    (asked: string[], held: (request: string) => boolean, before: readonly ("start" | "text")[]) =>
    (provider: Provider): Provider => ({
      ...provider,
      streamSimple: (model, context, options) => {
        const request = JSON.stringify(context.messages);
        if (!held(request)) {
          return provider.streamSimple(model, context, options);
        }
        return lazyStream(model, async () => {
          asked.push(request);
          return Promise.resolve(stoppedAfter(model, before, options?.signal));
        });
      },
    });

  async function* stoppedAfter(
    model: Model<Api>,
    before: readonly ("start" | "text")[],
    signal: AbortSignal | undefined,
  ): AsyncGenerator<AssistantMessageEvent> {
    const said = { api: model.api, provider: model.provider, model: model.id };
    const partial = { ...fauxAssistantMessage("word ".repeat(700)), ...said };
    const empty = { ...partial, content: [] };
    for (const event of before) {
      yield event === "start"
        ? { type: "start", partial: empty }
        : { type: "text_delta", contentIndex: 0, delta: "word ".repeat(700), partial };
    }
    while (signal?.aborted === false) {
      await Bun.sleep(5);
    }
    const error = before.includes("text") ? partial : empty;
    yield { type: "error", reason: "aborted", error: { ...error, stopReason: "aborted" } };
  }

  const until = async (happened: () => boolean | Promise<boolean>) => {
    for (let tries = 0; tries < 400 && !(await happened()); tries += 1) {
      await Bun.sleep(5);
    }
  };

  it.each([
    ["before the provider answered", []],
    ["before any content arrived", ["start"]],
  ] as const)("counts one stopped %s, once", async (_when, before) => {
    const asked: string[] = [];
    let hold = true;
    const wrap = holding(asked, () => hold, before);
    const { agent, chat, say, host, all, ledger } = await hosted({ wrap, limit: 1000 });
    const id = await chat();
    await agent.send(SAM, id, { text: "word ".repeat(4000) });
    await until(() => asked.length === 1);
    await agent.abort(SAM, id);
    await agent.idle(SAM, id);
    await until(async () => (await host()) > 0);
    // 20,000 characters are about 5,000 tokens, at $1,000 a million.
    const stopped = await host();
    expect(stopped).toBeGreaterThan(4.9);
    hold = false;
    await say(id);
    await say(id);
    const { costUsd } = await agent.usage(SAM, id);
    expect(await host()).toBeCloseTo(stopped + costUsd, 6);
    expect(await all()).toBe(await host());
    expect(Object.keys(await ledger.conversation(`stopped:${id}`))).toEqual([REGULAR]);
  });

  it("counts it at once, so the next message is refused", async () => {
    const asked: string[] = [];
    const { agent, chat } = await hosted({
      wrap: holding(asked, () => true, ["start"]),
      limit: 0.000001,
    });
    const id = await chat();
    await agent.send(SAM, id, { text: "Tell me a long story" });
    await until(() => asked.length === 1);
    await agent.abort(SAM, id);
    await agent.idle(SAM, id);
    expect(await refused(agent.send(SAM, id, { text: "Again" }))).toBe(HOST_USED);
  });

  const IS_SUMMARY = "<conversation>";

  it("counts a stopped summary of a long chat, once", async () => {
    const asked: string[] = [];
    let hold = true;
    const held = (request: string) => hold && request.includes(IS_SUMMARY);
    const wrap = holding(asked, held, ["start", "text"]);
    const { agent, chat, say, host, command } = await hosted({ wrap, limit: "none" });
    await command("usage.limits.set", { workspaceUsd: null });
    const id = await chat();
    const send = async (words: number) => agent.send(SAM, id, { text: "word ".repeat(words) });
    await send(36_000);
    await agent.idle(SAM, id);
    // Too long to answer before the start of the chat is summed up.
    await send(56_000);
    await until(() => asked.length === 1);
    await agent.abort(SAM, id);
    await agent.idle(SAM, id);
    const missing = async () => (await host()) - (await agent.usage(SAM, id)).costUsd;
    await until(async () => (await missing()) > 1);
    // About 3.5 characters are a token, at $1,000 a million, and the part it wrote comes on top.
    const summary = (asked[0]?.length ?? 0) / 3500 + 1;
    const counted = await missing();
    expect(counted).toBeGreaterThan(summary * 0.9);
    expect(counted).toBeLessThan(summary * 1.1);
    hold = false;
    await say(id);
    expect(await missing()).toBeCloseTo(counted, 6);
  });

  it("counts a summary that ends after its run, without waiting for another message", async () => {
    let summaries = 0;
    const wrap = (provider: Provider): Provider => ({
      ...provider,
      streamSimple: (model, context, options) =>
        lazyStream(model, async () => {
          if (JSON.stringify(context.messages).includes(IS_SUMMARY)) {
            await Bun.sleep(400);
            summaries += 1;
          }
          return provider.streamSimple(model, context, options);
        }),
    });
    const { agent, chat, host, command } = await hosted({ wrap, limit: "none" });
    await command("usage.limits.set", { workspaceUsd: null });
    const id = await chat();
    for (const words of [22_000, 15_000]) {
      await agent.send(SAM, id, { text: "word ".repeat(words) });
      await agent.idle(SAM, id);
    }
    const used = async () => (await agent.usage(SAM, id)).costUsd;
    const answers = await used();
    expect(summaries).toBe(0);
    await until(async () => (await used()) > answers);
    await until(async () => (await host()) === (await used()));
    expect(await host()).toBeCloseTo(await used(), 6);
    expect(await host()).toBeGreaterThan(answers + 1);
  });

  it("leaves what is stopped on the workspace's own key as it was", async () => {
    const asked: string[] = [];
    let hold = true;
    const wrap = holding(asked, () => hold, ["start"]);
    const { agent, chat, say, ownKey, host, all } = await hosted({ wrap });
    await ownKey();
    const id = await chat();
    await agent.send(SAM, id, { text: "word ".repeat(4000) });
    await until(() => asked.length === 1);
    await agent.abort(SAM, id);
    await agent.idle(SAM, id);
    hold = false;
    await say(id);
    expect(await host()).toBe(0);
    expect(await all()).toBeCloseTo((await agent.usage(SAM, id)).costUsd, 6);
  });
});

describe("the workspace's limit from when Dipper ran on the host's key", () => {
  const ON_HOST = `models: { primary: ${REGULAR}, fast: ${REGULAR} }\n`;
  const mine = { model: "anthropic/claude-large" };

  /** A chat begun on the host's key, in a workspace that has since moved to its own and lifted its limit. */
  async function movedOff(options: Options = {}) {
    const found = await hosted({ settings: ON_HOST, ...options });
    const { chat, say, ownKey, command } = found;
    const id = await chat();
    await say(id);
    await ownKey("anthropic", ANTHROPIC);
    expect(await command("ai.models.set", { regular: mine, fast: mine })).toMatchObject({
      ok: true,
    });
    expect(await command("usage.limits.set", { workspaceUsd: null })).toMatchObject({ ok: true });
    return { ...found, id };
  }

  it("still holds for an old chat, which goes on with the regular model past it", async () => {
    const { id, say, sent, command } = await movedOff({ ledger: await spentOnHost(100) });
    await say(id);
    expect(sent).toEqual([`${REGULAR} ${HOSTS}`, `${REGULAR} ${HOSTS}`]);
    const other = await movedOff({ ledger: await spentOnHost(149.9999) });
    await other.say(other.id);
    expect(other.sent).toEqual([`${REGULAR} ${HOSTS}`, `anthropic/claude-large ${OWN}`]);
    expect(await other.command("ai.model.test", { model: REGULAR })).toMatchObject({
      ok: false,
      error: { message: HOST_USED },
    });
    expect(await command("ai.model.test", { model: REGULAR })).toMatchObject({ ok: true });
  });

  it("refuses the chat when the regular model can't answer either", async () => {
    const { id, agent, keys, sent } = await movedOff({ ledger: await spentOnHost(149.9999) });
    await keys.remove("anthropic");
    expect(await refused(agent.send(SAM, id, { text: "Again" }))).toBe(HOST_USED);
    expect(sent).toHaveLength(1);
  });

  it("doesn't hold once the host said what they pay for", async () => {
    const { id, say, sent } = await movedOff({
      ledger: await spentOnHost(149.9999),
      limit: "none",
    });
    await say(id);
    expect(sent.at(-1)).toBe(`${REGULAR} ${HOSTS}`);
  });
});

it("says the host's key is used up when a chat still running used it up", async () => {
  const { agent, chat, faux, answering, command, sent } = await hosted({
    limit: 0.000001,
    settings: `models: { primary: ${REGULAR}, fast: openai/gpt-6-luna }\n`,
  });
  const id = await chat();
  const found: unknown[] = [];
  faux.setResponses([
    answering(toolRound()),
    answering(async () => {
      found.push(await command("ai.model.test", { model: REGULAR }));
      const writing = agent.summaryWriter?.generate({ prompt: "Sales", data: "6", images: [] });
      found.push(await refused(writing ?? Promise.resolve()));
      return fauxAssistantMessage("OK");
    }),
  ]);
  await agent.send(SAM, id, { text: "Go" });
  await agent.idle(SAM, id);
  expect(found).toMatchObject([{ result: { ok: false, problem: HOST_USED } }, HOST_USED]);
  expect(sent).toHaveLength(2);
});

it("says what an admin can do at a workspace limit only the host can raise", async () => {
  const at = async (limit?: "none") => {
    const { agent, chat } = await hosted({
      // The fixture's own workspace limit is $150.
      ledger: await spentOnHost(150),
      ...(limit === undefined ? {} : { limit }),
    });
    return refused(agent.send(SAM, await chat(), { text: "Hi" }));
  };
  expect(await at()).toBe(limitMessage("workspace", { canRaise: false }));
  expect(await at("none")).toBe(limitMessage("workspace"));
});

describe("a run that used the host's key", () => {
  /** A run of two requests, with something done between them. */
  const twoRequests = (between: () => Promise<unknown>): FauxResponseStep[] => [
    async () => {
      await between();
      return fauxAssistantMessage([fauxToolCall("no_such_tool", {})], { stopReason: "toolUse" });
    },
    fauxAssistantMessage("OK"),
  ];

  it("counts as the host's when a key was saved in the middle of it", async () => {
    const { chat, say, faux, answering, ownKey, sent, host, all } = await hosted();
    faux.setResponses(twoRequests(ownKey).map(answering));
    const id = await chat();
    await say(id);
    expect(sent).toEqual([`${REGULAR} ${HOSTS}`, `${REGULAR} ${OWN}`]);
    const spent = await host();
    expect(spent).toBeGreaterThan(0);
    expect(await all()).toBe(spent);
    // The next run is the workspace's alone.
    faux.setResponses([answering()]);
    await say(id);
    expect(await host()).toBe(spent);
    expect(await all()).toBeGreaterThan(spent);
  });

  it("counts as the host's when the workspace's key was removed in the middle of it", async () => {
    const { chat, say, faux, answering, ownKey, keys, sent, host, all } = await hosted();
    await ownKey();
    faux.setResponses(twoRequests(async () => keys.remove("openai")).map(answering));
    await say(await chat());
    expect(sent).toEqual([`${REGULAR} ${OWN}`, `${REGULAR} ${HOSTS}`]);
    expect(await host()).toBeGreaterThan(0);
    expect(await host()).toBe(await all());
  });

  it("still counts as the host's when Dipper stopped before writing it down", async () => {
    const folder = await mkdtemp(join(tmpdir(), "dipper-host-"));
    const file = join(folder, "chat.sqlite");
    const keychain = memoryKeychain();
    const failing: UsageLedger = {
      ...memoryLedger(),
      lasts: true,
      book: async () => Promise.reject(new Error("The database is away.")),
    };
    const first = await hosted({
      storage: await openNodeSqliteStorage(file),
      ledger: failing,
      dataDir: folder,
      keychain,
    });
    const id = await first.chat();
    await first.agent.send(SAM, id, { text: "Hello" });
    await first.agent.idle(SAM, id);
    await first.agent.close();
    await first.ownKey();

    const ledger: UsageLedger = { ...memoryLedger(), lasts: true };
    const second = await hosted({
      storage: await openNodeSqliteStorage(file),
      ledger,
      dataDir: folder,
      keychain,
    });
    for (let tries = 0; tries < 200 && (await second.all()) === 0; tries += 1) {
      await Bun.sleep(5);
    }
    const spent = await second.host();
    expect(spent).toBeGreaterThan(0);
    expect(await second.all()).toBe(spent);
    await second.say(id);
    expect(second.sent).toEqual([`${REGULAR} ${OWN}`]);
    expect(await second.host()).toBe(spent);
  });
});

it("says whose key a summary and a trial used", async () => {
  const { agent, ownKey, live } = await hosted({
    settings: `models: { primary: ${REGULAR}, fast: openai/gpt-6-luna }\n`,
  });
  const summary = async () =>
    agent.summaryWriter?.generate({ prompt: "Sales", data: "6 orders", images: [] });
  expect(await summary()).toMatchObject({ text: "OK", hostKey: true });
  expect(await live.catalog.test(REGULAR)).toMatchObject({ ok: true, hostKey: true });
  await ownKey();
  expect(await summary()).toMatchObject({ text: "OK", hostKey: false });
  expect(await live.catalog.test(REGULAR)).toMatchObject({ ok: true, hostKey: false });
});

describe("a model Dipper can't price", () => {
  const ask = async (live: Awaited<ReturnType<typeof hosted>>["live"], name: string) => {
    const [provider = "", id = ""] = name.split("/");
    const model = live.models.getModel(provider, id);
    if (model === undefined) {
      throw new Error("The model is gone.");
    }
    return live.models.completeSimple(model, { messages: [] });
  };

  it("never runs on the host's key, even when a request for it is already on its way", async () => {
    const { live, ownKey, sent, keys } = await hosted();
    const unpriced = { provider: "openai", modelId: "gpt-6-unpriced" };
    expect(await live.ready(unpriced)).toBe(false);
    await ownKey();
    await live.refresh();
    expect(await live.ready(unpriced)).toBe(true);
    await ask(live, "openai/gpt-6-unpriced");
    await keys.remove("openai");
    const answer = await ask(live, "openai/gpt-6-unpriced");
    expect(answer.stopReason).toBe("error");
    expect(answer.errorMessage).toContain("Use your own key for this model.");
    expect(sent).toEqual([`openai/gpt-6-unpriced ${OWN}`]);
  });

  it("nor on a key only the server can hold, such as Google's", async () => {
    const { live, sent } = await hosted();
    expect(live.hostKeys.on({ provider: "google", modelId: "gemini-9" })).toBe(true);
    expect((await ask(live, "google/gemma-9")).stopReason).toBe("error");
    expect(sent).toEqual([]);
    expect((await ask(live, "google/gemini-9")).stopReason).toBe("stop");
  });
});

it("counts nothing as the host's on a developer's own login", async () => {
  const { live, chat, say, host, all } = await hosted({ localCodex: true, limit: 0 });
  expect(live.hostKeys.on({ provider: "openai", modelId: "gpt-6.2-sol" })).toBe(false);
  await say(await chat());
  expect(await host()).toBe(0);
  expect(await all()).toBeGreaterThan(0);
});
