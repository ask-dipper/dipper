// Sign-in through Better Auth, with sessions in an in-memory SQLite database instead of Postgres.
import { afterEach, describe, expect, it, vi, setSystemTime } from "bun:test";
import { eventually } from "../../../scripts/test/eventually.ts";
import {
  askForLink,
  call,
  closeServers,
  cookiesOf,
  signInAs,
  start,
  type Started,
} from "../test/sign-in-harness.ts";
import { repoDir } from "../test/server-harness.ts";
import { checkPerson, listedIn, sessionPool } from "./sign-in.ts";
import { logLines, extraLogArguments, stopLogLines } from "../test/telemetry/log-harness.ts";

afterEach(() => {
  closeServers();
  stopLogLines();
});

describe("sign-in with an emailed link", () => {
  it("signs out this browser, leaves another signed in and accepts a fresh sign-in", async () => {
    const started = await start();
    const { port, signIn } = started;
    const email = "sam@acme.com";
    const cookie = await signInAs(started, email);
    const other = await signInAs(started, email);
    expect(await signIn.emailOf({ cookie })).toBe(email);
    const out = await call(port, "/api/auth/sign-out", {}, { cookie });
    expect(out.status).toBe(200);
    expect(JSON.parse(out.body)).toMatchObject({ success: true });
    expect(out.headers["set-cookie"]).toEqual<unknown>(
      expect.arrayContaining([expect.stringMatching(/session_token=;.*Max-Age=0/i)]),
    );
    expect(await signIn.emailOf({ cookie })).toBeUndefined();
    expect(await signIn.emailOf({ cookie: other })).toBe(email);
    const fresh = await signInAs(started, email);
    expect(await signIn.emailOf({ cookie: fresh })).toBe(email);
    expect(await signIn.emailOf({ cookie })).toBeUndefined();
  });

  it("sends a link to a listed person, which signs them in and returns them to the page", async () => {
    const started = await start();
    const path = await askForLink(started, "sam@acme.com");
    expect(path).toMatch(/^\/api\/auth\/magic-link\/verify\?token=/);

    const opened = await call(started.port, path ?? "");
    expect(opened.status).toBe(302);
    expect(opened.headers["location"]).toBe(
      `http://127.0.0.1:${String(started.port)}/apps/weekly-sales`,
    );
    expect(await started.signIn.emailOf({ cookie: cookiesOf(opened) })).toBe("sam@acme.com");
  });

  it("accepts a streamed sign-in within the limit and preserves its callback", async () => {
    const started = await start();
    const email = "sam@acme.com";
    const callbackURL = "/apps/weekly-sales?region=Québec&view=orders";
    const reply = await call(
      started.port,
      "/api/auth/sign-in/magic-link",
      { email, callbackURL },
      { "transfer-encoding": "chunked" },
    );
    expect(reply.status).toBe(200);
    const link = new URL(started.sent.get(email) ?? "");
    expect(link.searchParams.get("callbackURL")).toBe(callbackURL);
  });

  it("returns to a page with its inputs, and refuses to return to another site", async () => {
    const started = await start();
    const ask = async (callbackURL: string) =>
      call(started.port, "/api/auth/sign-in/magic-link", { email: "sam@acme.com", callbackURL });
    const back = "/apps/weekly-sales?range=last_4_weeks&channel=online";
    expect((await ask(back)).status).toBe(200);
    const link = new URL(started.sent.get("sam@acme.com") ?? "");
    expect(link.searchParams.get("callbackURL")).toBe(back);
    started.sent.clear();
    for (const elsewhere of ["https://evil.example/apps", "//evil.example/apps"]) {
      expect((await ask(elsewhere)).status).toBe(403);
    }
    expect(started.sent.size).toBe(0);
  });

  it("records refused sign-in destinations without logging browser input", async () => {
    const started = await start();
    const lines = logLines();
    const reply = await call(started.port, "/api/auth/sign-in/magic-link", {
      email: "sam@acme.com",
      callbackURL: "https://another.example/private-target",
    });
    expect(reply.status).toBe(403);
    expect(lines).toContainEqual<unknown>(expect.objectContaining({ event: "sign_in_diagnostic" }));
    expect(JSON.stringify(lines)).not.toContain("private-target");
    expect(JSON.stringify(lines)).not.toContain("sam@acme.com");
  });

  it("returns to the metric a page's hash names", async () => {
    const started = await start();
    const back = "/metrics#sales.net_revenue";
    const body = { email: "sam@acme.com", callbackURL: back };
    expect((await call(started.port, "/api/auth/sign-in/magic-link", body)).status).toBe(200);
    const link = new URL(started.sent.get("sam@acme.com") ?? "");
    expect(link.searchParams.get("callbackURL")).toBe(back);
    const opened = await call(started.port, link.pathname + link.search);
    expect(opened.headers["location"]).toBe(`http://127.0.0.1:${String(started.port)}${back}`);
  });

  it("sends someone whose link was used back to the page they were on, with the reason", async () => {
    const started = await start();
    const back = "/apps/weekly-sales?range=last_4_weeks#orders";
    const body = { email: "sam@acme.com", callbackURL: back, errorCallbackURL: back };
    expect((await call(started.port, "/api/auth/sign-in/magic-link", body)).status).toBe(200);
    const link = new URL(started.sent.get("sam@acme.com") ?? "");
    expect((await call(started.port, link.pathname + link.search)).status).toBe(302);
    const again = await call(started.port, link.pathname + link.search);
    // Better Auth puts the error in the query, before the hash, so the page can read it.
    expect(again.headers["location"]).toBe(
      `http://127.0.0.1:${String(started.port)}/apps/weekly-sales?range=last_4_weeks&error=INVALID_TOKEN#orders`,
    );
  });

  it("sends someone whose link expired back to the page they were on, with the reason", async () => {
    const started = await start();
    const back = "/metrics?error=INVALID_TOKEN#sales.net_revenue";
    const body = { email: "sam@acme.com", callbackURL: back, errorCallbackURL: back };
    expect((await call(started.port, "/api/auth/sign-in/magic-link", body)).status).toBe(200);
    const link = new URL(started.sent.get("sam@acme.com") ?? "");
    setSystemTime(Date.now() + 6 * 60_000);
    try {
      const opened = await call(started.port, link.pathname + link.search);
      // An error already in the address is replaced, not repeated.
      expect(opened.headers["location"]).toBe(
        `http://127.0.0.1:${String(started.port)}/metrics?error=INVALID_TOKEN#sales.net_revenue`,
      );
      expect(await started.signIn.emailOf({ cookie: cookiesOf(opened) })).toBeUndefined();
    } finally {
      setSystemTime();
    }
  });

  it("answers someone access.yaml doesn't list the same way, and sends them nothing", async () => {
    const started = await start();
    expect(await askForLink(started, "eve@acme.com")).toBeUndefined();
  });

  it("answers before the email goes out", async () => {
    const hangs = await start({ send: async () => new Promise<void>(() => undefined) });
    expect(await askForLink(hangs, "sam@acme.com")).toBeUndefined();
  });

  it("logs a link it couldn't send by its class without sending the exception", async () => {
    const lines = logLines();
    const extra = extraLogArguments();
    const fails = await start({
      send: async (email, link) =>
        Promise.reject(new TypeError(`Postmark refused ${email} ${link}`)),
    });
    expect(await askForLink(fails, "sam@acme.com")).toBeUndefined();
    await eventually(() => {
      expect(lines).toEqual([
        { level: "error", event: "sign_in_link_failed", fields: { error: "TypeError" } },
      ]);
    });
    for (const word of ["Postmark refused", "sam@acme.com", "token"]) {
      expect(JSON.stringify(lines)).not.toContain(word);
    }
    expect(extra).toEqual([]);
  });

  it("stops finding a person once access.yaml no longer lists them, despite their session", async () => {
    const started = await start();
    const opened = await call(started.port, (await askForLink(started, "sam@acme.com")) ?? "");
    started.listed.delete("sam@acme.com");
    expect(await started.signIn.emailOf({ cookie: cookiesOf(opened) })).toBeUndefined();
    started.listed.add("sam@acme.com");
    const fresh = await signInAs(started, "sam@acme.com");
    expect(await started.signIn.emailOf({ cookie: fresh })).toBe("sam@acme.com");
    expect(await started.signIn.emailOf({ cookie: cookiesOf(opened) })).toBeUndefined();
  });

  it("ends every browser session on an access change, even with no API keys", async () => {
    const started = await start();
    const { signIn, listed } = started;
    const email = "sam@acme.com";
    listed.add("maya@acme.com");
    const sam = await signInAs(started, email);
    const other = await signInAs(started, email);
    const maya = await signInAs(started, "maya@acme.com");
    listed.delete(email);
    expect(await signIn.tokens.revokeAll(email)).toBe(0);
    listed.add(email);
    for (const cookie of [sam, other]) {
      expect(await signIn.emailOf({ cookie })).toBeUndefined();
    }
    expect(await signIn.emailOf({ cookie: maya })).toBe("maya@acme.com");
  });
});

