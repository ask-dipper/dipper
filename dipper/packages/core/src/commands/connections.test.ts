// connection.* and functions that read through one (concept/connections.md): who may save a key and
// use it, and that it never comes back. A stand-in plays the outside API, and another the sandbox.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { Envelope } from "../calls/command.ts";
import type { Surface } from "../calls/caller.ts";
import { connectionsOver } from "../connections/service.ts";
import { memoryDrafts } from "../drafts/store.ts";
import { returnedFixture } from "../functions/fixtures.ts";
import { sealedRecords } from "../keychain/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { runCommand } from "../registry.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { clientRepo, contextIn } from "../test/client-repo.ts";
import { openDraftStores } from "./draft.ts";

const KEY = "mail-key/123+456=";
const URL_ = "https://api.mail.example/v1";
const WEB: Surface = { name: "web", via: "session" };
const CHAT: Surface = { name: "chat" };
const MAIL = { connection: "mail", title: "Mail", url: URL_, key: KEY };
const CAMPAIGNS = `"""Campaigns the mail tool sent."""
import dipper

def run():
    return dipper.http("mail").get("/campaigns").json()
`;

let repoDir: string;
let keychain: ReturnType<typeof memoryKeychain>;
let asked: Request[];
let answer: () => Response;
let draftStores: ReturnType<typeof openDraftStores>;
/** What the function's run asked Dipper, and what it was told. */
let request: object;
let told: string;

beforeEach(async () => {
  repoDir = await clientRepo(true);
  keychain = memoryKeychain();
  draftStores = openDraftStores(memoryDrafts);
  asked = [];
  answer = () => Response.json({ data: [] });
  request = { connection: "mail", path: "/campaigns" };
  told = "";
});

const connections = (secret = "a secret only this test uses, 32 chars") =>
  connectionsOver(sealedRecords(keychain, sealWith(secret)), async (url, init) => {
    asked.push(new Request(url, init));
    return Promise.resolve(answer());
  });

const sandbox = fakeSandbox(async (run) => {
  // function.draft only loads the function, and doesn't run it.
  if (!((await run.read()) ?? "").includes('"check":true')) {
    run.write(callLine("connection.read", request));
    told = (await run.read()) ?? "";
  }
  run.write(doneLine({ answer: JSON.stringify(returnedFixture()) }));
});

/** Runs the command as one of the repo's people: ana and li are editors, omar a developer. */
const run = async (
  person: string,
  name: string,
  input: object,
  more: Partial<Context> = {},
): Promise<Envelope> =>
  runCommand(name, input, {
    ...contextIn(repoDir, `${person}@acme.com`, { apiUrl: "http://localhost:1", secret: "test" }),
    surface: WEB,
    connections: connections(),
    draftStores,
    sandbox,
    ...more,
  });

const said = (envelope: Envelope): string =>
  envelope.ok ? "It ran." : `${envelope.error.code}: ${envelope.error.message}`;

async function published(name: string, source: string): Promise<void> {
  await mkdir(join(repoDir, "functions"), { recursive: true });
  await writeFile(join(repoDir, "functions", `${name}.py`), source);
}

const campaigns = async (person: string, surface: Surface = CHAT, draft = false) =>
  run(person, "function.run", { name: "workspace.campaigns", draft }, { surface });

describe("saving a connection", () => {
  it("keeps the key sealed, and no command gives it back", async () => {
    await published("campaigns", CAMPAIGNS);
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
    expect(await keychain.get(row)).toBeString();
    expect(await keychain.get(row)).not.toContain(KEY);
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
    const { key, ...without } = moved;
    expect(said(await run("omar", "connection.save", { ...without, replace: true }))).toStartWith(
      "invalid_input",
    );
    expect(said(await run("omar", "connection.save", { ...moved, replace: true }))).toBe("It ran.");
  });

  it("lists one whose key can't be opened any more, and lets someone save it again", async () => {
    await run("omar", "connection.save", MAIL);
    const changed = { connections: connections("another secret, also 32 characters") };
    expect(await run("omar", "connection.list", {}, changed)).toMatchObject({
      result: { connections: [], unreadable: ["mail"], canSave: true },
    });
    expect(said(await run("omar", "connection.read", request, changed))).toStartWith("not_found");
    await run("omar", "connection.remove", { connection: "mail" }, changed);
    expect(await run("omar", "connection.list", {}, changed)).toMatchObject({
      result: { unreadable: [] },
    });
  });
});

