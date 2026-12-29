// Functions that read through an MCP server (concept/mcp-servers.md#in-a-function): as whoever runs
// them, with only the tools that run unasked, and never beside a connection. A made-up helpdesk
// answers, and a stand-in plays the sandbox.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Surface } from "../calls/caller.ts";
import type { Context } from "../command.ts";
import { sealWith } from "../keychain/seal.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { memoryMcpChoices } from "../mcp/choices.ts";
import { mcpAddresses } from "../mcp/oauth.ts";
import { mcpRecords } from "../mcp/records.ts";
import { liveMcpServers } from "../mcp/service.ts";
import { runCommand } from "../registry.ts";
import { returnedFixture } from "../functions/fixtures.ts";
import { FunctionResult } from "../functions/schema.ts";
import { RoutineView } from "../routines/schema.ts";
import { memoryStores } from "../stores.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { HELPDESK, Helpdesk } from "../test/mcp.ts";
import { CHAT, outsideApis, said, SCHEDULE } from "../test/outside-apis.ts";

const TICKETS = `"""Tickets about late orders."""
import dipper

def run():
    return dipper.mcp("helpdesk").call("search_tickets", {"query": "late"}).json()
`;
const NAME = "workspace.tickets";
const SEARCH = { server: "helpdesk", tool: "search_tickets", arguments: { query: "late" } };

async function setup() {
  const apis = await outsideApis();
  const desk = new Helpdesk({});
  const mcp = liveMcpServers({
    records: mcpRecords(memoryKeychain(), sealWith("a secret only this test uses, 32 chars")),
    fetch: desk.fetch,
    addresses: mcpAddresses("https://dipper.acme.com"),
  });
  const world: { calls: object[]; told: string[] } = { calls: [SEARCH], told: [] };
  const sandbox = fakeSandbox(async (side) => {
    if (!((await side.read()) ?? "").includes('"check":true')) {
      for (const each of world.calls) {
        side.write(callLine("mcp.read", each));
        world.told.push((await side.read()) ?? "");
      }
    }
    side.write(doneLine({ answer: JSON.stringify(returnedFixture()) }));
  });
  const more = { mcp, mcpChoices: memoryMcpChoices(), sandbox };
  const run = async (who: string, name: string, input: object, extra: Partial<Context> = {}) =>
    apis.run(who, name, input, { ...more, ...extra });
  const signIn = async (who: string) => {
    const started = await run(who, "mcp.signin.start", { server: "helpdesk", page: "mcp" });
    const url = /"url":"([^"]+)"/u.exec(JSON.stringify(started))?.[1] ?? "";
    expect(said(await run(who, "mcp.signin.finish", desk.agree(url)))).toBe("It ran.");
  };
  const add = { server: "helpdesk", title: "Helpdesk", url: HELPDESK };
  expect(said(await run("omar", "mcp.server.add", add))).toBe("It ran.");
  await apis.publish("tickets", TICKETS);
  const tickets = async (who: string, surface: Surface = CHAT, draft = false) =>
    run(who, "function.run", { name: NAME, draft }, { surface });
  return { ...apis, desk, world, more, run, signIn, tickets };
}

let on: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  on = await setup();
});

it("makes any number of calls, each with the sign-in of whoever runs it", async () => {
  const { desk, signIn, tickets, world } = on;
  await signIn("omar");
  await signIn("ana");
  world.calls = [SEARCH, { ...SEARCH, arguments: { query: "lost" } }, SEARCH];
  desk.answer = { text: "One found", structuredContent: { found: ["Ticket 12"] } };
  expect(said(await tickets("ana", SCHEDULE))).toBe("It ran.");
  expect(world.told[0]).toContain('"data":{"found":["Ticket 12"]}');
  expect(desk.calls.map(({ input }) => input)).toEqual([
    { query: "late" },
    { query: "lost" },
    { query: "late" },
  ]);
  expect(said(await tickets("omar"))).toBe("It ran.");
  const tokens = desk.calls.map(({ token }) => token);
  expect(new Set(tokens.slice(0, 3)).size).toBe(1);
  expect(tokens[3]).not.toBe(tokens[0]);
});

