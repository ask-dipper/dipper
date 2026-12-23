// An admin sets up chat on a fresh workspace through the server's own routes, with the real agent
// and Anthropic's API faked at fetch (concept/models-and-usage.md#setting-up-chat).
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureRepo } from "@dipper/core";
import { afterEach, describe, expect, it } from "bun:test";
import { eventually } from "../../../scripts/test/eventually.ts";
import { restoreStubs, stubGlobal } from "../../../scripts/test/stubs.ts";
import { fakeAnthropic } from "../test/fake-anthropic.ts";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";
import { openChatHost, type ChatHost } from "./chat-host.ts";
import { memoryOnly } from "./usage.ts";

const GOOD = "made-up-good-key";
const NEXT = "made-up-next-key";
const BAD = "made-up-bad-key";
const MODEL = "anthropic/claude-sonnet-5-5";
const ADMIN = "maya@acme.com";
const VIEWER = "sam@acme.com";

const hosts: ChatHost[] = [];
const accepted = new Set<string>();

afterEach(async () => {
  await closeServers();
  await Promise.all(hosts.splice(0).map(async (host) => host.close()));
  restoreStubs();
});

const idIn = (text: string): string => /"id":"([^"]+)"/.exec(text)?.[1] ?? "";

/** Whoever sends the cookie `session=<email>` is signed in. */
const signIn = fakeSignIn({
  methods: ["email"],
  emailOf: async (headers) => Promise.resolve(/session=([^;]+)/.exec(headers.cookie ?? "")?.[1]),
});

async function fresh() {
  accepted.clear();
  accepted.add(GOOD);
  stubGlobal("fetch", fakeAnthropic(accepted, "Hello from the fake model."));
  const [repoDir, dataDir] = await Promise.all([
    fixtureRepo(),
    mkdtemp(join(tmpdir(), "dipper-chat-host-")),
  ]);
  return testConfig({ repoDir, dataDir });
}

async function serve(config: Awaited<ReturnType<typeof fresh>>) {
  const stores = memoryOnly();
  const chat = await openChatHost(config, { stores });
  hosts.push(chat);
  const { port, server } = await startTestServer({ chat, stores, signIn }, config);
  const request = async (email: string, path: string, body?: unknown) => {
    const headers = { cookie: `session=${email}`, origin: `http://127.0.0.1:${String(port)}` };
    const reply = await call(port, path, { body, headers });
    const parsed: unknown = JSON.parse(reply.body);
    return { status: reply.status, text: reply.body, body: parsed };
  };
  const run = async (email: string, name: string, input: unknown = {}) =>
    request(email, `/api/commands/${name}`, input);
  const connect = async (key: string) => {
    await run(ADMIN, "ai.key.set", { provider: "anthropic", key });
    return run(ADMIN, "ai.set", { enabled: true, model: MODEL });
  };
  const connections = async () =>
    new Promise<number>((resolve) => {
      server.getConnections((_error, count) => {
        resolve(count);
      });
    });
  return { chat, port, connections, request, run, connect };
}

type Site = Awaited<ReturnType<typeof serve>>;

/** Asks in a new conversation and waits for the answer. */
async function ask({ request }: Site, email: string): Promise<string> {
  const created = await request(email, "/api/chat/conversations", {});
  const id = idIn(created.text);
  await request(email, `/api/chat/conversations/${id}/messages`, { text: "Hi", requestId: "r1" });
  let shown = "";
  await eventually(
    async () => {
      shown = (await request(email, `/api/chat/conversations/${id}`)).text;
      expect(shown).toMatch(/"type":"(agent|error)"/);
    },
    { timeout: 4000 },
  );
  return shown;
}

