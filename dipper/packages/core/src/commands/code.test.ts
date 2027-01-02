// code.run and code.read (concept/sandbox.md): what a script may call from each surface, and which
// rows stay governed. A stand-in plays the container.
import { beforeAll, describe, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import type { Surface } from "../calls/caller.ts";
import { runCommand } from "../registry.ts";
import type { RunAsk, ScriptCall } from "../sandbox/protocol.ts";
import { CHAT_STEPS } from "../chat-steps.ts";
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

interface Step {
  readonly command: string;
  readonly input?: object;
  readonly show?: true;
}

const CHAT: Surface = { name: "chat" };
const MCP_WRITES: Surface = { name: "mcp", scope: "write" };
const MCP_READS: Surface = { name: "mcp", scope: "read" };

let repoDir = "";
beforeAll(async () => {
  repoDir = await fixtureRepo();
});

/** Runs a script that makes these calls, and returns each reply and the run's envelope. */
async function script(command: string, surface: Surface, steps: readonly Step[], error?: string) {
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
  return { envelope: await runCommand(command, { code: "pass" }, context), replies, asks, worked };
}

function refused(code: string, words: string) {
  const message: unknown = expect.stringContaining(words);
  return { envelope: { ok: false, error: { code, message } } };
}

describe("a script's calls", () => {
  it("reach only what the connection's profile offers, and never another run", async () => {
    const steps = [{ command: "access.list" }, { command: "code.read", input: { code: "pass" } }];
    const { replies } = await script("code.read", MCP_READS, steps);
    expect(replies).toMatchObject([
      refused("unknown_command", "access.list"),
      refused("forbidden", "A script can't run code.read."),
    ]);
  });

  it("say to run a command outside the script when only the connection has it", async () => {
    const surface: Surface = { ...MCP_WRITES, profile: "developer" };
    const { replies } = await script("code.run", surface, [
      { command: "app.table.update" },
      { command: "no.such.command" },
    ]);
    expect(replies).toMatchObject([
      refused("forbidden", "A script can't run app.table.update. Run it by name"),
      refused("unknown_command", "no.such.command"),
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
      "draft.preview": "alone",
      "source.key.form": "alone",
      "view.open": "alone",
      "view.screenshot": "alone",
      "ai.ask": "carried",
      "app.copy": "carried",
      "app.create": "carried",
      "app.custom.edit": "carried",
      "app.edit": "carried",
      "function.run": "carried",
    });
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
    expect(JSON.stringify(described)).not.toContain(`"missing":`);
    const readOnly = (await script("code.read", MCP_READS, steps)).replies;
    expect(JSON.stringify(readOnly[0])).not.toContain("build-a-dashboard");
    expect(JSON.stringify(readOnly[1])).toContain("missing");
  });

  it("get no skill their connection can't follow", async () => {
    const [skills] = (await script("code.run", MCP_WRITES, [{ command: "skill.list" }])).replies;
    expect(JSON.stringify(skills)).toContain("build-a-dashboard");
    expect(JSON.stringify(skills)).not.toContain("build-a-custom-app");
    const build = { command: "skill.get", input: { name: "build-a-dashboard" } };
    const [skill] = (await script("code.read", MCP_READS, [build])).replies;
    expect(skill).toMatchObject({ envelope: { ok: false, error: { code: "forbidden" } } });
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

describe("queries a script shows", () => {
  const QUERY = { measures: ["orders.count"] };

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