it("never borrows someone else's sign-in", async () => {
  await on.signIn("omar");
  await on.tickets("ana");
  expect(on.world.told[0]).toContain("Sign in to Helpdesk");
  expect(on.desk.calls).toEqual([]);
});

it("uses only tools that read and run unasked, by the stricter setting", async () => {
  const { desk, run, signIn, tickets, world } = on;
  await signIn("ana");
  // A change doesn't run even where the workspace lets it run unasked.
  await run("omar", "mcp.limit.set", { server: "helpdesk", changes: "allow" });
  world.calls = [{ server: "helpdesk", tool: "reply_ticket", arguments: { text: "Hi" } }];
  await tickets("ana");
  expect(world.told[0]).toContain("can make changes");
  world.calls = [SEARCH];
  await run("ana", "mcp.choice.set", { server: "helpdesk", reads: "ask" });
  await tickets("ana");
  expect(world.told[1]).toContain("Always allow");
  await run("omar", "mcp.limit.set", { server: "helpdesk", reads: "never" });
  await tickets("ana");
  expect(world.told[2]).toContain("forbidden");
  expect(desk.calls).toEqual([]);
});

it("reaches only the servers its source names", async () => {
  await on.signIn("omar");
  await on.publish("tickets", TICKETS.replace('"helpdesk"', '"other"'));
  await on.tickets("omar");
  expect(on.world.told[0]).toContain("Write the server's ID out");
  expect(on.desk.calls).toEqual([]);
});

it("can't also use a connection, which could send on what it read", async () => {
  await on.signIn("omar");
  await on.publish("tickets", `${TICKETS}\n    dipper.http("mail").get("/x")\n`);
  expect(said(await on.tickets("omar"))).toContain("can't use both");
  expect(on.desk.calls).toEqual([]);
});

it("isn't for the web API, Claude or ChatGPT, or a sign-in that only reads", async () => {
  await on.signIn("omar");
  const surfaces: Surface[] = [
    { name: "web", via: "session" },
    { name: "mcp", profile: "developer", scope: "write" },
    { name: "cli", via: "signin", scope: "read" },
  ];
  for (const surface of surfaces) {
    expect(said(await on.tickets("omar", surface))).toStartWith("forbidden");
  }
  expect(said(await on.tickets("omar", { name: "cli", via: "signin", scope: "write" }))).toBe(
    "It ran.",
  );
  expect(on.desk.calls).toHaveLength(1);
  expect(said(await on.run("omar", "mcp.read", SEARCH, { surface: CHAT }))).toStartWith(
    "unknown_command",
  );
});

it("runs as a draft for its author and whoever may publish it, and nobody else", async () => {
  await on.signIn("ana");
  await on.signIn("omar");
  expect(await on.run("ana", "function.draft", { name: NAME, source: TICKETS })).toMatchObject({
    result: { servers: ["helpdesk"] },
  });
  const draft = { kind: "function", name: NAME, version: 1 };
  expect(JSON.stringify(await on.run("omar", "draft.summary", draft))).toContain(
    "with the sign-in of whoever runs it: helpdesk.",
  );
  expect(said(await on.tickets("ana", CHAT, true))).toBe("It ran.");
  expect(said(await on.tickets("omar", CHAT, true))).toBe("It ran.");
  const [anas, omars] = on.desk.calls.map(({ token }) => token);
  expect(anas).not.toBe(omars);
  // One nobody has published, which li, another editor, can't see.
  const mine = { name: "workspace.mine", source: TICKETS };
  await on.run("ana", "function.draft", mine);
  const theirs = { name: mine.name, draft: true };
  expect(said(await on.run("li", "function.run", theirs, { surface: CHAT }))).toStartWith(
    "not_found",
  );
});

