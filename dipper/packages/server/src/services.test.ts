// What only a running web server can do reaches a command from everywhere this server answers one:
// the web app, a CLI on this machine, a CLI signed in from another, /mcp, and the chat.
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  contextFor,
  fixtureRepo,
  memoryStores,
  openMcpServers,
  runCommand,
  signOperatorToken,
  type TokenStore,
} from "@dipper/core";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { loginCli } from "../test/device-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import {
  behindProxy,
  call,
  closeServers as closeSignIns,
  signInAs,
  start,
} from "../test/sign-in-harness.ts";
import { chatAgentOptions } from "./chat-agent.ts";
import { servicesFor } from "./services.ts";
import { listedIn } from "./sign-in.ts";
import { openPasses } from "./timers.ts";

afterEach(async () => {
  await closeServers();
  closeSignIns();
});

it("offers a read-only Home without a database even while the server has temporary stores", async () => {
  const config = { ...testConfig(), repoDir: await fixtureRepo() };
  const stores = memoryStores(() => undefined);
  const services = servicesFor(
    {},
    {
      stores,
      mcp: openMcpServers(config, stores.keychain),
      agent: async () => Promise.resolve({}),
    },
  );
  const context = await contextFor(config, "maya@acme.com", { name: "chat" }, await services());
  const home = { ...context, homeMetrics: [] };
  expect(await runCommand("home.layout.get", {}, home)).toMatchObject({
    ok: true,
    result: { canSave: false, canSetStarter: false },
  });
  expect(
    await runCommand("home.layout.edit", { version: 0, changes: [{ op: "tidy" }] }, home),
  ).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(await runCommand("pin.list", {}, home)).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  expect(await runCommand("home.set", { metrics: null }, home)).toMatchObject({
    ok: false,
    error: { code: "not_set_up" },
  });
  // Without a database there are no pins or alerts to keep, so neither is a step.
  expect(await runCommand("home.steps.get", {}, home)).not.toHaveProperty(
    "result.list.steps",
    expect.arrayContaining([expect.objectContaining({ id: "pin" })]),
  );
  await stores.close();
});

it("logs a note it couldn't check once a request, with nothing about the note", async () => {
  const config = { ...testConfig(), repoDir: await fixtureRepo() };
  const stores = memoryStores(() => undefined);
  const services = servicesFor(
    {},
    {
      stores,
      mcp: openMcpServers(config, stores.keychain),
      agent: async () => Promise.resolve({}),
    },
  );
  const context = await contextFor(config, "maya@acme.com", { name: "chat" }, await services());
  const lines: string[] = [];
  const written = vi.spyOn(process.stderr, "write").mockImplementation((line) => {
    lines.push(String(line));
    return true;
  });
  context.reportNoteAccess?.();
  context.reportNoteAccess?.();
  written.mockRestore();
  const logged: unknown[] = lines.map((line): unknown => JSON.parse(line));
  const time: unknown = expect.any(String);
  expect(logged).toEqual([{ time, level: "warn", event: "note_access_unchecked" }]);
  await stores.close();
});

