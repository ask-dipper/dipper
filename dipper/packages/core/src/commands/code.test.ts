// code.run and code.read (concept/sandbox.md): what a script may call from each surface, and which
// rows stay governed. A stand-in plays the container.
import Type, { type TSchema } from "typebox";
import { Value } from "typebox/value";
import { beforeAll, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { runCommand, commandsOn } from "../registry.ts";
import type { RunAsk, ScriptCall } from "../sandbox/protocol.ts";
import { Answer } from "../apps/answer.ts";
import { CreatedApp, EditedApp } from "../apps/drafts/schema.ts";
import { CHAT_STEPS } from "../chat-steps.ts";
import { Screenshot } from "@dipper/contracts";
import { FunctionResult } from "../functions/schema.ts";
import { ConnectionKeyForm } from "../connections/schema.ts";
import { KeyForm } from "../sources/schemas.ts";
import { ViewOpened } from "../web/view.ts";
import { callLine, doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { fixtureRepo } from "../test/client-repo.ts";

const COUNT = {
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "5" }],
};

const cube = fakeCube((fake) => {
  fake.replies.push(...Array.from({ length: 21 }, () => COUNT));
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure", type: "number" }]);
});

const ShownRows = Type.Object({
  result: Type.Object({
    shown: Type.Tuple([Type.Object({ result: Type.Object({ rows: Type.Unknown() }) })]),
  }),
});

interface Step {
  readonly command: string;
  readonly input?: object;
  readonly show?: true;
}

const CLI: Surface = { name: "cli", via: "process", scope: "write" };
const CHAT: Surface = { name: "chat" };
const MCP_WRITES: Surface = { name: "mcp", scope: "write" };
const MCP_READS: Surface = { name: "mcp", scope: "read" };
const SET: Step = { command: "app.set", input: { app: "margins", title: "Margin" } };
const EDIT: Step = {
  command: "app.edit",
  input: {
    app: "margins",
    version: 0,
    ops: [{ op: "component.add", component: { id: "note", type: "markdown", text: "Hi." } }],
  },
};

let repoDir = "";
beforeAll(async () => {
  repoDir = await fixtureRepo();
});

/** Runs a script that makes these calls, and returns each reply and the run's envelope. */
async function script(
  command: string,
  surface: Surface,
  steps: readonly Step[],
  error?: string,
  more: object = {},
) {
  const replies: unknown[] = [];
  const asks: RunAsk[] = [];
  const worked: ScriptCall[] = [];
  const sandbox = fakeSandbox(async (run) => {
    await run.read();
    for (const { command: name, input = {}, show } of steps) {
      run.write(show ? `${JSON.stringify({ call: name, input, show })}\n` : callLine(name, input));
      replies.push(JSON.parse((await run.read()) ?? "null"));
    }
    run.write(doneLine(error === undefined ? { answer: "Done." } : { error }));
  });
  const context: Context = {
    ...cube.as("maya@acme.com", repoDir),
    drafts: memoryAppDrafts(),
    surface,
    sandbox,
    onCodeAsks: (listed) => {
      asks.push(...listed);
    },
    onScriptCall: async (call) => {
      worked.push(call);
      return Promise.resolve();
    },
  };
  return {
    envelope: await runCommand(command, { code: "pass", ...more }, context),
    replies,
    asks,
    worked,
  };
}

function refused(code: string, words: string) {
  const message: unknown = expect.stringContaining(words);
  return { envelope: { ok: false, error: { code, message } } };
}

describe("a script's calls", () => {
  it("chain reads with draft edits in code.run", async () => {
    const { envelope, replies } = await script("code.run", MCP_WRITES, [
      { command: "app.list" },
      EDIT,
    ]);
    expect(replies).toMatchObject([{ envelope: { ok: true } }, { envelope: { ok: true } }]);
    expect(envelope).toMatchObject({
      ok: true,
      result: {
        calls: [
          { command: "app.list", ok: true },
          { command: "app.edit", ok: true },
        ],
      },
    });
  });

  it("that worked are named when the script fails, since its draft edits stay", async () => {
    const { envelope } = await script("code.run", MCP_WRITES, [EDIT, SET], "Oops.");
    expect(envelope).toMatchObject(
      refused("invalid_input", "Calls that worked before that: app.edit.").envelope,
    );
  });

  it("only read in code.read, even for someone who may write", async () => {
    const { envelope, replies } = await script("code.read", MCP_WRITES, [
      { command: "app.list" },
      EDIT,
      SET,
    ]);
    expect(envelope).toMatchObject({ ok: true });
    expect(replies).toMatchObject([
      { envelope: { ok: true } },
      refused("forbidden", "only reads"),
      refused("forbidden", "only reads"),
    ]);
  });

  it("list a change that asks in the chat, and are refused it over MCP", async () => {
    const chat = await script("code.run", CHAT, [SET]);
    expect(chat.replies).toMatchObject([{ envelope: { ok: true, result: { asked: true } } }]);
    expect(chat.asks).toEqual([{ command: "app.set", input: SET.input }]);

    const mcp = await script("code.run", MCP_WRITES, [SET]);
    expect(mcp.replies).toMatchObject([refused("forbidden", "Make it outside the run")]);
    expect(mcp.asks).toEqual([]);
    expect(mcp.envelope).not.toHaveProperty("result.asks");
  });

  it("reach only what the connection's profile offers, and never another run", async () => {
    const steps = [{ command: "access.list" }, { command: "code.read", input: { code: "pass" } }];
    const { replies } = await script("code.read", MCP_READS, steps);
    expect(replies).toMatchObject([
      refused("unknown_command", "access.list"),
      refused("unknown_command", "code.read"),
    ]);
  });
});

