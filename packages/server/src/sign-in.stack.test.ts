// Sign-in uses its own database on this run's Postgres.
import { createServer, type Server } from "node:http";
import { readTestStack } from "@dipper/core";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { call, portOf } from "../test/http-harness.ts";
import { connect, field, refreshToken, revokeToken, startWithApp } from "../test/oauth-harness.ts";
import { closeServers, cookiesOf } from "../test/sign-in-harness.ts";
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
  closeServers();
  await Promise.all([...pools, admin].map(async (pool) => pool.end()));
});

function testPool(): Pool {
  const pool = new Pool({ connectionString: ADMIN_URL.replace(/\/dipper$/, `/${DATABASE}`) });
  pools.push(pool);
  return pool;
}

/** Starts sign-in over the test database, as each start of the web server does. */
async function start(sent: Map<string, string>): Promise<SignIn> {
  const pool = testPool();
  return startSignIn({
    secret: "a-test-secret-that-is-at-least-32-characters",
    baseUrl: "http://127.0.0.1",
    database: pool,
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

it("creates the tables MCP clients sign in with", async () => {
  await start(new Map());
  const pool = testPool();
  const { rows } = await pool.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
  );
  expect(rows.map((row) => row.table_name)).toEqual<unknown>(
    expect.arrayContaining([
      "jwks",
      "oauthClient",
      "oauthAccessToken",
      "oauthRefreshToken",
      "oauthConsent",
      "oauthRevokedGrant",
      "apikey",
    ]),
  );
});

it("reads an app's access until the app revokes its connection, and across a refresh", async () => {
  const started = await startWithApp({ database: testPool() });
  const sam = { email: "sam@acme.com", scope: "read", via: "app" } as const;
  const first = await connect(started);
  expect(await started.signIn.mcpPersonOf(`Bearer ${first.token}`)).toEqual(sam);

  const reply = await refreshToken(started, first.refresh);
  expect(reply.status).toBe(200);
  const second: unknown = JSON.parse(reply.body);
  const token = field(second, "access_token");
  expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toEqual(sam);
  expect(await started.signIn.mcpPersonOf(`Bearer ${first.token}`)).toEqual(sam);

  expect((await revokeToken(started, field(second, "refresh_token"))).status).toBe(200);
  expect(await started.signIn.mcpPersonOf(`Bearer ${token}`)).toBeUndefined();
  expect(await started.signIn.mcpPersonOf(`Bearer ${first.token}`)).toBeUndefined();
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
