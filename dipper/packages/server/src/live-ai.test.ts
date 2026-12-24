// The server while an admin sets up its AI (concept/models-and-usage.md#providers-and-keys): chat,
// routines and summaries turn on with the model they choose, with no restart.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelNotReady, openAgent } from "@dipper/agent";
import { CHAT_OFF, fixtureRepo, type Routine } from "@dipper/core";
import { afterEach, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { portsOf } from "./agent-ports.ts";
import { openPasses } from "./timers.ts";
import { memoryOnly } from "./usage.ts";

afterEach(closeServers);

const turn = { now: () => new Date() };

/** A routine whose time has passed. */
const DUE: Omit<Routine, "lastRun" | "spendUsd"> = {
  id: "due",
  owner: "maya@acme.com",
  name: "Morning numbers",
  prompt: "Summarize orders.",
  schedule: "0 * * * *",
  runAt: null,
  skill: null,
  skillInputs: {},
  delivery: "always",
  kind: "recurring",
  conversation: null,
  state: "active",
  pausedReason: null,
  grants: [],
  createdAt: new Date(Date.now() - 7_200_000).toISOString(),
  updatedAt: new Date(Date.now() - 7_200_000).toISOString(),
};

const AS = "?as=maya@acme.com";

/** A provider on this machine that nothing answers at, with or without the need of a key. */
const settings = (keyless: boolean, more = "") => `
models: { primary: mine/large, fast: mine/large${more} }
ai_providers:
  mine:
    api: openai-completions
    base_url: http://127.0.0.1:1/v1
    keyless: ${String(keyless)}
    models: [{ id: large, price: { input: 2, output: 10 } }]
`;

async function start() {
  const dir = await fixtureRepo();
  const file = join(dir, "dipper.config.yaml");
  const before = await readFile(file, "utf8");
  const config = testConfig({
    repoDir: dir,
    dataDir: await mkdtemp(join(tmpdir(), "dipper-live-ai-")),
    aiLocal: true,
  });
  const agent = await openAgent(config);
  const { port } = await startTestServer({ agent }, config);
  const ask = async (path: string, body?: unknown) => {
    const { status, body: text } = await call(port, `${path}${AS}`, { body });
    const reply: unknown = JSON.parse(text);
    return { status, reply };
  };
  const stores = memoryOnly();
  const passes = openPasses(config, stores, portsOf(agent));
  /** Which of the passes that need an AI model are waiting for one. */
  const waiting = async () =>
    (await passes.status()).passes
      .filter(({ unavailable }) => unavailable?.includes("no AI model") === true)
      .map(({ pass }) => pass);
  return {
    agent,
    ask,
    passes,
    stores,
    waiting,
    write: async (text: string) => writeFile(file, before + text),
  };
}

it("turns chat on when an admin chooses a model, and off when it is taken away", async () => {
  const { agent, ask, passes, waiting, write } = await start();
  const unset = { reply: { result: { available: false, reason: "not_set_up" } } };
  expect(await ask("/api/chat")).toMatchObject(unset);
  expect(await ask("/api/chat/conversations")).toMatchObject({
    status: 503,
    reply: {
      error: {
        code: "not_set_up",
        message:
          "Chat isn't set up. An admin can choose its AI model in Settings, under AI and API keys.",
      },
    },
  });
  expect(await portsOf(agent)()).toEqual({ aiCatalog: agent.aiCatalog, conversations: agent });
  expect(await waiting()).toEqual(["routines", "summaries"]);
  // The timers run all the while, so there is nothing to restart.
  expect(await passes.onTimer("routines", turn)).toMatchObject({ acted: 0, errors: [] });

  await write(settings(true));
  expect(await ask("/api/chat")).toMatchObject({ reply: { result: { available: true } } });
  expect(await ask("/api/chat/conversations")).toMatchObject({ status: 200 });
  expect((await portsOf(agent)()).summaryWriter?.model).toBe("mine/large");
  expect(await waiting()).toEqual([]);

  await write("");
  expect(await ask("/api/chat")).toMatchObject(unset);
});

it("stops everything new while an admin has chat off, and keeps the conversations", async () => {
  const { agent, ask, passes, stores, write } = await start();
  await write(settings(true));
  await ask("/api/chat/conversations", {});
  const before = await ask("/api/chat/conversations");
  expect(before).toMatchObject({ status: 200, reply: { result: [{ id: "2" }] } });

  await write(settings(true, ", enabled: false"));
  expect(await ask("/api/chat")).toMatchObject({
    reply: { result: { available: false, reason: "off" } },
  });
  const refused = {
    status: 503,
    reply: { error: { code: "not_set_up", message: CHAT_OFF.off } },
  };
  expect(await ask("/api/commands/conversation.options", {})).toMatchObject({
    reply: { result: { available: false, reason: "off" } },
  });
  expect(await ask("/api/commands/conversation.create", {})).toMatchObject({
    reply: refused.reply,
  });
  expect(await ask("/api/chat/conversations", {})).toMatchObject(refused);
  expect(await ask("/api/chat/conversations/2/messages", { text: "Hello" })).toMatchObject(refused);
  const answers = { questionsId: "q", answers: [{ question: 0, picked: ["Allow"] }] };
  expect(await ask("/api/chat/conversations/2/answers", answers)).toMatchObject(refused);
  // An answer under way finishes, so the person can still read it, rate it, and stop it.
  const rating = await ask("/api/chat/conversations/2/feedback/0", { rating: "up" });
  expect(rating).toMatchObject({
    status: 400,
    reply: { error: { message: "The conversation has no such answer." } },
  });
  expect(await ask("/api/chat/conversations/2")).toMatchObject({ status: 200 });
  expect(await ask("/api/chat/conversations/2/read", {})).toMatchObject({ status: 200 });
  expect(await ask("/api/chat/conversations/2/abort", {})).toMatchObject({ status: 200 });
  expect(await portsOf(agent)()).toEqual({ aiCatalog: agent.aiCatalog, conversations: agent });

  // The timers go on, and a routine that is due stays due, with no run recorded.
  await stores.routines.create(DUE);
  for (const pass of ["routines", "summaries"] as const) {
    expect(await passes.onTimer(pass, turn)).toEqual({ pass, acted: 0, errors: [] });
    expect(await rejectionOf(passes.run(pass))).toMatchObject({ message: CHAT_OFF.off });
    const status = (await passes.status()).passes.find((each) => each.pass === pass);
    expect(status).toMatchObject({ unavailable: CHAT_OFF.off, late: false, next: null });
  }
  expect(await passes.onTimer("retention", turn)).toMatchObject({ pass: "retention" });
  expect(await stores.routines.runs(DUE.id, { limit: 10 })).toEqual([]);

  await write(settings(true));
  expect(await ask("/api/chat/conversations")).toEqual(before);
  expect(await passes.onTimer("routines", turn)).toMatchObject({ acted: 1 });
});

it("says what to do when the model's provider has no key", async () => {
  const { ask, write } = await start();
  await write(settings(false));
  expect(await ask("/api/chat/conversations", {})).toMatchObject({ status: 200 });
  const { reply } = await ask("/api/chat/conversations");
  expect(reply).toMatchObject({ result: [{ id: "2" }] });
  expect(await ask("/api/chat/conversations/2/messages", { text: "Hello" })).toMatchObject({
    status: 503,
    reply: { error: { message: new ModelNotReady().message } },
  });
});
