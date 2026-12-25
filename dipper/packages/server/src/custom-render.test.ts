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

it("sends a component's frame compressed, under its own policy, on a page that frames only this server", async () => {
  const { port } = await startTestServer();
  const path = "/api/app-components/component-lab/goal/frame?as=maya@acme.com";
  const ask = async (coding: string) =>
    call(port, path, { headers: { "accept-encoding": coding } });
  const { status, headers, body } = await ask("identity");
  expect([status, headers["content-encoding"]]).toEqual([200, undefined]);
  expect(headers["connection-allowlist"]).toBe("()");
  const policy = String(headers["content-security-policy"]);
  const [, hash = "none"] = /script-src '(sha256-[^']+)'/u.exec(policy) ?? [];
  expect(body).toContain(`script-src '${hash}'`);
  expect(policy).toContain("sandbox allow-scripts");
  for (const coding of ["br", "gzip"]) {
    const sent = await ask(coding);
    expect(sent.headers).toMatchObject({ "content-encoding": coding, vary: "Accept-Encoding" });
    expect(Number(sent.headers["content-length"])).toBeLessThan(body.length / 2);
  }
  // A browser that has the page gets no copy of it, and only while the person may open the app.
  const etag = String(headers["etag"]);
  expect(headers["cache-control"]).toBe("private, no-cache");
  const kept = await call(port, path, { headers: { "if-none-match": etag } });
  expect([kept.status, kept.body]).toEqual([304, ""]);
  expect(kept.headers["content-security-policy"]).toBe(policy);
  const gone = path.replace("/goal/", "/not-there/");
  const lost = await call(port, gone, { headers: { "if-none-match": etag } });
  expect(lost.status).toBe(400);
  expect(lost.headers["cache-control"]).toBe("no-store");
  // The developer's server sends pages with this default, and a frame can open what it allows.
  const other = await call(port, "/api/session");
  expect(other.headers["content-security-policy"]).toBe("frame-ancestors 'none'; frame-src 'self'");
}, 30_000);
