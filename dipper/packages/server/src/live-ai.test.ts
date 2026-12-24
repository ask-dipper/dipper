// The server while an admin sets up its AI (concept/models-and-usage.md#providers-and-keys): chat,
// routines and summaries turn on with the model they choose, with no restart.
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelNotReady, openAgent } from "@dipper/agent";
import { CHAT_OFF, fixtureRepo } from "@dipper/core";
import { afterEach, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { portsOf, whileOn } from "./agent-ports.ts";

afterEach(closeServers);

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
  return { agent, ask, write: async (text: string) => writeFile(file, before + text) };
}

it("turns chat on when an admin chooses a model, and off when it is taken away", async () => {
  const { agent, ask, write } = await start();
  let passes = 0;
  const pass = whileOn(agent, async () => Promise.resolve((passes += 1)));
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
  expect(await pass()).toBe(0);

  await write(settings(true));
  expect(await ask("/api/chat")).toMatchObject({ reply: { result: { available: true } } });
  expect(await ask("/api/chat/conversations")).toMatchObject({ status: 200 });
  expect((await portsOf(agent)()).summaryWriter?.model).toBe("mine/large");
  expect(await pass()).toBe(1);

  await write("");
  expect(await ask("/api/chat")).toMatchObject(unset);
});

it("stops everything new while an admin has chat off, and keeps the conversations", async () => {
  const { agent, ask, write } = await start();
  let passes = 0;
  const pass = whileOn(agent, async () => Promise.resolve((passes += 1)));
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
  expect(await pass()).toBe(0);

  await write(settings(true));
  expect(await ask("/api/chat/conversations")).toEqual(before);
  expect(await pass()).toBe(1);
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
