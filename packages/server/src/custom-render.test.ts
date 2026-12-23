import { RENDER_COOKIE, signRenderToken } from "@dipper/core";
import { afterEach, expect, it } from "bun:test";
import { call } from "../test/http-harness.ts";
import { closeServers, startTestServer, testConfig } from "../test/server-harness.ts";
import { fakeSignIn } from "../test/sign-in-harness.ts";

afterEach(closeServers);

it("limits custom app screenshot tokens to reads of their own app and frame", async () => {
  const secret = "a-secret-with-at-least-thirty-two-characters";
  const hosted = testConfig({
    publicUrl: "https://acme.dipper.example",
    auth: { secret, databaseUrl: "postgres://localhost/test" },
  });
  const { port } = await startTestServer({ signIn: fakeSignIn({ methods: ["email"] }) }, hosted);
  const token = signRenderToken(secret, {
    email: "maya@acme.com",
    scope: { kind: "app", app: "weekly-sales" },
  });
  const headers = { cookie: `${RENDER_COOKIE}=${token}` };
  const command = async (name: string, app: string) =>
    call(port, `/api/commands/${name}`, { method: "POST", body: { app }, headers });
  expect((await command("app.custom.dataset", "margins")).status).toBe(403);
  expect((await command("app.custom.pref.set", "weekly-sales")).status).toBe(403);
  const frame = await call(port, "/api/custom-apps/margins/frame?draft=1", { headers });
  expect(frame.status).toBe(403);
});

it("keeps every page's frames on Dipper's own address, so a custom app can't leave with data", async () => {
  const { port } = await startTestServer();
  const page = await call(port, "/apps/margins");
  expect(page.headers["content-security-policy"]).toContain("frame-src 'self'");
});