it("isn't for a routine of the workspace's with a lent sign-in", async () => {
  await on.signIn("omar");
  const context = on.as("omar", { ...on.more, surface: SCHEDULE });
  const person = { ...context.person, routine: "r1" };
  await runCommand("function.run", { name: NAME }, { ...context, person });
  expect(on.world.told[0]).toContain("the workspace owns");
  expect(on.desk.calls).toEqual([]);
});

describe("a routine that runs its owner's draft", () => {
  const MINE = "workspace.mine";
  const CHANGED = TICKETS.replace("late", "lost");
  const DAY = 24 * 3_600_000;

  async function drafted() {
    const { desk, run, signIn } = on;
    await signIn("ana");
    const stores = memoryStores((error) => {
      throw error;
    });
    let at = new Date("2026-11-18T13:30:00.000Z").getTime();
    const more = (surface: Surface = CHAT) => ({ ...stores, surface, now: () => new Date(at) });
    const save = async (who: string, source: string, version?: number) =>
      run(who, "function.draft", { name: MINE, source, version }, more());
    const codeNow = async () => {
      const input = { name: MINE, draft: true };
      const { code } = answer(FunctionResult, await run("ana", "function.run", input, more()));
      desk.calls.length = 0;
      return code;
    };
    const create = async (input: object, surface?: Surface) => {
      const task = { name: `function:${MINE}`, input: { draft: true, ...input } };
      const routine = { name: "Late orders", schedule: "0 9 * * *", task };
      return run("ana", "routine.create", routine, more(surface));
    };
    expect(said(await save("ana", TICKETS.trimEnd()))).toBe("It ran.");
    const nextDay = async (id: string) => {
      at += DAY;
      await dueRoutines(on.as("ana", { ...on.more, ...more() }), undefined, async (who) =>
        Promise.resolve(on.as(who.replace("@acme.com", ""), { ...on.more, ...more(SCHEDULE) })),
      );
      return (await stores.routines.get(id))?.state;
    };
    return { codeNow, create, more, nextDay, save };
  }

  it("runs the code they allowed, and pauses once it changes", async () => {
    const { codeNow, create, nextDay, save } = await drafted();
    const { id } = answer(RoutineView, await create({ code: await codeNow() }));
    expect(await nextDay(id)).toBe("active");
    expect(on.desk.calls).toHaveLength(1);
    expect(said(await save("ana", CHANGED, 1))).toBe("It ran.");
    expect(await nextDay(id)).toBe("paused");
    expect(on.desk.calls).toHaveLength(1);
  });

  it("pauses when a developer takes the draft over, with none of their code run", async () => {
    const { codeNow, create, nextDay, save } = await drafted();
    const { id } = answer(RoutineView, await create({ code: await codeNow() }));
    expect(said(await save("omar", CHANGED, 1))).toBe("It ran.");
    expect(await nextDay(id)).toBe("paused");
    expect(on.desk.calls).toEqual([]);
  });

  it("goes on when the same code is published", async () => {
    const { codeNow, create, more, nextDay } = await drafted();
    const { id } = answer(RoutineView, await create({ code: await codeNow() }));
    const publish = { kind: "function", name: MINE, version: 1 };
    expect(said(await on.run("omar", "draft.publish", publish, more()))).toBe("It ran.");
    expect(await nextDay(id)).toBe("active");
    expect(on.desk.calls).toHaveLength(1);
  });

  it("needs the code, as it is now", async () => {
    const { create } = await drafted();
    expect(said(await create({}))).toContain("give the code that returns");
    expect(said(await create({ code: "0123456789abcdef" }))).toContain("was changed since");
  });

  it("isn't set up from Claude or ChatGPT, for a draft or a published one", async () => {
    const { codeNow, create, more } = await drafted();
    const outside: Surface = { name: "mcp", profile: "developer", scope: "write" };
    const code = await codeNow();
    expect(said(await create({ code }, outside))).toContain("in Dipper's chat");
    const task = { name: `function:${NAME}`, input: {} };
    const routine = { name: "Late orders", schedule: "0 9 * * *", task };
    expect(said(await on.run("ana", "routine.create", routine, more(outside)))).toContain(
      "in Dipper's chat",
    );
  });
});
