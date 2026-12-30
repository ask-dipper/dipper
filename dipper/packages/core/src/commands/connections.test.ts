// connection.* and functions that read through one (concept/connections.md): who may save a key and
// use it, and that it never comes back. A stand-in plays the outside API, and another the sandbox.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Surface } from "../calls/caller.ts";
import { CHAT, outsideApis, said, SCHEDULE } from "../test/outside-apis.ts";

const KEY = "mail-key/123+456=";
const URL_ = "https://api.mail.example/v1";
const MAIL = { connection: "mail", title: "Mail", url: URL_, key: KEY };
const CAMPAIGNS = `"""Campaigns the mail tool sent."""
import dipper

def run():
    return dipper.http("mail").get("/campaigns").json()
`;

const REQUEST = { connection: "mail", path: "/campaigns" };

let apis: Awaited<ReturnType<typeof outsideApis>>;
let world: (typeof apis)["world"];
let run: (typeof apis)["run"];

beforeEach(async () => {
  apis = await outsideApis();
  ({ world, run } = apis);
});

const campaigns = async (person: string, surface: Surface = CHAT, draft = false) =>
  run(person, "function.run", { name: "workspace.campaigns", draft }, { surface });

describe("saving a connection", () => {
  it("keeps the key sealed, and no command gives it back", async () => {
    await apis.publish("campaigns", CAMPAIGNS);
    expect(said(await run("omar", "connection.save", { ...MAIL, reads: ["/search"] }))).toBe(
      "It ran.",
    );
    expect(await run("ana", "connection.list", {})).toEqual({
      ok: true,
      result: {
        connections: [
          {
            id: "mail",
            title: "Mail",
            url: URL_,
            header: "Authorization: Bearer {key}",
            reads: ["/search"],
            savedBy: "omar@acme.com",
            savedAt: "2026-11-18T14:00:00.000Z",
            usedBy: ["workspace.campaigns"],
          },
        ],
        unreadable: [],
        canSave: false,
      },
    });
    const row = { server: "connection:mail", owner: "", kind: "connection" } as const;
    expect(await apis.keychain.get(row)).toBeString();
    expect(await apis.keychain.get(row)).not.toContain(KEY);
  });

  it("is for developers and admins themselves, never a model, a script or an app", async () => {
    expect(said(await run("ana", "connection.save", MAIL))).toStartWith("forbidden");
    expect(said(await run("omar", "connection.save", MAIL, { surface: CHAT }))).toStartWith(
      "unknown_command",
    );
    const mcp = { name: "mcp", profile: "developer", scope: "write" } as const;
    expect(said(await run("omar", "connection.save", MAIL, { surface: mcp }))).toStartWith(
      "unknown_command",
    );
    const token: Surface = { name: "web", via: "token" };
    expect(said(await run("omar", "connection.save", MAIL, { surface: token }))).toStartWith(
      "forbidden",
    );
  });

  it("doesn't change a saved one unless asked, and then takes a new key with it", async () => {
    await run("omar", "connection.save", MAIL);
    const moved = { ...MAIL, url: "https://api.other.example" };
    expect(said(await run("omar", "connection.save", moved))).toStartWith("conflict");
    const { key: _key, ...without } = moved;
    expect(said(await run("omar", "connection.save", { ...without, replace: true }))).toStartWith(
      "invalid_input",
    );
    expect(said(await run("omar", "connection.save", { ...moved, replace: true }))).toBe("It ran.");
  });

  it("lists one whose key can't be opened any more, and lets someone save it again", async () => {
    await run("omar", "connection.save", MAIL);
    const changed = { connections: apis.connections("another secret, also 32 characters") };
    expect(await run("omar", "connection.list", {}, changed)).toMatchObject({
      result: { connections: [], unreadable: ["mail"], canSave: true },
    });
    expect(said(await run("omar", "connection.request", REQUEST, changed))).toStartWith(
      "not_found",
    );
    await run("omar", "connection.remove", { connection: "mail" }, changed);
    expect(await run("omar", "connection.list", {}, changed)).toMatchObject({
      result: { unreadable: [] },
    });
  });
});