it("never lets chat on a picker stack rename the picked account", async () => {
  const config = testConfig();
  const { signIn } = await start();
  const stores = memoryStores(() => undefined, { testAudit: true });
  const { contextOf } = chatAgentOptions(config, stores, async () =>
    Promise.resolve({ accounts: signIn.accounts, stores }),
  );
  const context = await contextOf("sam@acme.com");
  expect(await runCommand("person.name.set", { name: "Someone else" }, context)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
});

const ORIGIN = "https://acme.askdipper.com";
/** An admin and a developer, so every surface offers the commands below. */
const ADMIN = "dev@acme.com";

const SURFACES = ["web", "cli here", "cli signed in", "mcp", "chat"] as const;
type From = (typeof SURFACES)[number];

/** A hosted server whose agent, invites and token store record what commands ask of them. */
async function serve() {
  const repoDir = await fixtureRepo();
  const secret = randomUUID();
  const auth = { secret, databaseUrl: "postgres://localhost/test" };
  const config = testConfig({ publicUrl: ORIGIN, repoDir, auth });
  const started = await start({ secret, baseUrl: ORIGIN, isListed: listedIn(repoDir) });
  const send = vi.fn(async () => Promise.resolve(true));
  const revokeAll = vi.fn<TokenStore["revokeAll"]>(async () => Promise.resolve(1));
  const signIn = {
    ...started.signIn,
    invites: { ...started.signIn.invites, send },
    tokens: { ...started.signIn.tokens, revokeAll },
  };
  const startRoutine = vi.fn(async () =>
    Promise.resolve({
      outcome: "failed" as const,
      conversation: null,
      error: "The test runs none.",
      fatal: false,
    }),
  );
  const routineRunner = {
    createConversation: async () => Promise.resolve("c1"),
    hasConversation: async () => Promise.resolve(true),
    off: async () => Promise.resolve(undefined),
    start: startRoutine,
    look: async () => Promise.resolve(undefined),
    turnEnds: async () => Promise.resolve(),
  };
  const running: { agent?: { routineRunner: typeof routineRunner } } = {};
  const stores = memoryStores(() => undefined, { testAudit: true });
  const agent = async () => Promise.resolve(running.agent ?? {});
  const services = servicesFor(config, {
    stores,
    mcp: openMcpServers(config, stores.keychain),
    signIn,
    agent,
    schedule: openPasses(config, stores, agent),
  });
  const { contextOf } = chatAgentOptions(config, stores, services);
  // As in main.ts, the agent opens after the services it is opened with.
  running.agent = { routineRunner };
  const { port } = await startTestServer({ signIn, services }, config);
  behindProxy(port, ORIGIN);
  const site = { ...started, port };
  const cookie = await signInAs(site, ADMIN);
  const cli = { authorization: `Bearer ${await loginCli(site, cookie)}`, origin: "" };

  const http = async (name: string, input: object, headers: Record<string, string>) =>
    (await call(port, `/api/commands/${name}`, input, headers)).body;
  const mcp = async (name: string, input: object) => {
    const reads = ["access.list", "schedule.status"].includes(name);
    const tool = reads ? "run_read_command" : "run_write_command";
    const params = { name: tool, arguments: { command: name, input } };
    const body = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
    const accept = "application/json, text/event-stream";
    // The answer is JSON text inside JSON, so take one level of escaping off.
    return (await call(port, "/mcp", body, { ...cli, accept })).body.replaceAll('\\"', '"');
  };
  const run = async (from: From, name: string, input: object): Promise<string> => {
    switch (from) {
      case "web":
        return http(name, input, { cookie });
      case "cli here": {
        const operator = signOperatorToken(secret, ADMIN);
        return http(name, input, { authorization: `Bearer ${operator}`, origin: "" });
      }
      case "cli signed in":
        return http(name, input, cli);
      case "mcp":
        return mcp(name, input);
      case "chat":
        return JSON.stringify(await runCommand(name, input, await contextOf(ADMIN)));
    }
  };
  return { run, send, revokeAll, startRoutine, repoDir };
}

describe.each(SURFACES)("from %s", (from) => {
  it("says who has signed in, sends invites, ends a removed person's sign-ins, and runs a routine", async () => {
    const { run, send, revokeAll, startRoutine, repoDir } = await serve();
    const listed = await run(from, "access.list", {});
    expect(listed).toContain('"invites":true');
    expect(listed).toMatch(/"email":"dev@acme.com"[^}]*"signedIn":true/u);
    await run(from, "access.person.invite", { email: "sam@acme.com" });
    expect(send).toHaveBeenCalledWith({ to: "sam@acme.com", from: ADMIN });

    const file = join(repoDir, "access.yaml");
    const before = await readFile(file, "utf8");
    await run(from, "access.edit", { ops: [{ op: "person.remove", email: "sam@acme.com" }] });
    expect(revokeAll).toHaveBeenCalledWith("sam@acme.com");
    await writeFile(file, before);

    const made = await run(from, "routine.create", {
      name: "Morning",
      prompt: "Say good morning.",
      schedule: "0 9 * * *",
    });
    const id = /"id":"([^"]+)"/u.exec(made)?.[1];
    await run(from, "routine.run", { id });
    expect(startRoutine).toHaveBeenCalledTimes(1);
  });

  it("makes a scheduled pass with the server's agent, and says when it ran", async () => {
    const { run } = await serve();
    // This process has the agent routines need, which a CLI on its own doesn't.
    expect(await run(from, "schedule.run", { pass: "routines" })).toContain('"pass":"routines"');
    const status = await run(from, "schedule.status", {});
    expect(status).toMatch(/"pass":"routines"[^}]*"lastEndedAt":"2/u);
    expect(status).toMatch(/"aiModel":true/u);
  });
});
