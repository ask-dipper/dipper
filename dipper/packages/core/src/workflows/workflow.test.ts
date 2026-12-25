// How a workflow runs, with made-up commands: what passes from step to step, what is refused before
// it starts, and what a failure, an edit and a question do to it (concept/workflows.md).
import Type from "typebox";
import { describe, expect, it } from "bun:test";
import type { CallContext } from "../calls/caller.ts";
import { commandCatalog } from "../test/commands.ts";
import { defineCommand } from "../calls/command.ts";
import { answer, retry, start } from "../kernel/runs.ts";
import { drain } from "../kernel/steps.ts";
import type { Caller } from "../kernel/types.ts";
import { memoryStores } from "../stores.ts";
import { openWork } from "../tasks/open.ts";
import { clientRepo, contextIn } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { problemsIn, type Around } from "./check.ts";
import { givenOn } from "./due.ts";
import type { Given, Workflow } from "./schema.ts";
import { workFor } from "./start.ts";
import { MOST_ROWS, WORKFLOW_TASK } from "./steps.ts";
import { workflowTasks, type Told } from "./task.ts";

const LI: Caller = { person: "li@acme.com", via: "person" };
const cube = fakeCube();

const flowOf = (steps: Workflow["steps"], more: Partial<Workflow> = {}): Workflow => ({
  ...{ title: "Weekly", steps, output: "$last" },
  ...more,
});

/** Commands that echo, count, fail and send, and a kernel that runs workflows over them. */
async function kitchen(flows: Record<string, Workflow> = {}) {
  const repoDir = await clientRepo(false);
  const stores = memoryStores((error) => {
    throw error;
  });
  const told: Told[] = [];
  const sent: unknown[] = [];
  const state = { reads: 0, broken: false, rows: 1, access: true };
  const base = { description: "", mcp: false, role: "viewer", output: Type.Unknown() } as const;
  const say = Type.Object({ say: Type.Unknown() }, { additionalProperties: false });
  const commands = commandCatalog<CallContext>([
    defineCommand({
      ...{ ...base, name: "test.echo", effects: "read", input: say },
      run: async ({ say: result }) => Promise.resolve({ result }),
    }),
    defineCommand({
      ...{ ...base, name: "test.read", effects: "read" },
      input: Type.Object({ limit: Type.Optional(Type.Integer()) }, { additionalProperties: false }),
      run: async () => {
        state.reads += 1;
        const rows = Array.from({ length: state.rows }, (_, n) => ({ "orders.count": n }));
        return Promise.resolve({ result: { rows, truncated: false } });
      },
    }),
    defineCommand({
      ...{ ...base, name: "test.send", effects: "write", input: say },
      run: async ({ say: result }) => {
        if (state.broken) {
          throw new Error("No line.");
        }
        sent.push(result);
        return Promise.resolve({ result });
      },
    }),
    defineCommand({
      ...{ ...base, name: "test.secret", effects: "read", role: "developer", input: say },
      run: async () => Promise.resolve({ result: "secret" }),
    }),
  ]);
  const around: Around<CallContext> = {
    commands,
    find: async (name) => Promise.resolve(flows[name]),
    functionProblem: async () => Promise.resolve(undefined),
  };
  const k = openWork(
    { repoDir, work: stores.work, now: () => new Date("2026-11-18T14:00:00.000Z") },
    workflowTasks<CallContext>({
      ...{ store: stores.work, commands },
      contextOf: async (person) => Promise.resolve(contextIn(repoDir, person, cube.cube)),
      tell: async (each) => {
        told.push(each);
        return Promise.resolve();
      },
    }),
  );
  const read = async (id: string) => {
    const run = await stores.work.read(id);
    if (run === undefined) {
      throw new Error(`No run ${id}.`);
    }
    return run;
  };
  return {
    ...{ around, flows, k, read, sent, state, told },
    work: stores.work,
    run: async (flow: Workflow, given: Record<string, Given> = {}) => {
      flows["w"] = flow;
      const wanted = { name: "w", given, owner: LI.person, tells: true };
      const id = await start(k, LI, {
        ...{ task: WORKFLOW_TASK, input: await workFor(around, wanted) },
      });
      await drain(k);
      return id;
    },
    /** Says yes, or no, to what waits, and gives what was asked. */
    reply: async (run: string, yes = true) => {
      const { question } = await read(run);
      await answer(k, LI, run, { yes, seen: question?.seen ?? "" });
      await drain(k);
      return question?.words;
    },
  };
}

const refusal = async (started: Promise<string>): Promise<string> =>
  started.then(
    () => "It ran.",
    (error: unknown) => (error instanceof Error ? error.message : ""),
  );
