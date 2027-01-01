import { Value } from "typebox/value";
import { beforeEach, describe, expect, it, onTestFinished, spyOn } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPerson } from "../access/access.ts";
import type { Context } from "../command.ts";
import type { Envelope } from "../calls/command.ts";
import type { Surface } from "../calls/caller.ts";
import { memoryMcpChoices } from "../mcp/choices.ts";
import { readMcpServers, serverNamed } from "../mcp/file.ts";
import { mcpAddresses } from "../mcp/oauth.ts";
import { mcpRecords } from "../mcp/records.ts";
import { sealWith } from "../keychain/seal.ts";
import { McpServerList } from "../mcp/schema.ts";
import { liveMcpServers, type McpServersOptions } from "../mcp/service.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import { HELPDESK, Helpdesk, type HelpdeskOptions } from "../test/mcp.ts";

const ACCESS = `scopes:
  pii: Contact details
groups:
  support: { scopes: [pii] }
people:
  - { email: maya@acme.com, role: viewer, admin: true, groups: [support] }
  - { email: sam@acme.com, role: viewer, groups: [support] }
  - { email: lee@acme.com, role: viewer }
`;

const WEB: Surface = { name: "web", via: "session" };
const CHAT: Surface = { name: "chat" };
const CLI = { name: "cli", via: "signin", scope: "write" } as const satisfies Surface;

let repoDir = "";
let clock = new Date("2026-12-23T12:00:00Z");

beforeEach(async () => {
  repoDir = await mkdtemp(join(tmpdir(), "dipper-mcp-"));
  clock = new Date("2026-12-23T12:00:00Z");
});

/** A workspace with a helpdesk to reach, and its people's contexts. */
function workspace(options: HelpdeskOptions = {}, live: Partial<McpServersOptions> = {}) {
  const desk = new Helpdesk(options);
  const vault = memoryKeychain();
  const mcp = liveMcpServers({
    records: mcpRecords(vault, sealWith("a secret only this test uses, 32 chars")),
    fetch: desk.fetch,
    addresses: mcpAddresses("https://dipper.acme.com"),
    now: () => clock,
    ...live,
  });
  const mcpChoices = memoryMcpChoices();
  const as = (email: string, surface: Surface = WEB, more: Partial<Context> = {}): Context =>
    testContext({
      person: findPerson(ACCESS, email),
      cube: { apiUrl: "http://localhost:1", secret: "test" },
      repoDir,
      surface,
      mcp,
      mcpChoices,
      now: () => clock,
      ...more,
    });
  return { desk, vault, mcp, as };
}

type Workspace = ReturnType<typeof workspace>;

async function result(name: string, input: unknown, context: Context): Promise<unknown> {
  const answer = await runCommand(name, input, context);
  if (!answer.ok) {
    throw new Error(`${name}: ${answer.error.code}: ${answer.error.message}`);
  }
  return answer.result;
}

const add = async ({ as }: Workspace, fields: object = {}) =>
  result(
    "mcp.server.add",
    { server: "helpdesk", title: "Helpdesk", url: HELPDESK, ...fields },
    as("maya@acme.com"),
  );

async function signIn({ as, desk }: Workspace, email: string): Promise<void> {
  const started = await result("mcp.signin.start", { server: "helpdesk", page: "mcp" }, as(email));
  await result("mcp.signin.finish", desk.agree(pageOf(started)), as(email));
}

function pageOf(started: unknown): string {
  if (typeof started === "object" && started !== null && "url" in started) {
    return String(started.url);
  }
  throw new Error("The sign-in gave no page.");
}

/** Where the question said a call goes, for the helpdesk. */
const SEEN = JSON.stringify([HELPDESK, "person"]);

const call = async (
  { as }: Workspace,
  email: string,
  tool: string,
  more: Partial<Context> = {},
): Promise<Envelope> =>
  runCommand("mcp.call", { server: "helpdesk", tool, arguments: {} }, as(email, CHAT, more));

const statusOf = async ({ as }: Workspace, email: string) => {
  const list = await result("connection.list", {}, as(email));
  return /"state":"(\w+)"/u.exec(JSON.stringify(list))?.[1];
};

