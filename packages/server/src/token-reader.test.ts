// The checks /mcp makes on an access token, one claim at a time, with tokens signed here.
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { beforeAll, describe, expect, it } from "bun:test";
import { tokenReader } from "./oauth.ts";

const BASE = "https://dipper.example";
const KEY_ID = "test-key";

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let read: ReturnType<typeof tokenReader>;

beforeAll(async () => {
  keys = await generateKeyPair("EdDSA");
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: KEY_ID, alg: "EdDSA" };
  read = tokenReader(
    BASE,
    async () => Promise.resolve({ keys: [jwk] }),
    async ({ sub }) => Promise.resolve(sub === "sam"),
  );
});

/** The claims Better Auth puts in an access token for Sam, from the app. */
const CLAIMS = {
  email: "sam@acme.com",
  azp: "https://app.example/oauth/client.json",
  scope: "read offline_access",
};

interface Changes {
  readonly claims?: JWTPayload;
  readonly typ?: string;
  readonly issuer?: string;
  readonly audience?: string;
  readonly expires?: string | null;
  /** Null leaves out when the token was signed. */
  readonly issued?: null;
  readonly subject?: string | null;
  /** Signs with a key /mcp doesn't know. */
  readonly key?: "other";
}

/** The claims a change leaves out with null are set here. */
function withTimesAndSubject(signed: SignJWT, changes: Changes): SignJWT {
  if (changes.issued !== null) {
    signed.setIssuedAt();
  }
  if (changes.subject !== null) {
    signed.setSubject(changes.subject ?? "sam");
  }
  if (changes.expires !== null) {
    signed.setExpirationTime(changes.expires ?? "1h");
  }
  return signed;
}

/** An access token as Better Auth signs it, with these changes. */
async function token(changes: Changes = {}): Promise<string> {
  const signed = new SignJWT({ ...CLAIMS, ...changes.claims })
    .setProtectedHeader({ alg: "EdDSA", kid: KEY_ID, typ: changes.typ ?? "at+jwt" })
    .setIssuer(changes.issuer ?? `${BASE}/api/auth`)
    .setAudience(changes.audience ?? `${BASE}/mcp`);
  return withTimesAndSubject(signed, changes).sign(
    changes.key === "other" ? (await generateKeyPair("EdDSA")).privateKey : keys.privateKey,
  );
}

describe("tokenReader", () => {
  it("reads the email from a token Better Auth signs for /mcp, which only reads", async () => {
    expect(await read(`Bearer ${await token()}`)).toEqual({
      email: "sam@acme.com",
      scope: "read",
      via: "app",
    });
  });

  it("lets a token granted write change things", async () => {
    const granted = await token({ claims: { scope: "read write offline_access" } });
    expect(await read(`Bearer ${granted}`)).toEqual({
      email: "sam@acme.com",
      scope: "write",
      via: "app",
    });
  });

  it("grants the developer profile only when both write and developer scopes are present", async () => {
    const full = await token({ claims: { scope: "read write developer offline_access" } });
    expect(await read(`Bearer ${full}`)).toEqual({
      email: "sam@acme.com",
      scope: "write",
      via: "app",
      profile: "developer",
    });
    const readOnly = await token({ claims: { scope: "read developer offline_access" } });
    expect(await read(`Bearer ${readOnly}`)).toEqual({
      email: "sam@acme.com",
      scope: "read",
      via: "app",
    });
  });

  it.each([
    ["signed with another key", { key: "other" }],
    ["not an access token", { typ: "JWT" }],
    ["from another issuer", { issuer: "https://evil.example/api/auth" }],
    ["for another audience", { audience: `${BASE}/api/commands` }],
    ["without a lifetime", { expires: null }],
    ["without the time it was signed", { issued: null }],
    ["expired", { expires: "1 minute ago" }],
    ["without the read scope", { claims: { scope: "offline_access" } }],
    ["with write but not read", { claims: { scope: "write" } }],
    ["bound to the app's key (DPoP)", { claims: { cnf: { jkt: "thumbprint" } } }],
    ["without a subject", { subject: null }],
    ["with another subject", { subject: "other" }],
    ["with a malformed access version", { claims: { accessVersion: 42 } }],
    ["without an app as holder", { claims: { azp: undefined } }],
    ["with an empty app name", { claims: { azp: "  " } }],
    ["with a list in place of an app name", { claims: { azp: ["app"] } }],
    ["with an empty person", { claims: { email: "" } }],
    ["without an email", { claims: { email: undefined } }],
  ] satisfies [string, Changes][])("reads no one from a token %s", async (_why, changes) => {
    expect(await read(`Bearer ${await token(changes)}`)).toBeUndefined();
  });
});