const NUMBER = { n: { type: "number" } } as const;
const echo = (id: string, say: unknown, more: object = {}): Workflow["steps"][number] => ({
  ...{ id, task: "command:test.echo", input: { say }, ...more },
});
const send = (id: string, say: unknown): Workflow["steps"][number] => ({
  ...{ id, task: "command:test.send", input: { say } },
});

describe("values between steps", () => {
  it("passes them on, and gives null for a step that was left out", async () => {
    const { run, read } = await kitchen();
    const flow = flowOf(
      [
        echo("a", { n: "$n", rows: [1, 2] }),
        echo("b", "big", { when: { value: "$a.n", atLeast: 10 } }),
        echo("c", "small", { when: { value: "$a.n", below: 10 } }),
        echo("last", { rows: "$a.rows", second: "$a.rows.1", b: "$b", c: "$c" }),
      ],
      { inputs: NUMBER },
    );
    const [few, many] = [await run(flow, { n: 3 }), await run(flow, { n: 30 })];
    const both = { rows: [1, 2], second: 2 };
    expect((await read(few)).result).toEqual({ ...both, b: null, c: "small" });
    expect((await read(many)).result).toEqual({ ...both, b: "big", c: null });
  });

  it("finds a name with dots in it, counts rows, and never reads what a value holds", async () => {
    const { run, read, state } = await kitchen();
    state.rows = 3;
    const id = await run(
      flowOf(
        [
          { id: "rows", task: "command:test.read", input: {} },
          echo("text", "$who"),
          echo("last", ["$rows.rows.2.orders.count", "$text", "$$rows", "costs $5"], {
            when: { value: "$rows.rows", atLeast: 3 },
          }),
        ],
        { inputs: { who: { type: "text" } } },
      ),
      { who: "$rows.rows" },
    );
    expect((await read(id)).result).toEqual([2, "$rows.rows", "$rows", "costs $5"]);
  });

  it("stops at a value that isn't there, and names it", async () => {
    const { run, read, told } = await kitchen();
    const id = await run(flowOf([echo("a", { n: 1 }), echo("last", "$a.gone")]));
    expect(await read(id)).toMatchObject({
      ...{ state: "failed", error: "last: a gave nothing called gone." },
    });
    expect(told.map(({ why }) => why)).toEqual(["last: a gave nothing called gone."]);
  });

  it("refuses a step that gives too many rows to hand on", async () => {
    const { run, read, state } = await kitchen();
    state.rows = MOST_ROWS + 1;
    const last = { id: "last", task: "command:test.read", input: {} };
    expect((await read(await run(flowOf([last])))).error).toMatch(/^last: .* 10,000 at most/);
  });

  it("clears what the steps gave once it ends, and keeps what the workflow gives", async () => {
    const { run, read, work } = await kitchen();
    const id = await run(flowOf([echo("a", "row"), echo("last", ["$a"])]));
    expect((await read(id)).result).toEqual(["row"]);
    expect((await work.children(id)).map(({ state, result }) => [state, result])).toEqual([
      ["done", null],
      ["done", null],
    ]);
  });
});

describe("mistakes", () => {
  it("are all named before anything runs", async () => {
    const { around } = await kitchen({ other: flowOf([echo("last", 1)], { inputs: NUMBER }) });
    const flow = flowOf(
      [
        { id: "a", task: "command:test.nope", input: {} },
        echo("a", "$later.y"),
        echo("later", 1, { when: { value: "3" } }),
        { id: "typo", task: "command:test.echo", input: { says: 1 } },
        { id: "inner", task: "workflow:other", input: { n: "three", x: 1 } },
        { id: "gone", task: "workflow:gone", input: {} },
        { id: "self", task: "command:workflow.run", input: { name: "w" } },
      ],
      { output: "$nothing", inputs: { day: { type: "date", default: "2026-02-31" } } },
    );
    expect(await problemsIn(flow, around)).toEqual([
      "The default of day must be a date, such as 2026-01-31.",
      "Two things are called a.",
      "a uses $later, which is a step that isn't before it.",
      `later's when needs the value of an input or a step, such as "$customers.rows".`,
      "later's when needs atLeast, below, or both.",
      "The output uses $nothing, which is no input or step.",
      "a uses command:test.nope, which is no command.",
      "typo: its input must have required properties say.",
      "typo: /says isn't something it takes.",
      "inner: It takes no x.",
      "inner: n must be a number.",
      "gone uses the workflow gone, which isn't published.",
      "self uses command:workflow.run, which is no command.",
    ]);
  });

  it("leaves a value that isn't known yet to the step", async () => {
    const { around } = await kitchen();
    const limit = { id: "last", task: "command:test.read", input: { limit: "$n" } };
    expect(await problemsIn(flowOf([limit], { inputs: NUMBER }), around)).toEqual([]);
    const typed = { ...limit, input: { limit: "ten" } };
    expect(await problemsIn(flowOf([typed]), around)).toEqual(["last: /limit must be integer."]);
  });

  it("are refused as it starts: what it is given, and workflows that run each other", async () => {
    const step = (task: string) => ({ id: "last", task, input: {} });
    const { run } = await kitchen({
      a: flowOf([step("workflow:b")]),
      b: flowOf([step("workflow:a")]),
    });
    const flow = flowOf([echo("last", 1)], { inputs: NUMBER });
    expect(await refusal(run(flow))).toContain("w can't run. It needs n.");
    expect(await refusal(run(flow, { n: "x", m: 1 }))).toContain(
      "It takes no m. n must be a number.",
    );
    expect(await refusal(run(flowOf([step("workflow:a")])))).toContain("in a circle: w, a, b, a.");
  });
});