describe("the signed-in person's profile", () => {
  it("has only an email until the person names themselves, then their name and picture", async () => {
    const started = await start();
    const cookie = await signInAs(started, "sam@acme.com");
    expect(await started.signIn.profileOf({ cookie })).toEqual({ email: "sam@acme.com" });

    const named = { name: "Sam Lee", image: "https://example.com/sam.png" };
    const reply = await call(started.port, "/api/auth/update-user", named, { cookie });
    expect(reply.status).toBe(200);
    expect(await started.signIn.profileOf({ cookie })).toEqual({
      email: "sam@acme.com",
      ...named,
    });
  });

  it("changes nobody's name without a session, and finds no one", async () => {
    const started = await start();
    const reply = await call(started.port, "/api/auth/update-user", { name: "Eve" });
    expect(reply.status).toBe(401);
    expect(await started.signIn.profileOf({})).toBeUndefined();
  });
});

describe("limits on emailed links", () => {
  const ask = async (started: Started, email: string, from?: string) =>
    call(
      started.port,
      "/api/auth/sign-in/magic-link",
      { email, callbackURL: "/" },
      from === undefined ? {} : { "x-forwarded-for": from },
    );

  it("refuses a fourth request from one address within a minute", async () => {
    const started = await start();
    const statuses = [];
    for (const email of ["eve@acme.com", "eve@acme.com", "eve@acme.com", "eve@acme.com"]) {
      statuses.push((await ask(started, email)).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("ignores caller IP headers when no proxy is configured", async () => {
    const { port } = await start({ proxied: false });
    for (const [i, status] of [200, 200, 200, 429].entries()) {
      const address = `192.0.2.${String(i + 1)}`;
      const reply = await call(
        port,
        "/api/auth/sign-in/magic-link",
        { email: "eve@acme.com" },
        {
          "x-forwarded-for": address,
          "x-real-ip": address,
          "cf-connecting-ip": address,
          "x-dipper-auth-ip": address,
        },
      );
      expect(reply.status).toBe(status);
    }
  });

  it("falls back to the socket address for an invalid or multi-value proxy header", async () => {
    // Better Auth shares buckets across instances; move past the preceding socket tests' window.
    setSystemTime(Date.now() + 61_000);
    try {
      const started = await start();
      expect((await ask(started, "eve@acme.com", "192.0.2.1, 192.0.2.2")).status).toBe(200);
      expect((await ask(started, "eve@acme.com", "192.0.2.3,")).status).toBe(200);
      expect((await ask(started, "eve@acme.com", "not-an-address")).status).toBe(200);
      expect((await ask(started, "eve@acme.com", "192.0.2.4, 192.0.2.5")).status).toBe(429);
      expect((await ask(started, "eve@acme.com", "192.0.2.4")).status).toBe(200);
    } finally {
      setSystemTime();
    }
  });

  it("sends one email at most five links an hour, whatever addresses ask", async () => {
    const started = await start();
    for (const client of ["1", "2", "3", "4", "5", "6"]) {
      expect((await ask(started, "sam@acme.com", `192.0.2.${client}`)).status).toBe(200);
    }
    expect(started.sentTo).toEqual(Array.from({ length: 5 }, () => "sam@acme.com"));
  });

  it("counts pending links and makes a failed slot available again", async () => {
    const lines = logLines();
    const pending = Promise.withResolvers<undefined>();
    const send = vi.fn(async () => pending.promise);
    const started = await start({ send });
    try {
      const replies = await Promise.all(
        [1, 2, 3, 4, 5, 6].map(async (i) =>
          ask(started, "sam@acme.com", `198.51.100.${String(i)}`),
        ),
      );
      expect(replies.map((reply) => reply.status)).toEqual([200, 200, 200, 200, 200, 200]);
      expect(send).toHaveBeenCalledTimes(5);

      send.mockResolvedValue(undefined);
      pending.reject(new Error("Test delivery failed"));
      await eventually(() => {
        expect(lines).toHaveLength(5);
      });
      expect((await ask(started, "sam@acme.com", "198.51.100.7")).status).toBe(200);
      expect(send).toHaveBeenCalledTimes(6);
    } finally {
      pending.resolve(undefined);
    }
  });
});

describe("sessionPool", () => {
  it("logs a dropped connection by its class without sending the exception", async () => {
    const lines = logLines();
    const extra = extraLogArguments();
    const pool = sessionPool("postgres://dipper@127.0.0.1:1/dipper");
    pool.emit("error", new TypeError("terminating connection for dipper@127.0.0.1"));
    await pool.end();
    expect(lines).toEqual([
      { level: "error", event: "sign_in_connection_dropped", fields: { error: "TypeError" } },
    ]);
    expect(JSON.stringify(lines)).not.toContain("terminating");
    expect(extra).toEqual([]);
  });
});

describe("the ways to sign in", () => {
  it("offers Google when its client is set, and sends the person to Google's sign-in", async () => {
    const started = await start({ google: true });
    expect(started.signIn.methods).toEqual(["google", "email"]);
    const reply = await call(started.port, "/api/auth/sign-in/social", {
      provider: "google",
      callbackURL: "/",
    });
    expect(reply.body).toMatch(/"url":"https:\/\/accounts\.google\.com\/[^"]*client_id=google-id/);
  });

  it("takes a return path with a hash to Google's sign-in, and refuses another site", async () => {
    const started = await start({ google: true });
    const ask = async (callbackURL: string) =>
      call(started.port, "/api/auth/sign-in/social", { provider: "google", callbackURL });
    const reply = await ask("/metrics#sales.net_revenue");
    expect(reply.status).toBe(200);
    expect(reply.body).toMatch(/"url":"https:\/\/accounts\.google\.com\//);
    expect((await ask("https://evil.example/metrics#sales.net_revenue")).status).toBe(403);
  });

  it("offers only an emailed link without Google, and nothing by email without a sender", async () => {
    expect(await start()).toMatchObject({ signIn: { methods: ["email"] } });
    const googleOnly = await start({ google: true, email: false });
    expect(googleOnly.signIn.methods).toEqual(["google"]);
  });
});

describe("checkPerson", () => {
  const check = checkPerson(async (email) => Promise.resolve(email === "sam@acme.com"));
  const google = { method: "oauth", action: "create-user" } as const;
  const link = { method: "magic-link", action: "create-user" } as const;

  it("lets in a listed person whose email Google verified, or who followed a link", async () => {
    const sam = { email: "sam@acme.com", emailVerified: true };
    expect(await check({ user: sam, source: google })).toBeUndefined();
    expect(await check({ user: sam, source: link })).toBeUndefined();
  });

  it("refuses a Google address Google hasn't verified, even one access.yaml lists", async () => {
    const sam = { email: "sam@acme.com", emailVerified: false };
    expect(await check({ user: sam, source: google })).toMatchObject({
      error: "unverified",
    });
  });

  it("refuses someone access.yaml doesn't list", async () => {
    const eve = { email: "eve@acme.com", emailVerified: true };
    expect(await check({ user: eve, source: google })).toMatchObject({
      error: "not_listed",
    });
  });
});

describe("listedIn", () => {
  it("matches the people access.yaml lists, in any case", async () => {
    const isListed = listedIn(repoDir);
    expect(await isListed("Sam@Acme.com")).toBe(true);
    expect(await isListed("eve@acme.com")).toBe(false);
  });
});