describe("the key form chat shows", () => {
  const { key: _key, ...DETAILS } = MAIL;
  const FORM = {
    ...DETAILS,
    help: "In Mail, open Settings > API keys and make a read-only key.",
    try: { path: "/campaigns", params: { limit: 1 } },
  };
  const form = async (person: string, change: object = {}) =>
    run(person, "connection.key.form", { ...FORM, ...change }, { surface: CHAT });

  it("comes back filled in, and says once a key is saved with those details", async () => {
    const { connection: id, ...filled } = FORM;
    const shown = { id, ...filled, header: "Authorization: Bearer {key}", reads: [] };
    expect(await form("omar")).toEqual({
      ok: true,
      result: { ...shown, changes: false, key: { set: false } },
    });
    await run("omar", "connection.save", MAIL);
    expect(await form("omar")).toMatchObject({
      result: { key: { set: true, setBy: "omar@acme.com" } },
    });
    // Another address or header takes the saved one's place, and needs its key again.
    expect(await form("omar", { header: "X-Api-Key: {key}" })).toMatchObject({
      result: { key: { set: false }, replaces: URL_ },
    });
    expect(world.asked).toEqual([]);
  });

  it("is for those who may save a key, who hear in chat that they can", async () => {
    expect(said(await form("ana"))).toStartWith("forbidden");
    expect(said(await form("maya"))).toBe("It ran.");
    expect(await run("omar", "connection.list", {}, { surface: CHAT })).toMatchObject({
      result: { canSave: true },
    });
    expect(await run("ana", "connection.list", {}, { surface: CHAT })).toMatchObject({
      result: { canSave: false },
    });
  });

  it("refuses what couldn't be saved, or a first read outside the address", async () => {
    expect(said(await form("omar", { url: "http://api.mail.example" }))).toContain(
      "isn't an https address",
    );
    expect(
      said(await form("omar", { try: { path: "https://elsewhere.example/campaigns" } })),
    ).toContain("reaches only addresses under");
    await run("omar", "connection.save", MAIL);
    expect(said(await form("omar", { changes: true }))).toStartWith("conflict");
  });
});