describe("commands the chat follows with a step of its own", () => {
  const alone = Object.entries(CHAT_STEPS).flatMap(([name, how]) =>
    how === "alone" ? [name] : [],
  );

  it.each(alone)("refuses %s in a chat script, and says to call it by name", async (command) => {
    const { replies } = await script("code.run", CHAT, [{ command }]);
    expect(replies).toMatchObject([refused("forbidden", `Run ${command} as a call of its own.`)]);
  });

  it("still runs them in a script outside the chat", async () => {
    const open = { command: "view.open", input: { page: "apps" } };
    const { replies } = await script("code.run", MCP_WRITES, [open]);
    expect(replies).toMatchObject([{ envelope: { ok: true, result: { title: "Apps" } } }]);
  });

  it("lists each one, and how a script keeps it", () => {
    expect(CHAT_STEPS).toEqual({
      "answer.show": "alone",
      "connection.key.form": "alone",
      "context.search": "alone",
      "context.get": "alone",
      "context.history": "alone",
      "draft.preview": "alone",
      "source.key.form": "alone",
      "view.open": "alone",
      "view.screenshot": "alone",
      "ai.ask": "carried",
      "app.copy": "carried",
      "app.create": "carried",
      "app.custom.create": "carried",
      "app.custom.edit": "carried",
      "app.edit": "carried",
      "app.workbook.create": "carried",
      "function.run": "carried",
      "memory.learn": "alone",
    });
  });

  // This finds a new command by its result type, so it catches one that returns a type listed here.
  // It can't catch a command with a result type of its own that the chat checks for by hand: add
  // that type here, and the command to CHAT_STEPS.
  it("covers every command that returns something the chat shows, opens, or takes a picture of", () => {
    const shows: ReadonlySet<unknown> = new Set([
      ...[
        FunctionResult,
        Answer,
        CreatedApp,
        EditedApp,
        ConnectionKeyForm,
        KeyForm,
        Screenshot,
        ViewOpened,
      ],
    ]);
    const chat = commandsOn({ name: "sandbox", within: CHAT });
    // One that can also answer with a run counts by what it gives otherwise.
    const kinds = (output: TSchema): readonly TSchema[] =>
      Type.IsUnion(output) ? output.anyOf : [output];
    const shown = chat
      .filter(({ output }) => kinds(output).some((kind) => shows.has(kind)))
      .map(({ name }) => name);
    expect(shown).toContain("app.edit");
    expect(shown).toContain("function.run");
    expect(shown.filter((name) => !Object.hasOwn(CHAT_STEPS, name))).toEqual([]);
  });

  it("hands on each call that worked, even when the script then fails", async () => {
    const steps = [EDIT, { command: "app.get", input: { app: "no-such-app" } }];
    const { envelope, worked } = await script("code.run", CHAT, steps, "Oops.");
    expect(envelope).toMatchObject({ ok: false });
    expect(worked).toMatchObject([{ command: "app.edit", input: EDIT.input }]);
    expect(worked).toHaveProperty("0.result.id", "margins");
  });
});

describe("who runs scripts", () => {
  it("get the skills and commands their connection has from a script that only reads", async () => {
    const steps = [
      { command: "skill.list" },
      { command: "command.describe", input: { names: ["app.create"] } },
    ];
    const [skills, described] = (await script("code.read", MCP_WRITES, steps)).replies;
    expect(JSON.stringify(skills)).toContain("build-a-dashboard");
    expect(JSON.stringify(described)).not.toContain("missing");
    const readOnly = (await script("code.read", MCP_READS, steps)).replies;
    expect(JSON.stringify(readOnly[0])).not.toContain("build-a-dashboard");
    expect(JSON.stringify(readOnly[1])).toContain("missing");
  });

  it("get no skill their connection can't follow", async () => {
    const [skills] = (await script("code.run", MCP_WRITES, [{ command: "skill.list" }])).replies;
    expect(JSON.stringify(skills)).toContain("build-a-dashboard");
    expect(JSON.stringify(skills)).not.toContain("build-a-custom-app");
    const setUp = { command: "skill.get", input: { name: "set-up-dipper" } };
    const [skill] = (await script("code.read", MCP_READS, [setUp])).replies;
    expect(skill).toMatchObject({ envelope: { ok: false, error: { code: "forbidden" } } });
  });

  it("lets a read-only connection run code.read alone", async () => {
    expect((await script("code.read", MCP_READS, [])).envelope).toMatchObject({ ok: true });
    expect((await script("code.run", MCP_READS, [])).envelope).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });

  it("offers the chat code.run alone, and the CLI both", async () => {
    const unknown = { ok: false, error: { code: "unknown_command" } };
    expect((await script("code.read", CHAT, [])).envelope).toMatchObject(unknown);
    expect((await script("code.run", CLI, [])).envelope).toMatchObject({ ok: true });
    expect((await script("code.read", CLI, [])).envelope).toMatchObject({ ok: true });
  });
});

