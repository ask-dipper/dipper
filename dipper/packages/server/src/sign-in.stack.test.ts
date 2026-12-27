// Sign-in uses its own database on this run's Postgres.
import { createServer, type Server } from "node:http";
import { memoryAudit, readTestStack } from "@dipper/core";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { answerCode, codesFor, collect, loginCli, openRequest } from "../test/device-harness.ts";
import { call, portOf } from "../test/http-harness.ts";
import { clientFile, connect, field, refreshToken, revoke } from "../test/oauth-harness.ts";
import { behindProxy, cookiesOf, signInAs } from "../test/sign-in-harness.ts";
import { startSignIn, type SignIn } from "./sign-in.ts";

const ADMIN_URL = readTestStack().databaseUrl;
const DATABASE = "dipper_sign_in_test";

const admin = new Pool({ connectionString: ADMIN_URL });
const pools: Pool[] = [];
let server: Server | undefined;

beforeAll(async () => {
  await admin.query(`CREATE DATABASE ${DATABASE}`);
});

afterAll(async () => {
  server?.close();
  await Promise.all([...pools, admin].map(async (pool) => pool.end()));
});

function testPool(): Pool {
  const pool = new Pool({ connectionString: ADMIN_URL.replace(/\/dipper$/, `/${DATABASE}`) });
  pools.push(pool);
  return pool;
}

/** Starts sign-in over the test database, as each start of the web server does. */
async function start(
  sent: Map<string, string>,
  baseUrl = "http://127.0.0.1",
  audit = memoryAudit(),
): Promise<SignIn> {
  const pool = testPool();
  return startSignIn({
    secret: "a-test-secret-that-is-at-least-32-characters",
    baseUrl,
    fetchClientFile: clientFile,
    proxyHeader: "x-forwarded-for",
    database: pool,
    audit,
    sendLink: async (email, link) => {
      sent.set(email, link);
      return Promise.resolve();
    },
    isListed: async (email) => Promise.resolve(email === "sam@acme.com"),
  });
}

async function serve(signIn: SignIn): Promise<number> {
  server?.close();
  const http = createServer((request, response) => {
    void signIn.handler(request, response);
  });
  server = http;
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return portOf(http);
}

it("creates its tables, keeps sessions across a restart, and starts again over the same tables", async () => {
  const sent = new Map<string, string>();
  const port = await serve(await start(sent));
  await call(port, "/api/auth/sign-in/magic-link", { body: { email: "sam@acme.com" } });
  const link = new URL(sent.get("sam@acme.com") ?? "http://x");
  const pool = testPool();
  const pending = await pool.query<{ hidden: boolean }>(
    "SELECT strpos(identifier, $1) = 0 AS hidden FROM verification",
    [link.searchParams.get("token")],
  );
  expect(pending.rows).toEqual([{ hidden: true }]);
  const cookie = cookiesOf(await call(port, link.pathname + link.search));
  // An account row as an earlier release would have saved it.
  await pool.query(`INSERT INTO account
    (id, "accountId", "providerId", "userId", "accessToken", "refreshToken", "idToken", "createdAt", "updatedAt")
    SELECT 'test-account', 'google-subject', 'google', id, 'old', 'old', 'old', now(), now()
    FROM "user" WHERE email = 'sam@acme.com'`);

  const keys = (await call(port, "/api/auth/jwks")).body;

  const restarted = await start(new Map());
  expect(await restarted.emailOf({ cookie })).toBe("sam@acme.com");
  const saved = await pool.query<{ cleared: boolean }>(`SELECT
    "accessToken" IS NULL AND "refreshToken" IS NULL AND "idToken" IS NULL AS cleared
    FROM account WHERE "accountId" = 'google-subject'`);
  expect(saved.rows).toEqual([{ cleared: true }]);
  // An app's token stays good across a restart only if the keys that sign it do.
  const restartedPort = await serve(restarted);
  expect(JSON.parse((await call(restartedPort, "/api/auth/jwks")).body)).toEqual(JSON.parse(keys));
  expect(JSON.parse(keys)).toMatchObject({ keys: [expect.anything()] });
  await restarted.tokens.revokeAll("sam@acme.com");
  expect(await restarted.emailOf({ cookie })).toBeUndefined();
  const version = await pool.query<{ revoked: boolean }>(
    'SELECT "accessVersion" IS NOT NULL AS revoked FROM "user" WHERE email = $1',
    ["sam@acme.com"],
  );
  expect(version.rows).toEqual([{ revoked: true }]);
});