describe("a function that reads an outside API", () => {
  beforeEach(async () => {
    await run("omar", "connection.save", MAIL);
  });

  it("is run by anyone, with the key added by Dipper and taken out of the answer", async () => {
    await published("campaigns", CAMPAIGNS);
    answer = () =>
      Response.json(
        { data: ["Spring"], you: `Bearer ${KEY}`, link: encodeURIComponent(KEY), raw: btoa(KEY) },
        { headers: { "set-cookie": "session=1", "x-key": KEY, "x-page": "2" } },
      );
    // sam only views.
    expect(said(await campaigns("sam"))).toBe("It ran.");
    expect(asked.map(({ method, url }) => [method, url])).toEqual([["GET", `${URL_}/campaigns`]]);
    expect(asked[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(asked[0]?.redirect).toBe("manual");
    expect(told).toContain("Spring");
    expect(told).toContain('"x-page":"2"');
    expect(told).not.toContain("session=1");
    for (const form of [KEY, encodeURIComponent(KEY), btoa(KEY)]) {
      expect(told).not.toContain(form);
    }
  });

  it("can only read", async () => {
    await published("campaigns", CAMPAIGNS);
    request = { connection: "mail", method: "POST", path: "/campaigns", json: { name: "New" } };
    expect(said(await campaigns("omar"))).toBe("It ran.");
    expect(told).toContain("only reads, so it can't POST to /campaigns");
    expect(asked).toEqual([]);
  });

  it("reaches only the connections its source names", async () => {
    await published("campaigns", CAMPAIGNS);
    await run("omar", "connection.save", { ...MAIL, connection: "ads" });
    request = { connection: "ads", path: "/spend" };
    await campaigns("omar");
    expect(told).toContain("Write the connection's ID out");
    expect(asked).toEqual([]);
  });

  it("is tried as a draft only by someone who may publish it", async () => {
    const draft = { name: "workspace.campaigns", source: CAMPAIGNS };
    expect(await run("ana", "function.draft", draft)).toMatchObject({
      result: { connections: ["mail"] },
    });
    expect(said(await campaigns("ana", CHAT, true))).toContain(
      "until workspace.campaigns is published only a developer or an admin can run it",
    );
    expect(asked).toEqual([]);
    expect(said(await campaigns("omar", CHAT, true))).toBe("It ran.");
    expect(asked).toHaveLength(1);
  });

  it("works from a routine, and not from a script", async () => {
    await published("campaigns", CAMPAIGNS);
    expect(said(await campaigns("ana", { name: "schedule" }))).toBe("It ran.");
    const script: Surface = { name: "sandbox", within: CHAT };
    expect(said(await campaigns("ana", script))).toContain("run it by itself with function.run");
    expect(said(await run("omar", "connection.read", request, { surface: script }))).toContain(
      "Only a published function",
    );
    expect(asked).toHaveLength(1);
  });
});

describe("connection.read", () => {
  it("is also there for a developer or an admin to try a connection by hand", async () => {
    await run("omar", "connection.save", { ...MAIL, header: "X-Api-Key: {key}" });
    answer = () => new Response("no", { status: 401 });
    expect(await run("omar", "connection.read", request)).toMatchObject({
      result: { status: 401, text: "no" },
    });
    expect(asked[0]?.headers.get("x-api-key")).toBe(KEY);
    expect(said(await run("ana", "connection.read", request))).toStartWith("forbidden");
  });

  it("shows a developer or an admin in chat what a tool returns, cut short, and saves nothing", async () => {
    await run("omar", "connection.save", MAIL);
    answer = () => Response.json({ lists: ["VIP"], owner: "jo@customer.example" });
    const looked = await run("omar", "connection.read", request, { surface: CHAT });
    expect(JSON.stringify(looked)).toContain("VIP");
    expect(JSON.stringify(looked)).not.toContain("jo@customer.example");
    // An address the cut would split is blanked out first.
    answer = () => new Response(`${"x".repeat(19_995)} jo@customer.example ${"y".repeat(9_000)}`);
    const long = JSON.stringify(await run("omar", "connection.read", request, { surface: CHAT }));
    expect(long).toContain("Cut here: 20,000 of 29,");
    expect(long).not.toContain("jo@");
    expect(said(await run("ana", "connection.read", request, { surface: CHAT }))).toStartWith(
      "forbidden",
    );
    const post = { ...request, method: "POST" };
    expect(said(await run("omar", "connection.read", post, { surface: CHAT }))).toContain(
      "only reads",
    );
  });

  it("says when the API gives no answer, without its error", async () => {
    await run("omar", "connection.save", MAIL);
    answer = () => {
      throw new Error(`socket hang up ${KEY}`);
    };
    expect(said(await run("omar", "connection.read", request))).toBe(
      "upstream: Mail didn't answer.",
    );
  });

  it("needs the web server", async () => {
    expect(said(await run("omar", "connection.list", {}, { connections: undefined }))).toContain(
      "needs Dipper's running web server",
    );
  });
});