describe("a script's query", () => {
  const QUERY = { command: "query.run", input: { measures: ["orders.count"] } };
  const manyRows = (count: number) => ({
    ...COUNT,
    data: Array.from({ length: count }, (_, i) => ({ "orders.count": String(i) })),
  });
  const setReplies = (...replies: Record<string, unknown>[]) => {
    cube.replies.length = 0;
    cube.replies.push(...replies);
  };

  it("gives every row past the 10,000 a page gets, so a calculation covers them all", async () => {
    setReplies(manyRows(10_001), manyRows(12_000));
    const { replies } = await script("code.read", MCP_READS, [QUERY]);
    expect(replies[0]).toHaveProperty("envelope.result.rows.length", 12_000);
    expect(replies[0]).toHaveProperty("envelope.result.truncated", false);
  });

  it("gives every row of each date range it compares", async () => {
    cube.members.set("everyone", [
      { name: "orders.count", kind: "measure", type: "number" },
      { name: "orders.ordered_at", kind: "dimension", type: "time" },
    ]);
    setReplies(manyRows(6000), manyRows(6000));
    const time = {
      dimension: "orders.ordered_at",
      compareDateRange: ["last month", "this month"],
    };
    const input = { ...QUERY.input, timeDimensions: [time] };
    const { replies } = await script("code.read", MCP_READS, [{ ...QUERY, input }]);
    expect(replies[0]).toHaveProperty("envelope.result.rows.length", 12_000);
    expect(replies[0]).toHaveProperty("envelope.result.truncated", false);
    expect(replies[0]).toHaveProperty("envelope.result.rows.0.compareDateRange", "last month");
    expect(replies[0]).toHaveProperty("envelope.result.rows.11999.compareDateRange", "this month");
  });

  it("says rows are left out when there are more than a script can read", async () => {
    setReplies(manyRows(10_001), ...Array.from({ length: 5 }, () => manyRows(50_000)));
    const { replies } = await script("code.read", MCP_READS, [QUERY]);
    expect(replies[0]).toHaveProperty("envelope.result.rows.length", 200_000);
    expect(replies[0]).toHaveProperty("envelope.result.truncated", true);
  });
});

describe("a script past its usual limits", () => {
  const reads = (count: number): Step[] =>
    Array.from({ length: count }, () => ({ command: "whoami" }));

  it("says how to go on, and goes on once the person accepts it", async () => {
    const stopped = await script("code.run", CHAT, reads(101));
    expect(stopped).toMatchObject(refused("over_limit", "Dipper asks the person first."));
    const outside = await script("code.read", CLI, reads(101));
    expect(outside).toMatchObject(refused("over_limit", "give pastLimit: true"));
    const accepted = await script("code.run", CHAT, reads(101), undefined, { pastLimit: true });
    expect(accepted.envelope).toMatchObject({ ok: true });
  });

  it("can't take one of its queries past them by itself", async () => {
    const longer = {
      command: "query.run",
      input: { measures: ["orders.count"], pastLimit: true },
    };
    const { replies } = await script("code.run", CHAT, [longer]);
    expect(replies[0]).toMatchObject(refused("forbidden", "Run the whole script"));
    const accepted = await script("code.run", CHAT, [longer], undefined, { pastLimit: true });
    expect(accepted.replies[0]).toMatchObject({ envelope: { ok: true } });
  });
});

describe("queries a script shows", () => {
  const QUERY = { measures: ["orders.count"] };

  it("come back as Dipper read them, and others don't", async () => {
    const ask = { command: "query.run", input: QUERY };
    const { envelope, replies } = await script("code.read", MCP_READS, [
      ask,
      { ...ask, show: true },
    ]);
    const [, shown] = replies;
    expect(shown).toMatchObject({ envelope: { ok: true } });
    expect(envelope).toHaveProperty("result.shown.length", 1);
    expect(shown).toHaveProperty(
      "envelope.result.rows",
      Value.Parse(ShownRows, envelope).result.shown[0].result.rows,
    );
  });

  it("are only query.run's, and at most 20", async () => {
    const list = await script("code.read", MCP_READS, [{ command: "app.list", show: true }]);
    expect(list.envelope).not.toHaveProperty("result.shown");
    const steps = Array.from({ length: 21 }, () => ({
      command: "query.run",
      input: QUERY,
      show: true as const,
    }));
    const many = await script("code.read", MCP_READS, steps);
    expect(many.replies.at(-1)).toMatchObject(refused("invalid_input", "at most 20 queries"));
    expect(many.envelope).toHaveProperty("result.shown.length", 20);
  });
});
