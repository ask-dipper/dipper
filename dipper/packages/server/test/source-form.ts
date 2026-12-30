// Only the isolated end-to-end client submits credentials this way. Exercise the real
// email sign-in and command endpoint without a mail provider or a persistent session store.
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { basename, join } from "node:path";
import type { Config, OpenStores } from "@dipper/core";
import { startServer } from "../src/server.ts";
import { listedIn, startSignIn } from "../src/sign-in.ts";
import { call, portOf } from "./http-harness.ts";
import { cookiesOf } from "./sign-in-harness.ts";

async function sessionCookie(port: number, email: string, delivery: () => string | undefined) {
  const requested = await call(port, "/api/auth/sign-in/magic-link", { body: { email } });
  const link = delivery();
  if (requested.status !== 200 || link === undefined) {
    throw new Error("The scratch developer did not receive a sign-in link.");
  }
  const url = new URL(link);
  const opened = await call(port, url.pathname + url.search);
  return cookiesOf(opened);
}

/**
 * Keep the fixture key off process arguments and use the same authenticated route as the form.
 * The server refuses the change unless `stores` keep an action log.
 */
export async function submitFixtureKey(
  config: Config,
  stores: OpenStores,
  { email, input }: { readonly email: string; readonly input: unknown },
): Promise<string> {
  const { dataDir, repoDir, sources } = config;
  if (
    dataDir === undefined ||
    !basename(dataDir).startsWith("dipper-e2e.") ||
    repoDir !== join(dataDir, "client") ||
    sources?.settingsDir !== join(dataDir, "sources") ||
    email !== "dev@e2e.test"
  ) {
    throw new Error("Only the end-to-end fixture developer can use the scratch server.");
  }
  const database = new DatabaseSync(":memory:");
  try {
    let delivered: string | undefined;
    const signIn = await startSignIn({
      database,
      secret: randomBytes(32).toString("base64url"),
      baseUrl: "http://127.0.0.1",
      isListed: listedIn(repoDir),
      sendLink: async (recipient, link) => {
        if (recipient === email) {
          delivered = link;
        }
        return Promise.resolve();
      },
    });
    const server = await startServer(
      { ...config, webUrl: "http://127.0.0.1:0" },
      { dev: false, signIn, stores },
    );
    try {
      const port = portOf(server);
      const cookie = await sessionCookie(port, email, () => delivered);
      const reply = await call(port, "/api/commands/source.key.set", {
        headers: { cookie },
        body: input,
      });
      return reply.body;
    } finally {
      server.closeAllConnections();
      server.close();
    }
  } finally {
    database.close();
  }
}
