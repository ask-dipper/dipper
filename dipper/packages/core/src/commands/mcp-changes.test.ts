// Functions that change something with an MCP server's tool, alone or beside a connection
// (concept/mcp-servers.md#in-a-function): one approval, one limit and one record for both kinds, and
// only tools set to Always allow. A made-up helpdesk and a made-up shop answer.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Surface } from "../calls/caller.ts";
import type { Context } from "../command.ts";
import { FunctionResult, type Proposed } from "../functions/schema.ts";
import { withHelpdesk } from "../test/helpdesk.ts";
import { ADS, CHAT, outsideApis, said } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";

const NAME = "workspace.tickets";
const DESK_ONLY = `"""Answers late orders."""
import dipper

def run():
    dipper.mcp("helpdesk").call("reply_ticket", {"text": "Hi"})
`;
const BOTH = `${DESK_ONLY}    dipper.http("ads").post("/orders")\n`;

async function setup() {
  const apis = await outsideApis();
  const { desk, more, run, signIn } = await withHelpdesk(apis);
  expect(said(await run("omar", "connection.save", ADS))).toBe("It ran.");
  await apis.publish("tickets", BOTH);
  await signIn("omar");
  await run("omar", "mcp.server.edit", { server: "helpdesk", limits: { changes: "allow" } });
  apis.world.reply = () => Response.json({ id: 9 }, { status: 201 });
  const dry = async (surface: Surface = CHAT) =>
    run("omar", "function.run", { name: NAME }, { surface });
  const shown = async (): Promise<Proposed> => {
    const { changes } = answer(FunctionResult, await dry());
    if (changes === undefined) {
      throw new Error("It lists no changes.");
    }
    return changes;
  };
  const apply = async (input: object = {}, extra: Partial<Context> = {}) => {
    const { code } = await shown();
    return run(
      "omar",
      "function.apply",
      { name: NAME, code, ...input },
      { surface: CHAT, ...extra },
    );
  };
  const tools = () => desk.calls.map(({ tool, input }) => [tool, input]);
  const recorded = async () =>
    (await apis.audit.changes({ limit: 50 }))
      .toReversed()
      .map(({ connection, state }) => [connection, state]);
  return { ...apis, apply, desk, dry, more, recorded, run, shown, signIn, tools };
}

let on: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  on = await setup();
});

const order = (json: unknown) =>
  ({ connection: "ads", method: "POST", path: "/orders", json }) as const;

describe("a function over an MCP server and a connection", () => {
  it("keeps a tool's own refusal as one, which the function can go on from", async () => {
    on.world.play = async (ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "Hi" }).catch(() => undefined);
      await ask(order(1));
    };
    const { code } = await on.shown();
    on.desk.answer = { text: "No such ticket", isError: true };
    const input = { name: NAME, code };
    expect(await on.run("omar", "function.apply", input, { surface: CHAT })).toMatchObject({
      result: { changes: [{ state: "failed", answer: "No such ticket" }, { state: "done" }] },
    });
  });
});

describe("a tool's own setting", () => {
  // The function goes on after an error, which must not hide the refusal.
  const replies = () => {
    on.world.play = async (_ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "Hi" }).catch(() => undefined);
    };
  };

  it("on Ask first or Never allow refuses a dry run and a live one, and says where it is", async () => {
    replies();
    const { code } = await on.shown();
    const run = async (name: string, input: object) =>
      said(await on.run("omar", name, input, { surface: CHAT }));
    const live = async () => run("function.apply", { name: NAME, code });
    for (const [use, words] of [
      ["ask", "Ask first"],
      ["never", "Never allow"],
    ] as const) {
      await on.run("omar", "mcp.server.edit", { server: "helpdesk", limits: { changes: use } });
      for (const reply of [await run("function.run", { name: NAME }), await live()]) {
        expect(reply).toStartWith("forbidden: ");
        expect(reply).toContain(`reply_ticket on Helpdesk is set to ${words}`);
        expect(reply).toContain("Settings → MCP servers");
      }
    }
    await on.run("omar", "mcp.server.edit", { server: "helpdesk", limits: { changes: "allow" } });
    await on.run("omar", "mcp.choice.set", { server: "helpdesk", tools: { reply_ticket: "ask" } });
    expect(await live()).toContain("Settings → MCP sign-ins");
    expect(on.desk.calls).toEqual([]);
  });

  it("counts at each call, over an approval that lasts", async () => {
    replies();
    const { code } = await on.shown();
    on.world.play = async (_ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "1" });
      await on.run("omar", "mcp.server.edit", { server: "helpdesk", limits: { changes: "ask" } });
      await use("helpdesk", "reply_ticket", { text: "2" });
    };
    const lasting = { surface: CHAT, lastingYes: true };
    const reply = said(await on.run("omar", "function.apply", { name: NAME, code }, lasting));
    expect(reply).toContain("stopped partway");
    expect(reply).toContain("Ask first");
    expect(on.desk.calls).toHaveLength(1);
  });
});

it("says in the publish question that it reaches both, and can pass on what it reads", async () => {
  await on.run("ana", "function.draft", { name: "workspace.fresh", source: BOTH });
  const draft = { kind: "function", name: "workspace.fresh", version: 1 };
  expect(JSON.stringify(await on.run("omar", "draft.summary", draft))).toContain(
    "It uses these connections: ads. It uses these MCP servers with the sign-in of whoever runs it: helpdesk. It can pass what it reads in one to the other.",
  );
});
