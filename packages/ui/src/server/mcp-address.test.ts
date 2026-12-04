// The address sign-in names as every app token's audience is one /mcp answers at, however the
// server's addresses are set.
import type { Config } from "@dipper/core";
import { afterEach, describe, expect, it } from "vitest";
import { call } from "../../test/server/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../../test/server/server-harness.ts";
import { fakeSignIn } from "../../test/server/sign-in-harness.ts";
import { mcpResource } from "./oauth.ts";
import { signInBaseUrl } from "./sign-in.ts";

afterEach(closeServers);

const TOOLS_LIST = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

/** Calls /mcp on the port with this Host, as an app signed in as Sam. */
async function listTools(port: number, host: string) {
  return call(port, "/mcp", {
    headers: { host, accept: "application/json, text/event-stream" },
    body: TOOLS_LIST,
  });
}

/** The Host an app sends to reach the token's audience, with port zero filled in. */
function hostOf(audience: string, port: number): string {
  const url = new URL(audience);
  if (url.port === "0") {
    url.port = String(port);
  }
  return url.host;
}

const SETUPS: readonly (readonly [string, Partial<Config>])[] = [
  ["this machine only", {}],
  ["DIPPER_WEB_URL only", { webUrl: "http://acme.dipper.example:0" }],
  ["both", { publicUrl: "https://dipper.example.ts.net" }],
];

describe("the audience of a token sign-in gives an app", () => {
  it.each(SETUPS)("is an address /mcp accepts, with %s set", async (_setup, changes) => {
    const config = testConfig(changes);
    const signIn = fakeSignIn({
      mcpPersonOf: async () =>
        Promise.resolve({ email: "sam@acme.com", scope: "read", via: "app" }),
    });
    const { port } = await startTestServer({ signIn }, config);
    const audience = mcpResource(signInBaseUrl(config) ?? "");
    expect((await listTools(port, hostOf(audience, port))).status).toBe(200);
    expect((await listTools(port, "evil.example")).status).toBe(403);
  });
});