describe("a function that reads an outside API", () => {
  beforeEach(async () => {
    await run("omar", "connection.save", MAIL);
  });

  it("is run by anyone, with the key added by Dipper and taken out of the answer", async () => {
    await apis.publish("campaigns", CAMPAIGNS);
    world.reply = () =>
      Response.json(
        { data: ["Spring"], you: `Bearer ${KEY}`, link: encodeURIComponent(KEY), raw: btoa(KEY) },
        { headers: { "set-cookie": "session=1", "x-key": KEY, "x-page": "2" } },
      );
    // sam only views.
    expect(said(await campaigns("sam"))).toBe("It ran.");
    expect(world.asked.map(({ method, url }) => [method, url])).toEqual([
      ["GET", `${URL_}/campaigns`],
    ]);
    expect(world.asked[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(world.asked[0]?.redirect).toBe("manual");
    expect(world.told).toContain("Spring");
    expect(world.told).toContain('"x-page":"2"');
    expect(world.told).not.toContain("session=1");
    for (const form of [KEY, encodeURIComponent(KEY), btoa(KEY)]) {
      expect(world.told).not.toContain(form);
    }
  });

  it("can only read", async () => {
    await apis.publish("campaigns", CAMPAIGNS);
    world.requests = [
      { connection: "mail", method: "POST", path: "/campaigns", json: { name: "New" } },
    ];
    expect(said(await campaigns("omar"))).toStartWith("invalid_input");
    expect(world.told).toContain("only reads, so it can't POST to /campaigns");
    expect(world.asked).toEqual([]);
  });

  it("reaches only the connections its source names", async () => {
    await apis.publish("campaigns", CAMPAIGNS);
    await run("omar", "connection.save", { ...MAIL, connection: "ads" });
    world.requests = [{ connection: "ads", path: "/spend" }];
    await campaigns("omar");
    expect(world.told).toContain("Write the connection's ID out");
    expect(world.asked).toEqual([]);
  });

  it("is tried as a draft only by someone who may publish it", async () => {
    const draft = { name: "workspace.campaigns", source: CAMPAIGNS };
    expect(await run("ana", "function.draft", draft)).toMatchObject({
      result: { connections: ["mail"] },
    });
    expect(said(await campaigns("ana", CHAT, true))).toContain(
      "until workspace.campaigns is published only a developer or an admin can run it",
    );
    expect(world.asked).toEqual([]);
    expect(said(await campaigns("omar", CHAT, true))).toBe("It ran.");
    expect(world.asked).toHaveLength(1);
  });

  it("works from a routine, and not from a script", async () => {
    await apis.publish("campaigns", CAMPAIGNS);
    expect(said(await campaigns("ana", SCHEDULE))).toBe("It ran.");
    const script: Surface = { name: "sandbox", within: CHAT };
    expect(said(await campaigns("ana", script))).toContain("run it by itself with function.run");
    expect(said(await run("omar", "connection.request", REQUEST, { surface: script }))).toContain(
      "Only a published function",
    );
    expect(world.asked).toHaveLength(1);
  });
});

describe("connection.request", () => {
  it("is also there for a developer or an admin to try a connection by hand", async () => {
    await run("omar", "connection.save", { ...MAIL, header: "X-Api-Key: {key}" });
    world.reply = () => new Response("no", { status: 401 });
    expect(await run("omar", "connection.request", REQUEST)).toMatchObject({
      result: { status: 401, text: "no" },
    });
    expect(world.asked[0]?.headers.get("x-api-key")).toBe(KEY);
    expect(said(await run("ana", "connection.request", REQUEST))).toStartWith("forbidden");
  });

  it("shows a developer or an admin in chat what a tool returns, cut short, and saves nothing", async () => {
    await run("omar", "connection.save", MAIL);
    world.reply = () => Response.json({ lists: ["VIP"], owner: "jo@customer.example" });
    const looked = await run("omar", "connection.request", REQUEST, { surface: CHAT });
    expect(JSON.stringify(looked)).toContain("VIP");
    expect(JSON.stringify(looked)).not.toContain("jo@customer.example");
    // An address the cut would split is blanked out first.
    world.reply = () =>
      new Response(`${"x".repeat(19_995)} jo@customer.example ${"y".repeat(9_000)}`);
    const long = JSON.stringify(
      await run("omar", "connection.request", REQUEST, { surface: CHAT }),
    );
    expect(long).toContain("Cut here: 20,000 of 29,");
    expect(long).not.toContain("jo@");
    expect(said(await run("ana", "connection.request", REQUEST, { surface: CHAT }))).toStartWith(
      "forbidden",
    );
    const post = { ...REQUEST, method: "POST" };
    expect(said(await run("omar", "connection.request", post, { surface: CHAT }))).toContain(
      "only reads",
    );
  });

  it("carries the headers saved with the key, unless the request sets its own", async () => {
    const headers = { revision: "2026-10-15" };
    await run("omar", "connection.save", { ...MAIL, headers });
    await run("omar", "connection.request", REQUEST);
    await run("omar", "connection.request", { ...REQUEST, headers: { Revision: "2026-11-15" } });
    expect(world.asked.map((each) => each.headers.get("revision"))).toEqual([
      "2026-10-15",
      "2026-11-15",
    ]);
    expect(await run("omar", "connection.list", {})).toMatchObject({
      result: { connections: [{ headers }] },
    });
    // None may carry a second key, or make a read do something else.
    for (const name of ["Authorization", "X-HTTP-Method-Override", "Host"]) {
      const other = { ...MAIL, connection: "other", headers: { [name]: "DELETE" } };
      expect(said(await run("omar", "connection.save", other))).toStartWith("invalid_input");
    }
  });

  it("says when the API gives no answer, without its error", async () => {
    await run("omar", "connection.save", MAIL);
    world.reply = () => {
      throw new Error(`socket hang up ${KEY}`);
    };
    expect(said(await run("omar", "connection.request", REQUEST))).toBe(
      "upstream: Mail didn't answer.",
    );
  });

  it("needs the web server", async () => {
    expect(said(await run("omar", "connection.list", {}, { connections: undefined }))).toContain(
      "needs Dipper's running web server",
    );
  });
});