describe("a step that changes something", () => {
  it("asks with what it would send, and goes ahead only on a yes", async () => {
    const { run, read, reply, sent, told } = await kitchen();
    const id = await run(flowOf([echo("a", "Hello"), send("last", { text: "$a" })]));
    expect([sent, (await read(id)).state]).toEqual([[], "waiting"]);
    expect(told.map(({ step }) => step.asks?.words)).toEqual([await reply(`${id}.last`)]);
    expect(told[0]?.step.asks?.words).toBe(
      "Weekly asks to run test.send with:\n\nsay:\n  text: Hello",
    );
    expect([sent, (await read(id)).result]).toEqual([[{ text: "Hello" }], { text: "Hello" }]);
  });

  it("ends on a no, and asks and tells again when tried again", async () => {
    const { run, k, read, reply, sent, told } = await kitchen();
    const id = await run(flowOf([send("last", 1)]));
    await reply(`${id}.last`, false);
    expect(await read(id)).toMatchObject({ state: "failed", error: "last: It was turned down." });
    await retry(k, LI, id);
    await drain(k);
    await reply(`${id}.last`);
    expect(sent).toEqual([1]);
    expect(told.map(({ why }) => why)).toEqual([undefined, "last: It was turned down.", undefined]);
  });

  it("repeats nothing that was done when a later step is tried again", async () => {
    const { run, k, read, reply, sent, state } = await kitchen();
    state.broken = true;
    const id = await run(
      flowOf([{ id: "a", task: "command:test.read", input: {} }, send("last", "$a.rows")]),
    );
    await reply(`${id}.last`);
    expect(await read(`${id}.last`)).toMatchObject({ state: "unknown" });
    expect((await read(id)).error).toMatch(/^last: No line\. The change may or may not/);
    state.broken = false;
    await retry(k, LI, id);
    await drain(k);
    await reply(`${id}.last`);
    expect([state.reads, sent]).toEqual([1, [[{ "orders.count": 0 }]]]);
    expect((await read(id)).state).toBe("done");
  });

  it("carries on as it started when the workflow is edited", async () => {
    const { run, flows, k, read, reply, sent } = await kitchen();
    const id = await run(flowOf([send("a", "old a"), send("last", "old b")]));
    flows["w"] = flowOf([send("last", "new")]);
    await reply(`${id}.a`);
    await drain(k);
    await reply(`${id}.last`);
    expect([sent, (await read(id)).result]).toEqual([["old a", "old b"], "old b"]);
  });
});

it("runs another workflow as a step, which asks for itself", async () => {
  const inner = flowOf([send("last", "$n")], { title: "Inner", inputs: NUMBER });
  const { run, read, reply, told } = await kitchen({ inner });
  const id = await run(
    flowOf([echo("a", 7), { id: "last", task: "workflow:inner", input: { n: "$a" } }]),
  );
  expect(told.map(({ title, run: asked }) => [title, asked])).toEqual([["Inner", `${id}.last`]]);
  await reply(`${id}.last.last`);
  expect((await read(id)).result).toBe(7);
});

it("runs with its person's own access", async () => {
  const { run, read } = await kitchen();
  const id = await run(flowOf([{ id: "last", task: "command:test.secret", input: { say: 1 } }]));
  expect((await read(id)).error).toMatch(/needs the developer role/);
});

it("counts days from the one a routine is due on, where the client is", () => {
  const at = new Date("2026-03-02T03:00:00Z");
  const given = { from: "$due-7d", to: "$due", next: "$due+1d", n: 3, text: "$dues" };
  expect(givenOn(given, { timezone: "America/New_York", at })).toEqual({
    ...{ from: "2026-02-22", to: "2026-03-01", next: "2026-03-02", n: 3, text: "$dues" },
  });
});
