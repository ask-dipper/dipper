// Functions that change something with an MCP server's tool, alone or beside a connection
// (concept/mcp-servers.md#in-a-function): one approval, one limit and one record for both kinds, and
// only tools set to Always allow. A made-up helpdesk and a made-up shop answer.
import { beforeEach, describe, expect, it } from "bun:test";
import type { Surface } from "../calls/caller.ts";
import type { Context } from "../command.ts";
import { FunctionResult, type Proposed } from "../functions/schema.ts";
import { runCommand } from "../registry.ts";
import { withHelpdesk } from "../test/helpdesk.ts";
import { ADS, CHAT, outsideApis, said, SCHEDULE } from "../test/outside-apis.ts";
import { answer } from "../test/result.ts";
import { changesShown } from "./approvals.ts";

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
  await run("omar", "mcp.limit.set", { server: "helpdesk", changes: "allow" });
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

/** Reads tickets, places an order from them, and answers the ticket with the order's ID. */
function playHandoff(): void {
  on.world.play = async (ask, use) => {
    const { text } = await use("helpdesk", "search_tickets", { query: "late" });
    const placed = await ask(order({ why: text }));
    const { text: reply } = await use("helpdesk", "reply_ticket", { text: placed.text });
    await use("helpdesk", "delete_ticket", { reply });
  };
}

describe("a function over an MCP server and a connection", () => {
  it("passes what one says to the other, and uses each reply in the next change", async () => {
    playHandoff();
    expect(await on.shown()).toMatchObject({
      requests: ['ads POST /orders {"why":"Ticket 12: Where is my order?"}'],
      waits: true,
    });
    expect(on.world.asked).toEqual([]);
    on.desk.calls.length = 0;
    const applied = await on.apply();
    expect(applied).toMatchObject({
      result: {
        changes: [
          { state: "done", status: 201 },
          { request: 'helpdesk reply_ticket {"text":"{\\"id\\":9}"}', state: "done", status: null },
          { state: "done" },
        ],
      },
    });
    // The first search is the dry run's.
    expect(on.tools().slice(1)).toEqual([
      ["search_tickets", { query: "late" }],
      ["reply_ticket", { text: '{"id":9}' }],
      ["delete_ticket", { reply: "Ticket 12: Where is my order?" }],
    ]);
    expect(await on.recorded()).toEqual([
      ["ads", "done"],
      ["helpdesk", "done"],
      ["helpdesk", "done"],
    ]);
  });

  it("names both tools in the question, and that it can pass on what the person can read", async () => {
    on.world.play = async (_ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "Hi" });
    };
    const { code } = await on.shown();
    expect(on.tools()).toEqual([]);
    const as = on.as("omar", { ...on.more, surface: CHAT });
    const question = { name: "function.apply", input: { name: NAME, code }, alone: true };
    expect(await changesShown(runCommand, as, question)).toMatchObject({
      summary: 'helpdesk reply_ticket {"text":"Hi"}',
      changes: {
        tools: ["Ads", "Helpdesk"],
        passes:
          "It uses Ads and Helpdesk, and can pass what your sign-in can read in one to the other.",
      },
    });
  });

  it("counts both kinds against one limit", async () => {
    on.world.play = async (ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "1" });
      await ask(order(2));
      await use("helpdesk", "reply_ticket", { text: "3" });
    };
    const reply = said(await on.apply({ limit: 2 }));
    expect(reply).toStartWith("partway: ");
    expect(reply).toContain("limit of 2 changes");
    expect(on.tools()).toEqual([["reply_ticket", { text: "1" }]]);
    expect(on.world.asked).toHaveLength(1);
  });

  it("makes no more once a call may or may not have worked, whatever the function does", async () => {
    on.world.play = async (ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "Hi" }).catch(() => undefined);
      await ask(order(1)).catch(() => undefined);
    };
    await on.shown();
    on.desk.status = 500;
    expect(said(await on.apply())).toMatch(/^unsure: .*can't tell whether it happened/u);
    expect(on.desk.calls).toHaveLength(1);
    expect(on.world.asked).toEqual([]);
    expect(await on.recorded()).toEqual([["helpdesk", "unknown"]]);
  });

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

  it("sends no contact detail that Dipper hid", async () => {
    on.world.play = async (_ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "Hi [email]" }).catch(() => undefined);
    };
    expect(said(await on.apply())).toContain("contact details, which Dipper hides");
    expect(on.desk.calls).toEqual([]);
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
      await on.run("omar", "mcp.limit.set", { server: "helpdesk", changes: use });
      for (const reply of [await run("function.run", { name: NAME }), await live()]) {
        expect(reply).toStartWith("forbidden: ");
        expect(reply).toContain(`reply_ticket on Helpdesk is set to ${words}`);
        expect(reply).toContain("Settings → MCP servers");
      }
    }
    await on.run("omar", "mcp.limit.set", { server: "helpdesk", changes: "allow" });
    await on.run("omar", "mcp.choice.set", { server: "helpdesk", tools: { reply_ticket: "ask" } });
    expect(await live()).toContain("Settings → MCP sign-ins");
    expect(on.desk.calls).toEqual([]);
  });

  it("counts at each call, over an approval that lasts", async () => {
    replies();
    const { code } = await on.shown();
    on.world.play = async (_ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "1" });
      await on.run("omar", "mcp.limit.set", { server: "helpdesk", changes: "ask" });
      await use("helpdesk", "reply_ticket", { text: "2" });
    };
    const lasting = { surface: CHAT, lastingYes: true };
    const reply = said(await on.run("omar", "function.apply", { name: NAME, code }, lasting));
    expect(reply).toContain("stopped partway");
    expect(reply).toContain("Ask first");
    expect(on.desk.calls).toHaveLength(1);
  });
});

describe("a function that names only an MCP server", () => {
  beforeEach(async () => {
    await on.publish("tickets", DESK_ONLY);
  });

  it("reads with function.run and needs no approval", async () => {
    on.world.play = async (_ask, use) => {
      await use("helpdesk", "search_tickets", { query: "late" });
    };
    expect(await on.dry(SCHEDULE)).toMatchObject({ result: { changes: { requests: [] } } });
    expect(on.tools()).toEqual([["search_tickets", { query: "late" }]]);
    const as = on.as("omar", { ...on.more, surface: CHAT });
    const { code } = await on.shown();
    const question = { name: "function.apply", input: { name: NAME, code }, alone: true };
    expect(await changesShown(runCommand, as, question)).toEqual({
      refusal: `${NAME} would change nothing now.`,
    });
  });

  it("makes changes with function.apply, as whoever runs it", async () => {
    on.world.play = async (_ask, use) => {
      await use("helpdesk", "reply_ticket", { text: "Hi" });
    };
    expect(await on.shown()).toMatchObject({ tools: ["Helpdesk"] });
    expect((await on.shown()).passes).toBeUndefined();
    expect(on.desk.calls).toEqual([]);
    expect(said(await on.apply({}, { surface: SCHEDULE }))).toBe("It ran.");
    expect(on.tools()).toEqual([["reply_ticket", { text: "Hi" }]]);
  });
});

it("says in the publish question that it reaches both, and can pass on what it reads", async () => {
  await on.run("ana", "function.draft", { name: "workspace.fresh", source: BOTH });
  const draft = { kind: "function", name: "workspace.fresh", version: 1 };
  expect(JSON.stringify(await on.run("omar", "draft.summary", draft))).toContain(
    "It uses these connections: ads. It uses these MCP servers with the sign-in of whoever runs it: helpdesk. It can pass what it reads in one to the other.",
  );
});
