// The surface a call's credential puts it on: what a CLI may do never comes from what it says.
import { afterEach, describe, expect, it, onTestFinished } from "bun:test";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { memoryAudit, memoryStores, startFakeCube, type UsageEvent } from "@dipper/core";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";
import { surfaceOf } from "./commands.ts";

afterEach(closeServers);

const email = "sam@acme.com";
const said = { cli: true, signsIn: true };
const silent = { cli: false, signsIn: true };

describe("surfaceOf", () => {
  it("takes a CLI's reach from its credential, with or without the CLI's header", () => {
    for (const from of [said, silent]) {
      expect(surfaceOf({ via: "signin", email, scope: "read" }, from)).toEqual({
        name: "cli",
        via: "signin",
        scope: "read",
      });
      expect(surfaceOf({ via: "operator", email }, from)).toEqual({
        name: "cli",
        via: "operator",
        scope: "write",
      });
    }
  });

  it("keeps a personal token to reading, and a browser's session on the web", () => {
    expect(surfaceOf({ via: "token", email }, said)).toEqual({
      name: "cli",
      via: "token",
      scope: "read",
    });
    expect(surfaceOf({ via: "token", email }, silent)).toEqual({ name: "web", via: "token" });
    expect(surfaceOf({ via: "session", email }, said)).toEqual({ name: "web", via: "session" });
  });

  it("lets the CLI pick a person only where nobody signs in", () => {
    const picked = { via: "picker", email } as const;
    expect(surfaceOf(picked, said)).toEqual({ name: "web", via: "picker" });
    expect(surfaceOf(picked, { cli: true, signsIn: false })).toEqual({
      name: "cli",
      via: "operator",
      scope: "write",
    });
    expect(surfaceOf(picked, { cli: false, signsIn: false })).toEqual({
      name: "web",
      via: "picker",
    });
  });
});

it("takes who started a run from the credential, never from what the request says", async () => {
  const stores = memoryStores(() => undefined, { testAudit: true });
  const events: UsageEvent[] = [];
  const usage = { ...stores.usage, record: (event: UsageEvent) => void events.push(event) };
  const signIn = fakeSignIn({
    emailOf: async (headers) => Promise.resolve(headers.cookie === "session" ? email : undefined),
    tokenEmailOf: async (header) =>
      Promise.resolve(header === "Bearer personal" ? email : undefined),
  });
  const { port, origin } = await startTestServer({ signIn, stores: { ...stores, usage } });
  const claim = { trigger: "human", executor: "caller", initiator: email };
  const send = async (headers: Record<string, string>, body: object) =>
    call(port, "/api/commands/analysis.run", { body, headers: { origin, ...headers } });
  const app = "refund-check";
  await send({ cookie: "session" }, { app });
  await send({ authorization: "Bearer personal" }, { app });
  const claims = { "x-dipper-trigger": "human", "x-dipper-client": "web" };
  await send({ authorization: "Bearer personal", ...claims }, { app, ...claim, activity: claim });
  await send({ authorization: "Bearer personal", "x-dipper-client": "cli" }, { app, ...claim });
  expect(events.map(({ activity }) => [activity?.trigger, activity?.initiator])).toEqual([
    ["human", email],
    ["unknown", null],
    ["unknown", null],
    ["unknown", null],
  ]);
});

it("offers the chat's own commands to the CLI's calls, and not to the page's", async () => {
  const { port } = await startTestServer();
  const describeIt = async (headers: Record<string, string>) =>
    call(port, "/api/commands/command.describe?as=dev@acme.com", {
      body: { name: "feedback.file" },
      headers,
    });
  expect((await describeIt({ "x-dipper-client": "cli" })).body).toContain('"ok":true');
  expect((await describeIt({})).body).toContain('"ok":false');
});

it("takes a file a CLI sends as a command's input, past what a page may send elsewhere", async () => {
  const { port } = await startTestServer();
  const send = async (path: string) =>
    call(port, `${path}?as=dev@acme.com`, { body: { text: "x".repeat(2 * 1024 * 1024) } });
  expect((await send("/api/commands/theme.get")).body).toContain("invalid_input");
  expect((await send("/api/downloads/dataset")).status).toBe(413);
});

it("keeps a CSV export authorized until the browser disconnects between pages", async () => {
  const audit = memoryAudit();
  const finished = Promise.withResolvers<undefined>();
  const stores = memoryStores(() => undefined);
  onTestFinished(stores.close);
  const first = {
    "sales.sales_channel": "web",
    "sales.net_revenue": "45",
    "sales.refunds": "3",
  };
  // Hold the second page so the reply cannot finish before the browser leaves.
  let sent = false;
  const cube = await startFakeCube({
    load: (_query, response) => {
      if (sent) {
        return;
      }
      sent = true;
      const amount = { type: "number", title: "Amount" };
      const annotation = {
        measures: { "sales.net_revenue": amount, "sales.refunds": amount },
        dimensions: { "sales.sales_channel": { type: "string", title: "Channel" } },
        timeDimensions: {},
      };
      response.writeHead(200, { "content-type": "application/json" });
      const data = Array.from({ length: 50_000 }, () => first);
      response.end(JSON.stringify({ data, total: data.length + 1, annotation }));
    },
  });
  onTestFinished(() => {
    cube.close();
  });
  cube.members.set("everyone", [
    { name: "sales.sales_channel", kind: "dimension" },
    { name: "sales.happened_at", kind: "dimension", type: "time" },
    { name: "sales.net_revenue", kind: "measure" },
    { name: "sales.refunds", kind: "measure" },
  ]);
  const { origin } = await startTestServer(
    {
      stores: {
        ...stores,
        audit: {
          ...audit,
          finish: async (...args) => {
            await audit.finish(...args);
            finished.resolve(undefined);
          },
        },
      },
    },
    testConfig({ cube: cube.cube }),
  );
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const url = `${origin}/api/downloads/dataset?as=${email}`;
    const headers = { "content-type": "application/json", "accept-encoding": "identity" };
    const request = httpRequest(url, { method: "POST", headers }, resolve);
    request.on("error", reject);
    request.end(JSON.stringify({ app: "weekly-sales", dataset: "by_channel" }));
  });
  expect(response.headers["content-type"]).toContain("text/csv");
  expect(await audit.list({})).toMatchObject([
    { command: "export.dataset", outcome: "authorized" },
  ]);
  response.destroy();
  await finished.promise;
  expect(await audit.list({})).toMatchObject([{ command: "export.dataset", outcome: "aborted" }]);
});
