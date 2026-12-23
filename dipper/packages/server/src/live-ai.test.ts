// The server while an admin sets up its AI (concept/models-and-usage.md#providers-and-keys): chat,
// routines and summaries turn on with the model they choose, with no restart.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelNotReady, openAgent } from "@dipper/agent";
import { fixtureRepo, openSchedule } from "@dipper/core";
import { afterEach, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { portsOf } from "./agent-ports.ts";
import { scheduleServices } from "./timers.ts";
import { memoryOnly } from "./usage.ts";

afterEach(closeServers);

const AS = "?as=maya@acme.com";

/** A provider on this machine that nothing answers at, with or without the need of a key. */
const settings = (keyless: boolean) => `
models: { primary: mine/large, fast: mine/large }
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
  const passes = openSchedule(
    config,
    memoryOnly(),
    scheduleServices(config, portsOf(agent), undefined),
  );
  /** Which of the passes that need an AI model are waiting for one. */
  const waiting = async () =>
    (await passes.status()).passes
      .filter(({ unavailable }) => unavailable?.includes("no AI model") === true)
      .map(({ pass }) => pass);
  return {
    agent,
    ask,
    passes,
    waiting,
    write: async (text: string) => writeFile(file, before + text),
  };
}

it("turns chat on when an admin chooses a model, and off when it is taken away", async () => {
  const { agent, ask, passes, waiting, write } = await start();
  const now = () => new Date();
  expect(await ask("/api/chat")).toMatchObject({ reply: { result: { available: false } } });
  expect(await ask("/api/chat/conversations")).toMatchObject({
    status: 503,
    reply: {
      error: {
        message:
          "Chat isn't set up. An admin can choose its AI model in Settings, under AI and API keys.",
      },
    },
  });
  expect(await portsOf(agent)()).toEqual({ aiCatalog: agent.aiCatalog });
  expect(await waiting()).toEqual(["routines", "summaries"]);
  // The timers run all the while, so there is nothing to restart.
  expect(await passes.onTimer("routines", { now })).toMatchObject({ acted: 0, errors: [] });

  await write(settings(true));
  expect(await ask("/api/chat")).toMatchObject({ reply: { result: { available: true } } });
  expect(await ask("/api/chat/conversations")).toMatchObject({ status: 200 });
  expect((await portsOf(agent)()).summaryWriter?.model).toBe("mine/large");
  expect(await waiting()).toEqual([]);

  await write("");
  expect(await ask("/api/chat")).toMatchObject({ reply: { result: { available: false } } });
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
