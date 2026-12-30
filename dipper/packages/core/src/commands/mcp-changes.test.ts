// Changes through an MCP server's tools (concept/mcp-servers.md#in-a-function): held until a person
// says yes, made as whoever runs the function, and written in the record connections have. And who
// may use a server at all.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Surface } from "../calls/caller.ts";
import { FunctionResult } from "../functions/schema.ts";
import { HELPDESK } from "../test/mcp.ts";
import { mcpFunctions } from "../test/mcp-functions.ts";
import { CHAT, said, SCHEDULE } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";

const NAME = "workspace.reply";
const REPLY = `"""Replies to late orders."""
import dipper

def run():
    dipper.mcp("helpdesk").change("reply_ticket", {"text": "Hi"})
`;
const HI = { server: "helpdesk", tool: "reply_ticket", arguments: { text: "Hi" } };
const LINE = 'helpdesk reply_ticket at mcp.helpdesk.example, with your own sign-in, {"text":"Hi"}';

let on: Awaited<ReturnType<typeof mcpFunctions>>;
beforeEach(async () => {
  on = await mcpFunctions();
  await on.publish("reply", REPLY);
  on.world.asks = "mcp.change";
  on.world.calls = [HI];
});

const runIt = async (who: string, surface: Surface = CHAT) =>
  on.run(who, "function.run", { name: NAME }, { surface });
const shown = async (who = "ana") => {
  const { changes } = answer(FunctionResult, await runIt(who));
  if (changes === undefined) {
    throw new Error("It listed no changes.");
  }
  return changes;
};
const apply = async (who: string, input: object, surface: Surface = CHAT) =>
  on.run(who, "function.apply", { name: NAME, ...input }, { surface });
const record = async (input: object = {}) => on.run("omar", "connection.changes", input);
const limit = async (uses: object) =>
  on.run("omar", "mcp.limit.set", { server: "helpdesk", ...uses });

describe("a change a function asks for", () => {
  it("waits, is listed, and is made once, as whoever says yes", async () => {
    await on.signIn("omar");
    await on.signIn("ana");
    const { code, seen, requests } = await shown();
    expect(on.world.told[0]).toContain('"held":true');
    expect(requests).toEqual([LINE]);
    expect(on.desk.calls).toEqual([]);
    expect(await apply("ana", { code, seen })).toMatchObject({
      result: { changes: [{ state: "done" }], unsent: 0 },
    });
    expect(on.desk.calls.map(({ tool, input }) => [tool, input])).toEqual([
      ["reply_ticket", { text: "Hi" }],
    ]);
    // Another person's yes goes out with their own sign-in.
    const theirs = await shown("omar");
    expect(said(await apply("omar", { code: theirs.code, seen: theirs.seen }))).toBe("It ran.");
    const [anas, omars] = on.desk.calls.map(({ token }) => token);
    expect(anas).not.toBe(omars);
  });

  it("isn't made when the list differs from what was seen", async () => {
    await on.signIn("ana");
    const { code, seen } = await shown();
    on.world.calls = [{ ...HI, arguments: { text: "Bye" } }];
    expect(said(await apply("ana", { code, seen }))).toStartWith("conflict");
    expect(on.desk.calls).toEqual([]);
  });

  it("is refused by a limit, and for a tool that only reads", async () => {
    await on.signIn("ana");
    on.world.calls = [{ ...HI, tool: "search_tickets", arguments: { query: "late" } }];
    await runIt("ana");
    expect(on.world.told.at(-1)).toContain("only reads");
    on.world.calls = [HI];
    await limit({ changes: "never" });
    await runIt("ana");
    expect(on.world.told.at(-1)).toContain("may never run");
    expect(on.desk.calls).toEqual([]);
  });

  it("runs in a routine only where the tool is set to Always allow", async () => {
    await on.signIn("ana");
    const { code } = await shown();
    await apply("ana", { code }, SCHEDULE);
    expect(on.world.told.at(-1)).toContain("asks first");
    expect(on.desk.calls).toEqual([]);
    await limit({ changes: "allow" });
    expect(said(await apply("ana", { code }, SCHEDULE))).toBe("It ran.");
    expect(on.desk.calls).toHaveLength(1);
  });

  it("has to be written out in the source, server and all", async () => {
    await on.signIn("ana");
    await on.publish("reply", REPLY.replace("change(", "call("));
    await runIt("ana");
    expect(on.world.told.at(-1)).toContain("out in the function");
    await on.publish("reply", REPLY.replace('"helpdesk"', '"other"'));
    await runIt("ana");
    expect(on.world.told.at(-1)).toContain("Write the server's ID out");
  });

  it("says when the server refused it, and when nobody can tell", async () => {
    await on.signIn("ana");
    const { code, seen } = await shown();
    on.desk.answer = { text: "Ticket closed", isError: true };
    expect(said(await apply("ana", { code, seen }))).toContain("refused every change");
    on.desk.status = 500;
    expect(said(await apply("ana", { code, seen }))).toStartWith("unsure");
    expect(await record()).toMatchObject({
      result: { changes: [{ state: "unknown" }, { state: "failed" }] },
    });
  });
});

