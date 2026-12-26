// The page providers read to know Dipper (concept/mcp-servers.md#signing-in), and what someone who
// loses access leaves behind.
import { fixtureRepo, openMcpServers } from "@dipper/core";
import { afterEach, expect, it, spyOn } from "bun:test";
import { memoryOnly } from "./usage.ts";
import { startWithApp } from "../test/oauth-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import {
  behindProxy,
  call,
  closeServers as closeSignIns,
  fakeSignIn,
  signInAs,
  start,
} from "../test/sign-in-harness.ts";

const PUBLIC = "https://acme.askdipper.com";
const PAGE = "/connect/mcp-client.json";

afterEach(async () => {
  await closeServers();
  closeSignIns();
});

it("describes Dipper to anyone at the workspace's public address", async () => {
  const signIn = await startWithApp({ baseUrl: PUBLIC, google: true });
  const { port } = await startTestServer(
    { signIn: signIn.signIn },
    testConfig({ publicUrl: PUBLIC }),
  );
  behindProxy(port, PUBLIC);
  const reply = await call(port, PAGE);
  expect(reply.status).toBe(200);
  expect(JSON.parse(reply.body)).toMatchObject({
    client_id: `${PUBLIC}${PAGE}`,
    redirect_uris: [`${PUBLIC}/connect/mcp`],
    token_endpoint_auth_method: "none",
  });
});

it("forgets the MCP sign-ins of someone taken out of access.yaml by hand", async () => {
  const forgotten: string[] = [];
  const started = await start({
    forgetPerson: async (email) => {
      forgotten.push(email);
      return Promise.resolve();
    },
  });
  const cookie = await signInAs(started, "sam@acme.com");
  expect(await started.signIn.emailOf({ cookie })).toBe("sam@acme.com");
  expect(forgotten).toEqual([]);
  started.listed.delete("sam@acme.com");
  expect(await started.signIn.emailOf({ cookie })).toBeUndefined();
  expect(forgotten).toEqual(["sam@acme.com"]);
});

it("forgets the sign-ins and tokens of someone taken out over Dipper's own MCP server", async () => {
  const config = testConfig({ repoDir: await fixtureRepo() });
  const mcp = openMcpServers(config, memoryOnly().keychain);
  const forget = spyOn(mcp, "forgetPerson");
  const revoked: string[] = [];
  const { tokens, ...signIn } = fakeSignIn({ methods: ["email"] });
  const { port } = await startTestServer(
    {
      mcp,
      signIn: {
        ...signIn,
        tokens: {
          ...tokens,
          revokeAll: async (email) => {
            revoked.push(email);
            return Promise.resolve(1);
          },
        },
        mcpPersonOf: async () =>
          Promise.resolve({
            email: "dev@acme.com",
            scope: "write",
            via: "app",
            profile: "developer",
          }),
      },
    },
    config,
  );
  const input = { ops: [{ op: "person.remove", email: "sam@acme.com" }] };
  const params = { name: "run_write_command", arguments: { command: "access.edit", input } };
  const reply = await call(
    port,
    "/mcp",
    { jsonrpc: "2.0", id: 1, method: "tools/call", params },
    { accept: "application/json, text/event-stream", authorization: "Bearer a-token" },
  );
  expect(reply.body).not.toContain('"isError":true');
  expect(forget.mock.calls).toEqual([["sam@acme.com"]]);
  expect(revoked).toEqual(["sam@acme.com"]);
});
