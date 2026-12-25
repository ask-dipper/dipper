// The pictures of MCP servers, as the page gets them.
import { openMcpServers } from "@dipper/core";
import { afterEach, expect, it, spyOn } from "bun:test";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { call, fakeSignIn } from "../test/sign-in-harness.ts";
import { memoryOnly } from "./usage.ts";

afterEach(closeServers);

async function served(email: string | undefined) {
  const config = testConfig();
  const mcp = openMcpServers(config, memoryOnly().keychain);
  const icon = spyOn(mcp, "icon").mockImplementation(async ({ id }) =>
    Promise.resolve(
      id === "gorgias"
        ? { mimeType: "image/svg+xml", bytes: new TextEncoder().encode("<svg/>") }
        : undefined,
    ),
  );
  const signIn = fakeSignIn({ emailOf: async () => Promise.resolve(email) });
  const { port } = await startTestServer({ mcp, signIn }, config);
  return { icon, get: async (id: string) => call(port, `/api/mcp/icons/${id}`) };
}

it("sends a picture that can run nothing, and 404 for a server without one", async () => {
  const { get, icon } = await served("sam@acme.com");
  const reply = await get("gorgias");
  expect(reply).toMatchObject({ status: 200, body: "<svg/>" });
  expect(reply.headers).toMatchObject({
    "content-type": "image/svg+xml",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "x-content-type-options": "nosniff",
  });
  expect(reply.headers["cache-control"]).toBe("private, max-age=3600");
  const none = await get("notion");
  // The next look may find one, so the browser doesn't keep this.
  expect([none.status, none.headers["cache-control"]]).toEqual([404, "no-store"]);
  // Only for servers in mcp.yaml, and those Dipper knows.
  expect((await get("elsewhere")).status).toBe(404);
  expect(icon).toHaveBeenCalledTimes(2);
});

it("sends none to someone who isn't signed in", async () => {
  const { get, icon } = await served(undefined);
  expect((await get("gorgias")).status).toBe(401);
  expect(icon).not.toHaveBeenCalled();
});