it("keeps a grant across restarts and rotation, then revokes both generations in Postgres", async () => {
  const baseUrl = "https://analytics.example.com";
  const sent = new Map<string, string>();
  const signIn = await start(sent, baseUrl);
  const site = { baseUrl, sent, port: await serve(signIn) };
  behindProxy(site.port, baseUrl);
  const first = await connect(site);
  const again = await start(sent, baseUrl);
  const restarted = { ...site, port: await serve(again) };
  behindProxy(restarted.port, baseUrl);
  const rotation = await refreshToken(restarted, first.refresh);
  expect(rotation.status).toBe(200);
  const tokens: unknown = JSON.parse(rotation.body);
  const second = field(tokens, "access_token");
  const refresh = field(tokens, "refresh_token");
  expect(refresh).not.toBe(first.refresh);
  for (const token of [first.token, second]) {
    expect(await again.mcpPersonOf(`Bearer ${token}`)).toMatchObject({ scope: "read" });
  }
  const other = await connect(restarted, {
    cookie: first.cookie,
    asked: "read write offline_access",
  });
  expect((await revoke(restarted, refresh)).status).toBe(200);
  for (const token of [first.token, second]) {
    expect(await again.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  }
  for (const denied of [first.refresh, refresh]) {
    expect((await refreshToken(restarted, denied)).status).toBe(400);
  }
  expect((await refreshToken(restarted, other.refresh)).status).toBe(200);
  expect(await again.mcpPersonOf(`Bearer ${other.token}`)).toMatchObject({ scope: "write" });
});

it("keeps personal tokens, which read as their owner and list with when they were last used", async () => {
  const sent = new Map<string, string>();
  const signIn = await start(sent);
  const port = await serve(signIn);
  await call(port, "/api/auth/sign-in/magic-link", { body: { email: "sam@acme.com" } });
  const link = new URL(sent.get("sam@acme.com") ?? "http://x");
  await call(port, link.pathname + link.search);

  const made = await signIn.tokens.create("sam@acme.com", "Script", 7);
  expect(await signIn.tokenEmailOf(`Bearer ${made.token}`)).toBe("sam@acme.com");
  const [listed] = await signIn.tokens.list("sam@acme.com");
  expect(listed?.id).toBe(made.id);
  expect(Date.parse(listed?.lastUsedAt ?? "")).toBeGreaterThanOrEqual(Date.parse(made.createdAt));
});

it("signs a CLI in over an earlier release's tables, and keeps what it may do across a restart", async () => {
  const baseUrl = "https://analytics.example.com";
  const sent = new Map<string, string>();
  await start(sent, baseUrl);
  await testPool().query(`DROP TABLE "deviceCode";
    ALTER TABLE session DROP COLUMN "cliScope", DROP COLUMN "cliMachine"`);

  const signIn = await start(sent, baseUrl);
  const site = { baseUrl, sent, port: await serve(signIn) };
  behindProxy(site.port, baseUrl);
  const cookie = await signInAs(site, "sam@acme.com");
  const reads = `Bearer ${await loginCli(site, cookie, { scope: "read", machine: "laptop" })}`;
  const writes = `Bearer ${await loginCli(site, cookie)}`;

  const restarted = await start(sent, baseUrl);
  expect(await restarted.cliPersonOf(reads)).toEqual({ email: "sam@acme.com", scope: "read" });
  expect(await restarted.cliPersonOf(writes)).toEqual({ email: "sam@acme.com", scope: "write" });
  await restarted.tokens.revokeAll("sam@acme.com");
  expect(await restarted.cliPersonOf(reads)).toBeUndefined();
  expect(await restarted.cliPersonOf(writes)).toBeUndefined();
});

it("records approvals from the rows Postgres saved, and allows nothing without a record", async () => {
  const baseUrl = "https://analytics.example.com";
  const sent = new Map<string, string>();
  const kept = memoryAudit();
  const signIn = await start(sent, baseUrl, kept);
  const site = { baseUrl, sent, port: await serve(signIn) };
  behindProxy(site.port, baseUrl);
  const { cookie } = await connect(site);
  // A second approval updates the first one's row.
  await connect(site, { cookie, asked: "read write offline_access" });
  await loginCli(site, cookie, { scope: "read", machine: "laptop" });
  const [app] = await signIn.accounts.connections("sam@acme.com");
  const actions = await kept.list({});
  expect(actions.map(({ command, outcome }) => `${command} ${outcome}`).sort()).toEqual([
    "cli_sign_in.approve succeeded",
    "connected_app.approve succeeded",
    "connected_app.approve succeeded",
  ]);
  expect(actions.map(({ metadata }) => metadata)).toContainEqual({
    grant: "app",
    id: app?.id ?? "",
    scopes: ["read", "write", "offline_access"],
  });

  const down = { ...kept, authorize: async () => Promise.reject(new Error("down")) };
  const without = { ...site, port: await serve(await start(sent, baseUrl, down)) };
  behindProxy(without.port, baseUrl);
  const { device, user } = await codesFor(without);
  await openRequest(without, user, cookie);
  expect((await answerCode(without, user, "approve", { cookie })).status).toBe(503);
  expect((await collect(without, device)).body).toContain("authorization_pending");
});