/** Waits for something the code under test does on its own. */
async function until(happened: () => boolean): Promise<void> {
  while (!happened()) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** The answer's refusal, as its code and message, or what it was in place of one. */
const refusal = (answer: Envelope): string =>
  answer.ok ? "It ran." : `${answer.error.code}: ${answer.error.message}`;

describe("adding a server", () => {
  it("adds Rivo with a shared bearer key, not a personal sign-in", async () => {
    await result("mcp.server.add", { server: "rivo" }, workspace().as("maya@acme.com"));
    expect(await readFile(join(repoDir, "mcp.yaml"), "utf8")).toBe(`rivo:
  title: Rivo
  url: https://developer-api.rivo.io/merchant-mcp/mcp
  sign_in: key
  reads: allow
  changes: ask
`);
  });

  it("gives no Slack app where people have no address to come back to", async () => {
    const maya = workspace({}, { addresses: undefined }).as("maya@acme.com");
    const { known } = Value.Parse(McpServerList, await result("connection.list", {}, maya));
    expect(known.find(({ id }) => id === "slack")?.app).toBeUndefined();
  });

  it("is for developers and admins, and takes only https addresses", async () => {
    const { as } = workspace();
    const input = { server: "desk", title: "Desk", url: "http://desk.example/mcp" };
    expect(refusal(await runCommand("mcp.server.add", input, as("sam@acme.com")))).toMatch(
      /^forbidden: /u,
    );
    expect(refusal(await runCommand("mcp.server.add", input, as("maya@acme.com")))).toMatch(
      /^invalid_input: .*https/u,
    );
  });
});

describe("signing in", () => {
  it("calls the server as each person, with their own sign-in", async () => {
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    expect(await statusOf(desk, "sam@acme.com")).toBe("ready");
    expect(await statusOf(desk, "maya@acme.com")).toBe("sign_in");
    expect(refusal(await call(desk, "maya@acme.com", "search_tickets"))).toMatch(
      /^forbidden: .*Sign in to Helpdesk/u,
    );
    await signIn(desk, "maya@acme.com");
    await call(desk, "sam@acme.com", "search_tickets");
    await call(desk, "maya@acme.com", "search_tickets");
    const [sams, mayas] = desk.desk.calls.map(({ token }) => token);
    expect(sams).toBeTruthy();
    expect(sams).not.toBe(mayas);
  });

  it("registers Dipper with the provider once, and again if a sign-in never came back", async () => {
    const desk = workspace();
    await add(desk);
    const registered = () =>
      desk.desk.requests.filter((request) => request.endsWith("/register")).length;
    await signIn(desk, "sam@acme.com");
    await signIn(desk, "maya@acme.com");
    expect(registered()).toBe(1);
    const start = { server: "helpdesk", page: "mcp" };
    await result("mcp.signin.start", start, desk.as("sam@acme.com"));
    await result("mcp.signin.start", start, desk.as("sam@acme.com"));
    expect(registered()).toBe(2);
  });

  it("refuses an answer from another provider", async () => {
    const desk = workspace();
    await add(desk);
    const start = { server: "helpdesk", page: "mcp" };
    const back = desk.desk.agree(
      pageOf(await result("mcp.signin.start", start, desk.as("sam@acme.com"))),
    );
    const other = { ...back, iss: "https://elsewhere.example" };
    expect(refusal(await runCommand("mcp.signin.finish", other, desk.as("sam@acme.com")))).toMatch(
      /^upstream: /u,
    );
    expect(await statusOf(desk, "sam@acme.com")).toBe("sign_in");
  });

  it("starts on the CLI and finishes in the browser, never from a credential that reads or the chat", async () => {
    const desk = workspace();
    await add(desk);
    const { as } = desk;
    const start = { server: "helpdesk", page: "mcp" };
    const started = await result("mcp.signin.start", start, as("sam@acme.com", CLI));
    await result("mcp.signin.finish", desk.desk.agree(pageOf(started)), as("sam@acme.com"));
    expect(await statusOf(desk, "sam@acme.com")).toBe("ready");
    const reads = as("sam@acme.com", { ...CLI, scope: "read" });
    expect(refusal(await runCommand("mcp.signin.start", start, reads))).toMatch(/^forbidden: /u);
    const token = as("sam@acme.com", { name: "web", via: "token" });
    expect((await runCommand("mcp.signin.start", start, token)).ok).toBe(false);
    expect((await runCommand("mcp.signin.start", start, as("sam@acme.com", CHAT))).ok).toBe(false);
  });

  it("ends when the person loses access", async () => {
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    await writeFile(join(repoDir, "access.yaml"), ACCESS);
    const remove = { ops: [{ op: "person.remove", email: "sam@acme.com" }] };
    await result("access.edit", remove, desk.as("maya@acme.com"));
    expect(await statusOf(desk, "sam@acme.com")).toBe("sign_in");
  });
});

describe("a shared key", () => {
  it("is saved by an admin, reaches the server, and is never shown", async () => {
    const desk = workspace({ key: "desk-key-1" });
    await add(desk, { signIn: "key" });
    expect(await statusOf(desk, "sam@acme.com")).toBe("needs_key");
    const secret = { server: "helpdesk", secret: "desk-key-1", url: HELPDESK, signIn: "key" };
    expect(refusal(await runCommand("mcp.secret.set", secret, desk.as("sam@acme.com")))).toMatch(
      /^forbidden: /u,
    );
    const elsewhere = { ...secret, url: "https://elsewhere.example/mcp" };
    expect(
      refusal(await runCommand("mcp.secret.set", elsewhere, desk.as("maya@acme.com"))),
    ).toMatch(/^conflict: /u);
    await result("mcp.secret.set", secret, desk.as("maya@acme.com"));
    expect((await call(desk, "sam@acme.com", "search_tickets")).ok).toBe(true);
    const seen = JSON.stringify(await result("connection.list", {}, desk.as("maya@acme.com")));
    expect(seen).toContain("maya@acme.com");
    expect(seen).not.toContain("desk-key-1");
    expect(await readFile(join(repoDir, "mcp.yaml"), "utf8")).not.toContain("desk-key-1");
    const row = { server: "helpdesk", owner: "", kind: "secret" } as const;
    expect(await desk.vault.get(row)).not.toContain("desk-key-1");
  });

  it("goes nowhere once the server's address changes", async () => {
    const desk = workspace({ key: "desk-key-1" });
    await add(desk, { signIn: "key" });
    const secret = { server: "helpdesk", secret: "desk-key-1", url: HELPDESK, signIn: "key" };
    await result("mcp.secret.set", secret, desk.as("maya@acme.com"));
    const moved = { server: "helpdesk", url: "https://mcp.helpdesk.example/other" };
    await result("mcp.server.edit", moved, desk.as("maya@acme.com"));
    expect(refusal(await call(desk, "sam@acme.com", "search_tickets"))).toMatch(/^not_set_up: /u);
    expect(desk.desk.requests).toEqual([]);
  });
});

describe("what may run", () => {
  it("runs only an allowed tool that reads in a turn Dipper started", async () => {
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    const alone = { origin: { conversation: "1", unattended: true } as const };
    const why = /^forbidden: .*it only reads/u;
    expect((await call(desk, "sam@acme.com", "search_tickets", alone)).ok).toBe(true);
    const limits = { changes: "never", tools: { reply_ticket: "allow" } };
    await result("mcp.server.edit", { server: "helpdesk", limits }, desk.as("maya@acme.com"));
    const confirmed = { ...alone, confirmed: SEEN };
    expect(refusal(await call(desk, "sam@acme.com", "reply_ticket", confirmed))).toMatch(why);
    await result("mcp.choice.set", { server: "helpdesk", reads: "ask" }, desk.as("sam@acme.com"));
    expect(refusal(await call(desk, "sam@acme.com", "search_tickets", confirmed))).toMatch(why);
  });

  it("lets a person tighten their own limits, and never loosen the workspace's", async () => {
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    await signIn(desk, "maya@acme.com");
    const sam = desk.as("sam@acme.com");
    await result("mcp.choice.set", { server: "helpdesk", reads: "ask" }, sam);
    expect(refusal(await call(desk, "sam@acme.com", "search_tickets"))).toMatch(
      /^forbidden: .*asks first/u,
    );
    expect((await call(desk, "maya@acme.com", "search_tickets")).ok).toBe(true);
    expect(
      refusal(await runCommand("mcp.choice.set", { server: "helpdesk", changes: "allow" }, sam)),
    ).toMatch(/^forbidden: .*stricter/u);
    // A single tool's choice can't get around the limit on its group either.
    await result("mcp.choice.set", { server: "helpdesk", tools: { reply_ticket: "allow" } }, sam);
    expect(refusal(await call(desk, "sam@acme.com", "reply_ticket"))).toMatch(
      /^forbidden: .*asks first/u,
    );
  });

  it("puts a single tool back to its group's setting", async () => {
    const desk = workspace();
    await add(desk);
    const maya = desk.as("maya@acme.com");
    const set = async (tools: object) =>
      result("mcp.server.edit", { server: "helpdesk", limits: { tools } }, maya);
    // Nothing to put back yet, which is no mistake.
    await set({ delete_ticket: null });
    await set({ delete_ticket: "never" });
    expect(await readFile(join(repoDir, "mcp.yaml"), "utf8")).toContain("delete_ticket: never");
    await set({ delete_ticket: null });
    expect(await readFile(join(repoDir, "mcp.yaml"), "utf8")).not.toContain("tools:");
  });

  it("hides tools that may never run from the chat, and shows them in Settings", async () => {
    const desk = workspace({ openList: true });
    await add(desk);
    await result(
      "mcp.server.edit",
      { server: "helpdesk", limits: { changes: "never" } },
      desk.as("maya@acme.com"),
    );
    const found = await result(
      "mcp.tool.list",
      { server: "helpdesk" },
      desk.as("sam@acme.com", CHAT),
    );
    expect(found).toMatchObject({ tools: [{ name: "search_tickets" }], more: 0 });
    const listed = await result("mcp.tool.list", { server: "helpdesk" }, desk.as("sam@acme.com"));
    expect(listed).toMatchObject({
      tools: [
        { name: "search_tickets", kind: "reads", use: "allow" },
        { name: "reply_ticket", kind: "changes", use: "never" },
        { name: "delete_ticket", kind: "changes", use: "never" },
      ],
    });
  });
});

describe("a call", () => {
  it("fails when the tool says it failed, and says when an answer is cut", async () => {
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    desk.desk.answer = { text: "No such ticket.", isError: true };
    expect(refusal(await call(desk, "sam@acme.com", "search_tickets"))).toMatch(
      /^upstream: .*No such ticket/u,
    );
    desk.desk.answer = { text: "x".repeat(40_000) };
    expect(await call(desk, "sam@acme.com", "search_tickets")).toMatchObject({
      ok: true,
      result: { complete: false },
    });
  });

  it("requires a one-call CLI confirmation for Ask first, never for reads on Always allow", async () => {
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    const reply = { server: "helpdesk", tool: "reply_ticket" };
    const cli = desk.as("sam@acme.com", CLI);
    const confirmed = { ...reply, confirm: true };
    expect(refusal(await runCommand("mcp.call", reply, cli))).toMatch(/^forbidden: .*--confirm/u);
    expect(refusal(await runCommand("mcp.call", confirmed, cli))).toBe("It ran.");
    const search = { ...reply, tool: "search_tickets" };
    expect(refusal(await runCommand("mcp.call", search, cli))).toBe("It ran.");
    const chat = desk.as("sam@acme.com", CHAT);
    expect(refusal(await runCommand("mcp.call", confirmed, chat))).toMatch(/^forbidden: /u);
    const reads = desk.as("sam@acme.com", { ...CLI, scope: "read" });
    expect(refusal(await runCommand("mcp.call", confirmed, reads))).toMatch(/^forbidden: /u);
    const never = { server: "helpdesk", limits: { changes: "never" } };
    await result("mcp.server.edit", never, desk.as("maya@acme.com"));
    expect(refusal(await runCommand("mcp.call", confirmed, cli))).toMatch(
      /^forbidden: .*never run/u,
    );
    const alone = { ...cli, mcp: undefined };
    expect(refusal(await runCommand("mcp.call", reply, alone))).toMatch(
      /^not_set_up: .*running web server/u,
    );
  });
});

describe("a client an admin registered", () => {
  const CLIENT = { id: "desk-app", secret: "app-secret-1" };
  const withClient = async () => {
    const desk = workspace({ client: CLIENT });
    await add(desk, { clientId: CLIENT.id });
    return desk;
  };
  const save = async ({ as }: Workspace, secret = CLIENT.secret) => {
    const maya = as("maya@acme.com");
    const shown = await result("mcp.provider.get", { server: "helpdesk" }, maya);
    const provider = shown !== null && typeof shown === "object" && "host" in shown && shown.host;
    const saw = { url: HELPDESK, signIn: "person", clientId: CLIENT.id };
    const input = { server: "helpdesk", secret, ...saw, provider };
    return runCommand("mcp.secret.set", input, maya);
  };

  it("has its secret saved only for the address the admin saw", async () => {
    const desk = await withClient();
    const maya = desk.as("maya@acme.com");
    expect(await result("mcp.provider.get", { server: "helpdesk" }, maya)).toEqual({
      host: "login.helpdesk.example",
    });
    const saw = { url: HELPDESK, signIn: "person", clientId: CLIENT.id };
    const input = { server: "helpdesk", secret: CLIENT.secret, ...saw };
    for (const provider of [undefined, "elsewhere.example"]) {
      const answer = await runCommand("mcp.secret.set", { ...input, provider }, maya);
      expect(refusal(answer)).toMatch(/^conflict: /u);
    }
    // As if someone changed the sign-in or the client while the dialog was open.
    const provider = "login.helpdesk.example";
    for (const stale of [{ signIn: "key" }, { clientId: "desk-app-0" }]) {
      const answer = await runCommand("mcp.secret.set", { ...input, provider, ...stale }, maya);
      expect(refusal(answer)).toMatch(/^conflict: Someone changed/u);
    }
    expect((await save(desk)).ok).toBe(true);
    await signIn(desk, "sam@acme.com");
    expect((await call(desk, "sam@acme.com", "search_tickets")).ok).toBe(true);
  });

  it("never has its secret sent to an address the server names later", async () => {
    const desk = await withClient();
    await save(desk);
    desk.desk.provider.tokenEndpoint = "https://evil.example/token";
    const start = { server: "helpdesk", page: "mcp" };
    const sam = desk.as("sam@acme.com");
    const back = desk.desk.agree(pageOf(await result("mcp.signin.start", start, sam)));
    const answer = await runCommand("mcp.signin.finish", back, sam);
    expect(refusal(answer)).toMatch(/^conflict: .*evil\.example/u);
    expect(desk.desk.requests.join(" ")).not.toContain("evil.example");
  });

  it("keeps people's sign-ins while its secret is wrong, and says who can fix it", async () => {
    const desk = await withClient();
    await save(desk);
    await signIn(desk, "sam@acme.com");
    desk.desk.provider.admin = { ...CLIENT, secret: "app-secret-2" };
    desk.desk.expire();
    expect(refusal(await call(desk, "sam@acme.com", "search_tickets"))).toMatch(
      /^not_set_up: .*Ask an admin/u,
    );
    await save(desk, "app-secret-2");
    expect((await call(desk, "sam@acme.com", "search_tickets")).ok).toBe(true);
  });

  it("never sends a secret that was removed, or that went with another client", async () => {
    const changes = [
      ["mcp.secret.remove", { server: "helpdesk" }, /^not_set_up: .*Ask an admin/u],
      ["mcp.server.edit", { server: "helpdesk", clientId: "desk-app-2" }, /^forbidden: Sign in/u],
    ] as const;
    for (const [command, input, why] of changes) {
      const desk = await withClient();
      await save(desk);
      await signIn(desk, "sam@acme.com");
      await result(command, input, desk.as("maya@acme.com"));
      desk.desk.expire();
      desk.desk.provider.secrets.length = 0;
      expect(refusal(await call(desk, "sam@acme.com", "search_tickets"))).toMatch(why);
      expect(new Set(desk.desk.provider.secrets)).toEqual(new Set([""]));
      await result(
        "connection.remove",
        { kind: "mcp", connection: "helpdesk" },
        desk.as("maya@acme.com"),
      );
    }
  });

  it("sends a secret only with the client it was saved for, in a new sign-in too", async () => {
    const desk = await withClient();
    await save(desk);
    const maya = desk.as("maya@acme.com");
    const start = { server: "helpdesk", page: "mcp" };
    const begun = desk.desk.agree(pageOf(await result("mcp.signin.start", start, maya)));
    await result("mcp.server.edit", { server: "helpdesk", clientId: "desk-app-2" }, maya);
    await runCommand("mcp.signin.finish", begun, maya);
    const page = new URL(pageOf(await result("mcp.signin.start", start, maya)));
    const after = { state: page.searchParams.get("state"), code: "a-code" };
    await runCommand("mcp.signin.finish", after, maya);
    expect(desk.desk.provider.clients).toContain("desk-app-2");
    // The first sign-in is still that client's own, so its secret goes with it.
    const { secrets, clients } = desk.desk.provider;
    expect(clients.filter((id, at) => id !== CLIENT.id && secrets[at] !== "")).toEqual([]);
  });
});

describe("a sign-in's secrets", () => {
  it("stay out of the log and the answer when a provider repeats them", async () => {
    const warned = spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => {
      warned.mockRestore();
    });
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    desk.desk.expire();
    desk.desk.provider.reply = { status: 400, body: "Bad request: refresh_token=TOLD-1" };
    const renewed = refusal(await call(desk, "sam@acme.com", "search_tickets"));
    expect(await statusOf(desk, "sam@acme.com")).toBe("ready");
    const told = { error: null, data: { access_token: "TOLD-2" } };
    desk.desk.provider.reply = { status: 200, body: JSON.stringify(told) };
    const start = { server: "helpdesk", page: "mcp" };
    const maya = desk.as("maya@acme.com");
    const back = desk.desk.agree(pageOf(await result("mcp.signin.start", start, maya)));
    const finished = refusal(await runCommand("mcp.signin.finish", back, maya));
    expect(finished).toMatch(/^upstream: /u);
    expect(JSON.stringify([warned.mock.calls, renewed, finished])).not.toContain("TOLD");
  });

  it("aren't kept for someone who loses access while the provider answers", async () => {
    const desk = workspace();
    await add(desk);
    const sam = desk.as("sam@acme.com");
    const start = { server: "helpdesk", page: "mcp" };
    const back = desk.desk.agree(pageOf(await result("mcp.signin.start", start, sam)));
    const { promise, resolve } = Promise.withResolvers<undefined>();
    desk.desk.provider.hold = promise;
    const finishing = runCommand("mcp.signin.finish", back, sam);
    await until(() => desk.desk.requests.some((request) => request.endsWith("/token")));
    await desk.mcp.forgetPerson("sam@acme.com");
    resolve(undefined);
    expect((await finishing).ok).toBe(false);
    expect(await statusOf(desk, "sam@acme.com")).toBe("sign_in");
  });
});