describe("setting up chat", () => {
  it("goes from nothing to a first conversation, with no restart", async () => {
    const config = await fresh();
    const site = await serve(config);
    const status = async (email: string) => site.request(email, "/api/chat");
    expect((await status(VIEWER)).body).toMatchObject({
      result: { available: false, reason: "not_set_up" },
    });
    expect((await status("")).text).not.toContain("reason");

    expect((await site.run(VIEWER, "ai.get")).body).toMatchObject({ error: { code: "forbidden" } });
    const refused = await site.run(VIEWER, "ai.key.set", { provider: "anthropic", key: GOOD });
    expect(refused.body).toMatchObject({ error: { code: "forbidden" } });

    // A key the provider refuses. Its reply quotes the key, which goes no further.
    await site.run(ADMIN, "ai.key.set", { provider: "anthropic", key: BAD });
    const failed = await site.run(ADMIN, "ai.test", { model: MODEL });
    expect(failed.body).toMatchObject({ result: { ok: false, problem: "key_refused" } });
    expect(failed.text).not.toContain(BAD);

    await site.run(ADMIN, "ai.key.set", { provider: "anthropic", key: GOOD });
    const tested = await site.run(ADMIN, "ai.test", { model: MODEL });
    expect(tested.body).toMatchObject({ result: { ok: true } });
    expect(tested.text).toMatch(/"costUsd":0\.0000/);

    const on = await site.run(ADMIN, "ai.set", { enabled: true, model: MODEL });
    expect(on.body).toMatchObject({ result: { on: true, managedBy: "workspace", model: MODEL } });
    expect(on.text).not.toContain(GOOD);
    expect((await status(VIEWER)).body).toMatchObject({ result: { available: true } });
    expect(await ask(site, VIEWER)).toContain("Hello from the fake model.");
    expect(await readFile(join(config.repoDir, "dipper.config.yaml"), "utf8")).not.toContain(GOOD);
  }, 15_000);

  it("never shows a key the provider quotes while refusing a question", async () => {
    const site = await serve(await fresh());
    await site.connect(BAD);
    const created = await site.request(VIEWER, "/api/chat/conversations", {});
    const conversation = `/api/chat/conversations/${idIn(created.text)}`;
    const headers = { cookie: `session=${VIEWER}` };
    const watching = call(site.port, `${conversation}/events`, { headers });
    await site.request(VIEWER, `${conversation}/messages`, { text: "Hi", requestId: "r1" });
    await eventually(
      async () => {
        expect(await site.chat.now()?.agent.idle(VIEWER, idIn(created.text))).toBeUndefined();
      },
      { timeout: 4000 },
    );
    await site.run(ADMIN, "ai.set", { enabled: false });
    const { body } = await watching;
    expect(body).toContain("invalid x-api-key: [key]");
    expect(body).not.toContain(BAD);
  }, 15_000);

  it("keeps the setup and conversations across a restart", async () => {
    const config = await fresh();
    const before = await serve(config);
    await before.connect(GOOD);
    await ask(before, VIEWER);
    await closeServers();
    await before.chat.close();

    const after = await serve(config);
    expect((await after.request(VIEWER, "/api/chat")).body).toMatchObject({
      result: { available: true },
    });
    expect((await after.request(VIEWER, "/api/chat/conversations")).text).toContain('"id"');
    expect(await ask(after, VIEWER)).toContain("Hello from the fake model.");
  }, 15_000);

  it("uses a replaced key at once, and stops when the key is removed or chat is turned off", async () => {
    const site = await serve(await fresh());
    await site.connect(GOOD);
    const opened = site.chat.now();
    accepted.delete(GOOD);
    accepted.add(NEXT);
    await site.run(ADMIN, "ai.key.set", { provider: "anthropic", key: NEXT });
    // The same agent, so runs under way keep going.
    expect(site.chat.now()).toBe(opened);
    expect(await ask(site, VIEWER)).toContain("Hello from the fake model.");

    await site.run(ADMIN, "ai.key.remove", { provider: "anthropic" });
    expect(opened?.closing.aborted).toBe(true);
    expect((await site.request(VIEWER, "/api/chat")).body).toMatchObject({
      result: { reason: "no_key" },
    });
    expect((await site.request(VIEWER, "/api/chat/conversations")).status).toBe(503);

    await site.connect(NEXT);
    const created = await site.request(VIEWER, "/api/chat/conversations", {});
    const id = idIn(created.text);
    const headers = { cookie: `session=${VIEWER}` };
    const watching = call(site.port, `/api/chat/conversations/${id}/events`, { headers });
    await eventually(async () => {
      expect(await site.connections()).toBeGreaterThan(0);
    });
    await site.run(ADMIN, "ai.set", { enabled: false });
    // An open page's event stream ends, so it asks for the status again.
    expect((await watching).status).toBe(200);
    expect((await site.request(VIEWER, "/api/chat")).body).toMatchObject({
      result: { available: false, reason: "off" },
    });
  }, 15_000);
});
