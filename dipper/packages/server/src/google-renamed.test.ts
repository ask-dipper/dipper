// Google keeps one ID for an account when its address changes. Who a Google sign-in is must follow
// the address Google verified (concept/access.md), never the address the account had before, in
// each state of access.yaml.
import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import type { Reply } from "../test/http-harness.ts";
import { next } from "../test/oauth-harness.ts";
import {
  call,
  closeServers,
  cookiesOf,
  signInAs,
  start,
  type Started,
} from "../test/sign-in-harness.ts";

const OLD = "sam@acme.com";
const RENAMED = "sam.lee@acme.com";

const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The Google account at the browser: its permanent ID, and its address and name now. */
interface Account {
  readonly sub: string;
  readonly email: string;
  readonly name: string;
  /** Whether Google has verified the address. Left out, it has. */
  readonly email_verified?: boolean;
}
const SAM: Account = { sub: "google-sam", email: OLD, name: "Sam Lee" };
const SAM_RENAMED: Account = { ...SAM, email: RENAMED };
const NEW_HIRE: Account = { sub: "google-hire", email: OLD, name: "Sam Park" };

let account = SAM;
let google: { mockRestore: () => void } | undefined;
beforeEach(() => {
  const real = globalThis.fetch;
  const answer = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://oauth2.googleapis.com/token")) {
      return real(input, init);
    }
    const claims = { email_verified: true, ...account };
    const token = `${part({ alg: "none" })}.${part(claims)}.x`;
    return Response.json({ access_token: "made-up", token_type: "Bearer", id_token: token });
  };
  google = spyOn(globalThis, "fetch").mockImplementation(answer);
});
afterEach(() => {
  google?.mockRestore();
  closeServers();
});

/** Signs in with this Google account, and returns the reply that sends the browser on. */
async function comeBack(site: Started, who: Account): Promise<Reply> {
  account = who;
  const asked = await call(site.port, "/api/auth/sign-in/social", {
    provider: "google",
    callbackURL: "/",
  });
  const state = next(asked).searchParams.get("state") ?? "";
  const query = new URLSearchParams({ code: "code", state }).toString();
  const cookie = cookiesOf(asked);
  return call(site.port, `/api/auth/callback/google?${query}`, undefined, { cookie });
}

const googleSignIn = async (site: Started, who: Account): Promise<string | undefined> =>
  site.signIn.emailOf({ cookie: cookiesOf(await comeBack(site, who)) });

const nameOf = async (site: Started, email: string): Promise<string | undefined> =>
  (await site.signIn.accounts.profile(email))?.name;

it("never signs a renamed account in as whoever has its old address now", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  // The admin takes Sam off, adds him by his new address, and lists a new hire by the old one.
  await site.signIn.tokens.revokeAll(OLD);
  site.listed.add(RENAMED);

  expect(await googleSignIn(site, SAM_RENAMED)).toBe(RENAMED);
});

it("lets a renamed account sign in when only its new address is listed", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  // By hand, with nothing to end his sign-ins.
  site.listed.delete(OLD);
  site.listed.add(RENAMED);

  expect(await googleSignIn(site, SAM_RENAMED)).toBe(RENAMED);
});

it("refuses a renamed account while access.yaml lists only its old address", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);

  expect(await googleSignIn(site, SAM_RENAMED)).toBeUndefined();
});

it("signs a renamed account in as its new address while the old one stays listed", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  site.listed.add(RENAMED);

  expect(await googleSignIn(site, SAM_RENAMED)).toBe(RENAMED);
});

it("signs a renamed account in as its new address once the new hire has signed in", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  await site.signIn.tokens.revokeAll(OLD);
  site.listed.add(RENAMED);
  expect(await googleSignIn(site, NEW_HIRE)).toBe(OLD);

  expect(await googleSignIn(site, SAM_RENAMED)).toBe(RENAMED);
});

it("goes by the address with an emailed link, so Google's ID has no part in it", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  site.listed.add(RENAMED);

  expect(await site.signIn.emailOf({ cookie: await signInAs(site, RENAMED) })).toBe(RENAMED);
});

it("lets the same person back in with Google after their link is deleted", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  await site.signIn.tokens.revokeAll(OLD);
  site.database.exec(`DELETE FROM "account"`);

  expect(await googleSignIn(site, SAM)).toBe(OLD);
  // The same when their first sign-in was by an emailed link.
  const byLink = await start({ google: true });
  await signInAs(byLink, OLD);
  expect(await googleSignIn(byLink, SAM)).toBe(OLD);
});

it("doesn't give a new hire the name of whoever had the address before", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  await site.signIn.tokens.revokeAll(OLD);
  expect(await googleSignIn(site, NEW_HIRE)).toBe(OLD);

  expect(await nameOf(site, OLD)).toBe("Sam Park");
});

it("clears the name for a new hire who signs in by an emailed link", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  await site.signIn.tokens.revokeAll(OLD);
  await signInAs(site, OLD);

  expect(await nameOf(site, OLD)).toBeUndefined();
});

it.each([
  ["before", [SAM_RENAMED, NEW_HIRE]],
  ["after", [NEW_HIRE, SAM_RENAMED]],
])(
  "names each person when access.yaml was edited by hand and Sam is back %s the hire",
  async (_when, order) => {
    const site = await start({ google: true });
    expect(await googleSignIn(site, SAM)).toBe(OLD);
    site.listed.add(RENAMED);
    for (const who of order) {
      expect(await googleSignIn(site, who)).toBe(who.email);
    }

    expect(await nameOf(site, OLD)).toBe("Sam Park");
    expect(await nameOf(site, RENAMED)).toBe("Sam Lee");
  },
);

it("keeps a name someone chose when they first sign in with Google", async () => {
  const site = await start({ google: true });
  await signInAs(site, OLD);
  await site.signIn.accounts.rename(OLD, "Sammy");
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  expect(await googleSignIn(site, { ...SAM, email: "Sam@Acme.com" })).toBe(OLD);

  expect(await nameOf(site, OLD)).toBe("Sammy");
});

it("goes by no address Google hasn't verified", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  site.listed.add(RENAMED);

  const refused = await comeBack(site, { ...SAM_RENAMED, email_verified: false });
  expect(next(refused).searchParams.get("error")).toBe("unverified");
  expect(site.database.prepare(`SELECT "accountId" FROM "account"`).all()).toHaveLength(1);
});

it("refuses the old address's account if Better Auth still finds it, then lets them in", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  site.listed.add(RENAMED);
  // Stands in for a sign-in at the same moment that puts the link back.
  site.database.exec(
    `CREATE TRIGGER keep BEFORE DELETE ON "account" BEGIN SELECT RAISE(IGNORE); END`,
  );
  const refused = await comeBack(site, SAM_RENAMED);
  expect(next(refused).searchParams.get("error")).toBe("address_changed");
  expect(await site.signIn.emailOf({ cookie: cookiesOf(refused) })).toBeUndefined();

  site.database.exec("DROP TRIGGER keep");
  expect(await googleSignIn(site, SAM_RENAMED)).toBe(RENAMED);
});

it("deletes the link to Google when access ends", async () => {
  const site = await start({ google: true });
  expect(await googleSignIn(site, SAM)).toBe(OLD);
  await site.signIn.tokens.revokeAll(OLD);

  expect(site.database.prepare(`SELECT "accountId" FROM "account"`).all()).toEqual([]);
});