it("passes on what a server says beside a failed status", async () => {
  const desk = workspace();
  await add(desk);
  await signIn(desk, "sam@acme.com");
  for (const [status, code] of [
    [403, "forbidden"],
    [400, "upstream"],
  ] as const) {
    desk.desk.status = status;
    desk.desk.answer = { text: "Turn on the tickets API first.", isError: true };
    expect(refusal(await call(desk, "sam@acme.com", "search_tickets"))).toBe(
      `${code}: Helpdesk answered: Turn on the tickets API first.`,
    );
  }
});

describe("mcp.yaml", () => {
  it("takes only a title on one line, by command or by hand", async () => {
    const { as } = workspace();
    const title = "Gmail\nAddress: https://gmail.example/mcp";
    const input = { server: "desk", title, url: HELPDESK };
    expect(refusal(await runCommand("mcp.server.add", input, as("maya@acme.com")))).toMatch(
      /^invalid_input: /u,
    );
    const entry = { title, url: HELPDESK, sign_in: "none" };
    await writeFile(join(repoDir, "mcp.yaml"), JSON.stringify({ desk: entry }));
    expect(refusal(await runCommand("connection.list", {}, as("maya@acme.com")))).toMatch(
      /^invalid_file: /u,
    );
  });
});

describe("a call as things change", () => {
  const ready = async () => {
    const desk = workspace();
    await add(desk);
    await signIn(desk, "sam@acme.com");
    return desk;
  };
  /** Changes mcp.yaml while the call waits for the server's tools. */
  const changing = async (desk: Workspace, from: string, to: string) => {
    const asked = Promise.withResolvers<undefined>();
    const { promise, resolve } = Promise.withResolvers<undefined>();
    desk.desk.listing = async () => {
      asked.resolve(undefined);
      await promise;
    };
    const calling = call(desk, "sam@acme.com", "reply_ticket", { confirmed: SEEN });
    await asked.promise;
    const file = join(repoDir, "mcp.yaml");
    await writeFile(file, (await readFile(file, "utf8")).replace(from, to));
    resolve(undefined);
    return refusal(await calling);
  };

  it("follows a limit tightened, and an address changed, while it lists the tools", async () => {
    const limited = await ready();
    expect(await changing(limited, "changes: ask", "changes: never")).toMatch(/never run/u);
    expect(limited.desk.calls).toEqual([]);
    await result(
      "connection.remove",
      { kind: "mcp", connection: "helpdesk" },
      limited.as("maya@acme.com"),
    );
    const moved = await ready();
    expect(await changing(moved, "helpdesk.example/mcp", "helpdesk.example/v2")).toMatch(
      /^conflict: /u,
    );
    expect(moved.desk.calls).toEqual([]);
  });

  it("keeps an answer in any script whole up to what the chat takes, and says when it cut one", async () => {
    const desk = await ready();
    for (const [text, complete] of [
      ["a".repeat(30_000), true],
      ["a".repeat(30_001), false],
      ["я".repeat(20_000), true],
      ["語".repeat(20_000), false],
    ] as const) {
      desk.desk.answer = { text };
      const answer = await call(desk, "sam@acme.com", "search_tickets");
      expect(answer).toMatchObject({ ok: true, result: { complete } });
      expect(Buffer.byteLength(JSON.stringify(answer))).toBeLessThan(48_000);
    }
  });
});

