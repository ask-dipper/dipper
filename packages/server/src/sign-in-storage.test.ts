// A real Better Auth database with a made-up identity provider and no outgoing requests.
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it } from "bun:test";
import { stubGlobal, restoreStubs } from "../../../scripts/test/stubs.ts";
import { Value } from "typebox/value";
import Type from "typebox";
import {
  askForLink,
  call,
  closeServers,
  cookiesOf,
  start,
  type Started,
} from "../test/sign-in-harness.ts";
import { startSignIn } from "./sign-in.ts";

const email = "sam@acme.com";

afterEach(() => {
  restoreStubs();
  closeServers();
});

it("keeps only a digest of an emailed sign-in token and still redeems it once", async () => {
  const started = await start();
  const path = await askForLink(started, email);
  const token = new URL(path ?? "", started.baseUrl).searchParams.get("token");
  if (token === null || token === "") {
    throw new Error("No sign-in link.");
  }
  const rows = started.database.prepare("SELECT identifier, value FROM verification").all();
  expect(rows).toHaveLength(1);
  expect(JSON.stringify(rows).includes(token)).toBe(false);
  const cookie = cookiesOf(await call(started.port, path ?? ""));
  expect(await started.signIn.emailOf({ cookie })).toBe(email);
  expect(started.database.prepare("SELECT identifier FROM verification").all()).toHaveLength(0);
});

it("redeems a link issued just before upgrading, only once", async () => {
  const started = await start();
  const path = (await askForLink(started, email)) ?? "";
  const token = new URL(path, started.baseUrl).searchParams.get("token") ?? "";
  started.database.prepare("UPDATE verification SET identifier = ?").run(`magic-link:${token}`);
  const cookie = cookiesOf(await call(started.port, path));
  expect(await started.signIn.emailOf({ cookie })).toBe(email);
  expect(started.database.prepare("SELECT identifier FROM verification").all()).toHaveLength(0);
});

/** A local exchange for the provider configured by the test harness. */
async function fakeProvider(): Promise<void> {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256" };
  const idToken = await new SignJWT({ email, email_verified: true, name: "Sam" })
    .setIssuer("https://accounts.google.com")
    .setAudience("google-id")
    .setSubject("test-account")
    .setIssuedAt()
    .setExpirationTime("5m")
    .setProtectedHeader({ alg: key.alg, kid: key.kid })
    .sign(privateKey);
  stubGlobal("fetch", async (input: Request | string | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://www.googleapis.com/oauth2/v3/certs") {
      return Promise.resolve(Response.json({ keys: [key] }));
    }
    if (url !== "https://oauth2.googleapis.com/token") {
      throw new Error("Unexpected request during sign-in.");
    }
    return Promise.resolve(
      Response.json({
        access_token: "test-access",
        refresh_token: "test-refresh",
        id_token: idToken,
        expires_in: 3600,
        token_type: "Bearer",
        scope: "email profile openid",
      }),
    );
  });
}

async function signInWithGoogle({ signIn, port }: Started): Promise<string> {
  const begin = await call(port, "/api/auth/sign-in/social", {
    provider: "google",
    callbackURL: "/",
  });
  const { url } = Value.Parse(Type.Object({ url: Type.String() }), JSON.parse(begin.body));
  const state = new URL(url).searchParams.get("state") ?? "";
  const query = new URLSearchParams({ code: "test-code", state });
  const end = await call(port, `/api/auth/callback/google?${query.toString()}`, undefined, {
    cookie: cookiesOf(begin),
  });
  const cookie = cookiesOf(end);
  expect(await signIn.emailOf({ cookie })).toBe(email);
  return cookie;
}

/** Check presence in SQL so even a failing assertion cannot print a token. */
function googleAccount({ database }: Started) {
  return database
    .prepare(
      `SELECT "accountId",
    "accessToken" IS NULL AND "refreshToken" IS NULL AND "idToken" IS NULL AS cleared
    FROM account WHERE "providerId" = 'google'`,
    )
    .get();
}

const identity = { accountId: "test-account", cleared: 1 };

it("retains the Google identity but no provider credentials on first and repeat sign-in", async () => {
  const started = await start({ google: true });
  await fakeProvider();
  await signInWithGoogle(started);
  expect(googleAccount(started)).toEqual(identity);
  await signInWithGoogle(started);
  expect(googleAccount(started)).toEqual(identity);
});

it("clears previously stored provider tokens on restart without dropping the account", async () => {
  const started = await start({ google: true });
  await fakeProvider();
  const cookie = await signInWithGoogle(started);
  started.database.exec(
    `UPDATE account SET "accessToken" = 'prior', "idToken" = 'prior', "refreshToken" = 'prior'`,
  );
  const restarted = await startSignIn({
    database: started.database,
    baseUrl: started.baseUrl,
    secret: "a-test-secret-that-is-at-least-32-characters",
    isListed: async (who) => Promise.resolve(who === email),
  });
  expect(await restarted.emailOf({ cookie })).toBe(email);
  expect(googleAccount(started)).toEqual(identity);
});
