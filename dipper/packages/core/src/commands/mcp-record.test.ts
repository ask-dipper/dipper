// What the record keeps of changes through an MCP server's tools, and who may use a server at all
// (concept/mcp-servers.md#who-may-use-one). A made-up helpdesk answers.
import { beforeEach, describe, expect, it } from "bun:test";
import { FunctionResult } from "../functions/schema.ts";
import { withHelpdesk } from "../test/helpdesk.ts";
import { HELPDESK, type HelpdeskOptions } from "../test/mcp.ts";
import { CHAT, outsideApis, said } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";

const NAME = "workspace.reply";
const REPLY = `"""Replies to late orders."""
import dipper

def run():
    dipper.mcp("helpdesk").call("reply_ticket", {"text": "Hi"})
`;
const HI = { server: "helpdesk", tool: "reply_ticket", arguments: { text: "Hi" } };

async function setup(options: HelpdeskOptions = {}) {
  const apis = await outsideApis();
  const desk = await withHelpdesk(apis, {}, options);
  await apis.publish("reply", REPLY);
  await desk.run("omar", "mcp.server.edit", { server: "helpdesk", limits: { changes: "allow" } });
  apis.world.play = async (_ask, use) => {
    await use("helpdesk", "reply_ticket", { text: "Hi" });
  };
  return { ...apis, ...desk };
}

let on: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  on = await setup();
});

const code = async (who: string) => {
  const dry = await on.run(who, "function.run", { name: NAME }, { surface: CHAT });
  return answer(FunctionResult, dry).changes?.code;
};
const apply = async (who: string, named: string | undefined) =>
  on.run(who, "function.apply", { name: NAME, code: named }, { surface: CHAT });
const record = async (input: object = {}) =>
  on.run("omar", "usage.audit", { outside: true, ...input });

describe("the record", () => {
  it("holds a function's changes and the chat's in one list, and no reads", async () => {
    await on.signIn("ana");
    expect(said(await apply("ana", await code("ana")))).toBe("It ran.");
    const search = { ...HI, tool: "search_tickets", arguments: { query: "late" } };
    await on.run("ana", "mcp.call", search, { surface: CHAT });
    const confirmed = JSON.stringify([HELPDESK, "person"]);
    expect(said(await on.run("ana", "mcp.call", HI, { surface: CHAT, confirmed }))).toBe("It ran.");
    // What went out with someone's own sign-in is theirs, so only the tool is kept.
    const kept = {
      person: "ana@acme.com",
      connection: "helpdesk",
      service: "mcp",
      request: "helpdesk reply_ticket",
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
    on = await setup({ key: "desk-key-1" });
    await on.run("omar", "mcp.server.edit", { server: "helpdesk", signIn: "key" });
    const key = { server: "helpdesk", secret: "desk-key-1", url: HELPDESK, signIn: "key" };
    expect(said(await on.run("omar", "mcp.secret.set", key))).toBe("It ran.");
    const confirmed = JSON.stringify([HELPDESK, "key"]);
    await on.run("ana", "mcp.call", HI, { surface: CHAT, confirmed });
    expect(await record()).toMatchObject({
      result: {
        changes: [
          {
            request: 'helpdesk reply_ticket {"text":"Hi"}',
            answer: "Ticket 12: Where is my order?",
          },
        ],
      },
    });
  });

  it("gives chat the changes, and never the rest of the action log", async () => {
    const chat = async (input: object) => on.run("omar", "usage.audit", input, { surface: CHAT });
    expect(await chat({ outside: true })).toMatchObject({ ok: true, result: { changes: [] } });
    expect(said(await chat({}))).toStartWith("forbidden");
    expect(said(await on.run("ana", "usage.audit", { outside: true }))).toStartWith("forbidden");
  });

  it("says when the server refused the chat's call, and when nobody can tell", async () => {
    await on.signIn("ana");
    const confirmed = JSON.stringify([HELPDESK, "person"]);
    const call = async () =>
      said(await on.run("ana", "mcp.call", HI, { surface: CHAT, confirmed }));
    on.desk.answer = { text: "Ticket closed", isError: true };
    expect(await call()).toContain("Helpdesk answered: Ticket closed");
    on.desk.status = 500;
    expect(await call()).toStartWith("unsure");
    expect(await record()).toMatchObject({
      result: { changes: [{ state: "unknown" }, { state: "failed" }] },
    });
  });
});

describe("who may use a server", () => {
  const share = async (who: string, input: object) =>
    said(await on.run(who, "connection.share", { kind: "mcp", connection: "helpdesk", ...input }));
  const find = async (who: string) =>
    said(await on.run(who, "mcp.tool.list", { server: "helpdesk" }, { surface: CHAT }));
  const listed = async (who: string) => on.run(who, "connection.list", {});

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
});