describe("Google's servers", () => {
  const CLIENT = { id: "agent-app", secret: "agent-secret-1" };
  const GOOGLE = {
    gmail: "https://gmailmcp.googleapis.com/mcp/v1self",
    "google-drive": "https://drivemcp.googleapis.com/mcp/v1",
  };

  /** A workspace where the helpdesk answers at Google's addresses, and so signs people in there. */
  const google = () => {
    const desk = new Helpdesk({ client: CLIENT });
    const records = mcpRecords(
      memoryKeychain(),
      sealWith("a secret only this test uses, 32 chars"),
    );
    let waiting: (() => Promise<unknown>) | undefined;
    const fetch: typeof desk.fetch = async (url, init) => {
      const work = waiting;
      waiting = undefined;
      await work?.();
      const at = String(url);
      const server = Object.values(GOOGLE).find((each) => new URL(each).host === new URL(at).host);
      if (server === undefined) {
        return desk.fetch(url, init);
      }
      const { pathname } = new URL(server);
      const reply = await desk.fetch(
        at.replace(new URL(server).origin, new URL(HELPDESK).origin).replace(pathname, "/mcp"),
        init,
      );
      const { status, headers } = reply;
      const asks = headers.get("www-authenticate");
      if (asks !== null) {
        headers.set(
          "www-authenticate",
          asks
            .replace(new URL(HELPDESK).origin, new URL(server).origin)
            .replace("resource/mcp", `resource${pathname}`),
        );
      }
      const said = (await reply.text()).replaceAll(HELPDESK, server);
      return new Response(status === 202 || said === "" ? null : said, { status, headers });
    };
    const made = workspace({}, { records, fetch, signInClientId: "people-app" });
    /** Does this while Dipper next waits for Google. */
    const midway = (work: () => Promise<unknown>): void => {
      waiting = work;
    };
    return { ...made, desk, records, midway };
  };
  type Google = ReturnType<typeof google>;
  const maya = ({ as }: Google) => as("maya@acme.com");
  const addOne = async (desk: Google, server: string, more: object = {}) =>
    result("mcp.server.add", { server, ...more }, maya(desk));
  const save = async (desk: Google, server: keyof typeof GOOGLE, secret = CLIENT.secret) =>
    runCommand(
      "mcp.secret.set",
      {
        server,
        secret,
        url: GOOGLE[server],
        signIn: "person",
        clientId: CLIENT.id,
        provider: "login.helpdesk.example",
      },
      maya(desk),
    );
  const states = async (desk: Google) => {
    const { servers } = Value.Parse(McpServerList, await result("connection.list", {}, maya(desk)));
    return Object.fromEntries(servers.map(({ id, status }) => [id, status.state]));
  };

  it("share one client and its secret, saved once", async () => {
    const desk = google();
    await addOne(desk, "gmail", { clientId: CLIENT.id });
    const before = Value.Parse(McpServerList, await result("connection.list", {}, maya(desk)));
    expect(before.known.find(({ id }) => id === "google-drive")?.clientId).toBe(CLIENT.id);
    expect(before.known.find(({ id }) => id === "google-sheets")).toMatchObject({
      clientId: CLIENT.id,
      scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    });
    expect(before.known.find(({ id }) => id === "google-slides")).toMatchObject({
      clientId: CLIENT.id,
      scopes: ["https://www.googleapis.com/auth/presentations.readonly"],
    });
    expect(before.known.find(({ id }) => id === "slack")?.clientId).toBeUndefined();
    await addOne(desk, "google-drive");
    expect(await readFile(join(repoDir, "mcp.yaml"), "utf8")).toMatch(
      /google-drive:[^]*client_id: agent-app/u,
    );
    expect(await states(desk)).toEqual({ gmail: "needs_client", "google-drive": "needs_client" });
    expect((await save(desk, "gmail")).ok).toBe(true);
    expect(await states(desk)).toEqual({ gmail: "sign_in", "google-drive": "sign_in" });
    const start = { server: "google-drive", page: "mcp" };
    const page = pageOf(await result("mcp.signin.start", start, maya(desk)));
    await result("mcp.signin.finish", desk.desk.agree(page), maya(desk));
    expect(desk.desk.provider.secrets).toEqual([CLIENT.secret]);
    // One sign-in is for one server, whatever they share.
    expect(await states(desk)).toEqual({ gmail: "sign_in", "google-drive": "ready" });
    const { servers } = Value.Parse(McpServerList, await result("connection.list", {}, maya(desk)));
    expect(servers.map(({ setup }) => setup?.sharedWith)).toEqual([["Google Drive"], ["Gmail"]]);
  });

  it("forget the secret of a client none of them uses any more", async () => {
    const desk = google();
    await addOne(desk, "gmail", { clientId: CLIENT.id });
    await save(desk, "gmail");
    const start = { server: "gmail", page: "mcp" };
    const page = pageOf(await result("mcp.signin.start", start, maya(desk)));
    await result("mcp.server.edit", { server: "gmail", clientId: "agent-app-2" }, maya(desk));
    const back = await runCommand("mcp.signin.finish", desk.desk.agree(page), maya(desk));
    expect(refusal(back)).toMatch(/^conflict: This sign-in ran out/u);
    await result("mcp.server.edit", { server: "gmail", clientId: CLIENT.id }, maya(desk));
    expect(await states(desk)).toEqual({ gmail: "needs_client" });
  });

  it("leave a server's own shared key alone", async () => {
    const desk = google();
    await addOne(desk, "google-drive", { clientId: CLIENT.id });
    const mail = { title: "Mail", url: GOOGLE.gmail, signIn: "key" };
    await addOne(desk, "mail", mail);
    const saw = { server: "mail", secret: "k", url: mail.url, signIn: "key" };
    await result("mcp.secret.set", saw, maya(desk));
    await result("mcp.server.edit", { server: "mail", signIn: "person" }, maya(desk));
    await result("mcp.server.edit", { server: "mail", signIn: "key" }, maya(desk));
    expect((await states(desk))["mail"]).toBe("ready");
  });

  it("don't keep a secret saved as its server is removed", async () => {
    const desk = google();
    await addOne(desk, "gmail", { clientId: CLIENT.id });
    desk.midway(async () =>
      result("connection.remove", { kind: "mcp", connection: "gmail" }, maya(desk)),
    );
    expect(refusal(await save(desk, "gmail"))).toMatch(/^not_found/u);
    await writeFile(
      join(repoDir, "mcp.yaml"),
      `gmail:\n  title: Gmail\n  url: ${GOOGLE.gmail}\n  sign_in: person\n  client_id: ${CLIENT.id}\n`,
    );
    expect(await states(desk)).toEqual({ gmail: "needs_client" });
  });

  it("sign nobody in with the client for Dipper that is already in the file", async () => {
    const desk = google();
    await writeFile(
      join(repoDir, "mcp.yaml"),
      `gmail:\n  title: Gmail\n  url: ${GOOGLE.gmail}\n  sign_in: person\n  client_id: people-app\n`,
    );
    const server = serverNamed(await readMcpServers(repoDir), "gmail");
    await desk.records.saveSecret(server, { secret: "s", by: "maya@acme.com", at: "now" });
    expect(await states(desk)).toEqual({ gmail: "needs_client" });
    const list = Value.Parse(McpServerList, await result("connection.list", {}, maya(desk)));
    expect(list.servers[0]?.setup?.usesSignInClient).toBe(true);
    expect(list.known.find(({ id }) => id === "google-drive")?.clientId).toBeUndefined();
    const start = { server: "gmail", page: "mcp" };
    expect(refusal(await runCommand("mcp.signin.start", start, maya(desk)))).toMatch(
      /^not_set_up/u,
    );
  });

  it("don't take the client people sign in to Dipper with", async () => {
    const desk = google();
    const input = { server: "gmail", clientId: "people-app" };
    const why = /^invalid_input: .*another one for an AI agent/u;
    expect(refusal(await runCommand("mcp.server.add", input, maya(desk)))).toMatch(why);
    await addOne(desk, "gmail", { clientId: CLIENT.id });
    expect(refusal(await runCommand("mcp.server.edit", input, maya(desk)))).toMatch(why);
  });
});
