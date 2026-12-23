// AI use on the host's keys (concept/models-and-usage.md#caps): what their limit stops, what it
// leaves alone, and that a run counts as theirs whenever any of its requests really used their key.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  aiHostOf,
  aiKeysOf,
  aiNetworkOf,
  contextFor,
  fixtureRepo,
  hostLimitUsd,
  limitMessage,
  memoryLedger,
  readClientConfig,
  type Config,
  type Routine,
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
  const keys = aiKeysOf(config, { serverKey: () => HOSTS });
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
  const agent = await startAgent({
    storage,
    models: live.models,
    live: options.asked === undefined ? live : routed(live, options.asked),
    ...live.now(),
    contextOf: async (email) => ({ ...(await contextFor(config, email, { name: "chat" })), now }),
    clientOf: async () => readClientConfig(repoDir),
    ledger,
    hostLimitUsd: hostLimitUsd(aiHostOf(config)),
    onAlert: (alert) => alerts.push(alert),
    onError: () => undefined,
    now,
  });
  onTestFinished(async () => agent.close());
  const ownKey = async (provider = "openai", address = OPENAI) =>
    keys.save({ provider, address, key: OWN, setBy: "maya@acme.com", setAt: now() });
  return {
    agent,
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
    const routine: Routine = {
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
      lastRun: null,
      spendUsd: 0,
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
    const failing: UsageLedger = {
      ...memoryLedger(),
      lasts: true,
      book: async () => Promise.reject(new Error("The database is away.")),
    };
    const first = await hosted({
      storage: await openNodeSqliteStorage(file),
      ledger: failing,
      dataDir: folder,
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
