// Sign-in uses its own database on this run's Postgres.
import { createServer, type Server } from "node:http";
import { readTestStack } from "@dipper/core";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { call, portOf } from "../../test/server/http-harness.ts";
import { cookiesOf } from "../../test/server/sign-in-harness.ts";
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

/** Starts sign-in over the test database, as each start of the web server does. */
async function start(sent: Map<string, string>): Promise<SignIn> {
  const pool = new Pool({ connectionString: ADMIN_URL.replace(/\/dipper$/, `/${DATABASE}`) });
  pools.push(pool);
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
  const cookie = cookiesOf(await call(port, link.pathname + link.search));

  const keys = (await call(port, "/api/auth/jwks")).body;

  const restarted = await start(new Map());
  await expect(restarted.emailOf({ cookie })).resolves.toBe("sam@acme.com");
  // An app's token stays good across a restart only if the keys that sign it do.
  const restartedPort = await serve(restarted);
  expect(JSON.parse((await call(restartedPort, "/api/auth/jwks")).body)).toEqual(JSON.parse(keys));
  expect(JSON.parse(keys)).toMatchObject({ keys: [expect.anything()] });
});

it("creates the tables MCP clients sign in with", async () => {
  await start(new Map());
  const pool = new Pool({ connectionString: ADMIN_URL.replace(/\/dipper$/, `/${DATABASE}`) });
  pools.push(pool);
  const { rows } = await pool.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
  );
  expect(rows.map((row) => row.table_name)).toEqual(
    expect.arrayContaining([
      "jwks",
      "oauthClient",
      "oauthAccessToken",
      "oauthRefreshToken",
      "oauthConsent",
      "apikey",
    ]),
  );
});

it("keeps personal tokens, which read as their owner and list with when they were last used", async () => {
  const sent = new Map<string, string>();
  const signIn = await start(sent);
  const port = await serve(signIn);
  await call(port, "/api/auth/sign-in/magic-link", { body: { email: "sam@acme.com" } });
  const link = new URL(sent.get("sam@acme.com") ?? "http://x");
  await call(port, link.pathname + link.search);

  const made = await signIn.tokens.create("sam@acme.com", "Script", 7);
  await expect(signIn.tokenEmailOf(`Bearer ${made.token}`)).resolves.toBe("sam@acme.com");
  const [listed] = await signIn.tokens.list("sam@acme.com");
  expect(listed?.id).toBe(made.id);
  expect(Date.parse(listed?.lastUsedAt ?? "")).toBeGreaterThanOrEqual(Date.parse(made.createdAt));
});