describe("the record", () => {
  it("holds a function's changes and the chat's in one list, and no reads", async () => {
    await on.signIn("ana");
    const { code, seen } = await shown();
    await apply("ana", { code, seen });
    const search = { ...HI, tool: "search_tickets", arguments: { query: "late" } };
    await on.run("ana", "mcp.call", search, { surface: CHAT });
    const confirmed = JSON.stringify([HELPDESK, "person"]);
    expect(said(await on.run("ana", "mcp.call", HI, { surface: CHAT, confirmed }))).toBe("It ran.");
    // What went out with someone's own sign-in is theirs, so only the tool is kept.
    const kept = {
      person: "ana@acme.com",
      connection: "helpdesk",
      service: "mcp",
      request: "helpdesk reply_ticket at mcp.helpdesk.example",
      state: "done",
      answer: null,
    };
    expect(await record({ connection: "helpdesk" })).toMatchObject({
      result: {
        changes: [
          { ...kept, function: null },
          { ...kept, function: NAME },
        ],
      },
    });
  });

  it("keeps what was sent with the workspace's own sign-in", async () => {
    on = await mcpFunctions({ key: "desk-key-1" });
    await on.run("omar", "mcp.server.edit", { server: "helpdesk", signIn: "key" });
    const key = { server: "helpdesk", secret: "desk-key-1", url: HELPDESK, signIn: "key" };
    expect(said(await on.run("omar", "mcp.secret.set", key))).toBe("It ran.");
    const confirmed = JSON.stringify([HELPDESK, "key"]);
    await on.run("ana", "mcp.call", HI, { surface: CHAT, confirmed });
    expect(await record()).toMatchObject({
      result: {
        changes: [
          {
            request: 'helpdesk reply_ticket at mcp.helpdesk.example {"text":"Hi"}',
            answer: "Ticket 12: Where is my order?",
          },
        ],
      },
    });
  });
});

describe("who may use a server", () => {
  const share = async (who: string, input: object) =>
    said(await on.run(who, "mcp.server.share", { server: "helpdesk", ...input }));
  const find = async (who: string) =>
    said(await on.run(who, "mcp.tool.find", { server: "helpdesk" }, { surface: CHAT }));
  const listed = async (who: string) => on.run(who, "mcp.list", {});

  it("is everyone, until a developer or an admin names people and groups", async () => {
    await on.signIn("ana");
    await on.signIn("li");
    await on.signIn("omar");
    expect(await find("li")).toBe("It ran.");
    expect(await share("ana", { people: [], groups: [] })).toStartWith("forbidden");
    expect(await share("omar", { people: ["nobody@acme.com"], groups: [] })).toStartWith(
      "invalid_input",
    );
    expect(await share("omar", { people: ["ana@acme.com"], groups: [] })).toBe("It ran.");
    expect(await find("ana")).toBe("It ran.");
    expect(await find("omar")).toBe("It ran.");
    expect(await find("li")).toContain("Only some people here may use Helpdesk");
    expect(await listed("li")).toMatchObject({ result: { servers: [] } });
    expect(await listed("ana")).toMatchObject({
      result: { servers: [{ id: "helpdesk", users: { people: ["ana@acme.com"], groups: [] } }] },
    });
    // Whoever is shut out can still end their own sign-in.
    expect(said(await on.run("li", "mcp.signout", { server: "helpdesk" }))).toBe("It ran.");
    expect(await share("omar", { everyone: true })).toBe("It ran.");
    expect(await listed("li")).toMatchObject({ result: { servers: [{ url: HELPDESK }] } });
  });

  it("holds in a function too, at the next run", async () => {
    await on.signIn("li");
    const { code, seen } = await shown("li");
    await share("omar", { people: ["ana@acme.com"], groups: [] });
    await runIt("li");
    expect(on.world.told.at(-1)).toContain("Only some people here may use Helpdesk");
    expect(said(await apply("li", { code, seen }))).toStartWith("conflict");
    expect(on.desk.calls).toEqual([]);
  });
});
