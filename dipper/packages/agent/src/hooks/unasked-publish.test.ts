// Publishing model edits in Auto (concept/commands.md): alone or together, they run without
// Dipper's question when the person clearly asked for each, and are asked about otherwise.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  authorIn,
  commitAll,
  logOf,
  memoryAppDrafts,
  memoryStores,
  repoWithModel,
  resetCube,
  resultOf,
  reviewed,
  runCommand,
  startFakeCube,
  type Context,
  type Decider,
  type StoredRoutine,
} from "@dipper/core";
import type { JsonObject, Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { afterAll, beforeEach, expect, it, vi } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { AgentEvent, ApprovalMode } from "../browser.ts";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";
import { jevJudge, type Judge } from "./judge.ts";

const OMAR = "omar@acme.com";
const VIEW = `views:
  - name: totals
    title: Totals
    cubes:
      - join_path: orders
        includes: [count]
    access_policy:
      - group: finance
        member_level: { includes: "*" }
`;
/** What the fake Cube answers each check of a field with. */
const EMPTY = { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] };
const cube = await startFakeCube();
afterAll(() => {
  cube.close();
});

let repoDir: string;
let author: Context;

beforeEach(async () => {
  repoDir = await repoWithModel();
  await mkdir(join(repoDir, "model/views"), { recursive: true });
  await writeFile(join(repoDir, "model/views/totals.yml"), VIEW);
  await commitAll(repoDir, "Add totals");
  await reviewed(repoDir, "orders", [{ name: "order_value", pii: false }]);
  resetCube(cube);
  cube.replies.push(...Array.from({ length: 12 }, () => EMPTY));
  cube.members.get("everyone")?.push({ name: "totals.count", kind: "measure" });
  author = {
    ...authorIn(cube, OMAR, repoDir),
    surface: { name: "chat" },
    drafts: memoryAppDrafts(),
  };
  await saved("cube.edit", {
    cube: "products",
    edits: [{ old: "title: Products", new: "title: Goods" }],
  });
});

const Saved = Type.Object({ version: Type.Integer() });

async function saved(command: string, input: object): Promise<number> {
  return Value.Parse(Saved, resultOf(await runCommand(command, input, author))).version;
}

/** An edit of the orders cube, and one of who sees the totals view, both drafted. */
const cubeEdit = async () => ({
  kind: "cube.edit",
  name: "orders",
  version: await saved("cube.edit", {
    cube: "orders",
    edits: [{ old: "title: Orders", new: "title: Orders placed" }],
  }),
});
const viewEdit = async () => ({
  kind: "cube.view.edit",
  name: "totals",
  version: await saved("cube.view.edit", {
    view: "totals",
    edits: [{ old: "group: finance", new: "group: everyone" }],
  }),
});

const YES = { wanted: 0.98, target: 0.97, standing: 0.96 };
const clear: Judge = async () => Promise.resolve({ allow: true, probabilities: YES });

interface Options {
  readonly judge?: Judge;
  readonly approval?: ApprovalMode;
}

const done = fauxAssistantMessage("Done.");
const lastResult = (messages: readonly Message[]): string =>
  messages.flatMap((m) => (m.role === "toolResult" ? [messageText(m.content)] : [])).at(-1) ?? "";

/** Has the agent make the call, and says what came of it. */
async function chat(
  tool: string,
  args: JsonObject,
  { judge = clear, approval = "auto" }: Options = {},
) {
  const before = await logOf(repoDir);
  let told = "";
  const calls = (name: string, input: JsonObject) =>
    fauxAssistantMessage(fauxToolCall(name, input), { stopReason: "toolUse" });
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    judge,
    captureContext: async () => Promise.resolve(author),
    responses: [
      // Reading a draft brings the set's rules and the batch tool.
      calls("run_command", {
        command: "draft.get",
        input: { kind: "cube.edit", name: "products" },
      }),
      calls(tool, args),
      ({ messages }) => {
        told = lastResult(messages);
        // A set whose rules hadn't come yet refuses the first call.
        return told.includes("rules you haven't read") ? calls(tool, args) : done;
      },
      ({ messages }) => {
        told = lastResult(messages);
        return done;
      },
    ],
  });
  const { id } = await agent.create(OMAR, { approval });
  const events: AgentEvent[] = [];
  const stop = await agent.watch(OMAR, id, (event) => events.push(event));
  await agent.send(OMAR, id, { text: "Make and publish both changes." });
  await agent.idle(OMAR, id);
  const detail = await agent.get(OMAR, id);
  await stop();
  await agent.close();
  const log = await logOf(repoDir);
  return {
    commits: log.length - before.length,
    asked: detail?.questions.length ?? 0,
    unasked: detail?.history.flatMap((item) =>
      item.type === "tool" && item.unasked !== undefined ? [item.unasked] : [],
    ),
    changed: events.flatMap((event) => (event.type === "tool_end" ? (event.changed ?? []) : [])),
    told,
  };
}

const publish = (input: JsonObject) => ({ command: "draft.publish", input });

/** Two new metrics, drafted, which a run_command batch publishes in one commit. */
async function draftMetrics(more = ""): Promise<JsonObject[]> {
  const drafts: JsonObject[] = [];
  for (const title of ["Big orders", "Huge orders"]) {
    const version = Value.Parse(
      Saved,
      resultOf(
        await runCommand(
          "metric.draft",
          {
            cube: "orders",
            title,
            description: `${title}, by value. ${more}`.trim(),
            type: "count",
            filter: "{CUBE}.order_value > 200",
            format: "number",
            better: "higher",
          },
          author,
        ),
      ),
    ).version;
    drafts.push({
      kind: "metric",
      name: `orders.${title.toLowerCase().replace(" ", "_")}`,
      version,
    });
  }
  const names = ["count", "big_orders", "huge_orders"];
  cube.draftMembers.set(
    "everyone",
    names.map((name) => ({ name: `orders.${name}`, kind: "measure" })),
  );
  return drafts;
}

const metrics = async (more = ""): Promise<JsonObject> => ({ drafts: await draftMetrics(more) });

/** Formats model drafts as a run_command batch. */
async function metricBatch(more = ""): Promise<JsonObject> {
  const drafts = await draftMetrics(more);
  return {
    calls: drafts.map((input) => ({ command: "draft.publish", input })),
  };
}

/** Two changes one run_command batch takes. */
const TOGETHER = {
  calls: [
    {
      command: "term.publish",
      input: { id: "stockist", title: "Stockist", description: "A shop that sells us." },
    },
    {
      command: "term.publish",
      input: { id: "whale", title: "Whale", description: "A very big customer." },
    },
  ],
};

it.each([
  ["cube.edit", cubeEdit, "orders"],
  ["cube.view.edit, with who sees it", viewEdit, "totals"],
])("publishes a %s unasked on a clear yes", async (_kind, edit, name) => {
  const { commits, asked, unasked } = await chat("run_command", publish(await edit()));
  expect({ commits, asked }).toEqual({ commits: 1, asked: 0 });
  expect(unasked).toEqual([expect.stringContaining("Ran without asking: ")]);
  expect(unasked?.[0]?.toLowerCase()).toContain(name);
});

it("publishes a batch of drafts unasked, judging each", async () => {
  const judge = vi.fn(clear);
  const ran = await chat("run_command", await metricBatch(), { judge });
  expect(ran).toMatchObject({ commits: 1, asked: 0, changed: ["draft.publish"] });
  expect(judge.mock.calls.map(([{ input }]) => input)).toMatchObject([
    { name: "orders.big_orders" },
    { name: "orders.huge_orders" },
  ]);
  expect(ran.unasked).toEqual([
    expect.stringMatching(/^Ran without asking: .*big_orders.*huge_orders/),
  ]);
  expect(ran.told).toContain("without asking");
});

it("publishes an app in the same commit as the metrics it reads", async () => {
  const [big] = await draftMetrics();
  const edit = {
    app: "check",
    ops: [{ op: "dataset.add", name: "big", dataset: { measures: ["orders.big_orders"] } }],
  };
  resultOf(await runCommand("app.create", { app: "check", title: "Check" }, author));
  const version = Value.Parse(Saved, resultOf(await runCommand("app.edit", edit, author))).version;
  const judge = vi.fn(clear);
  const ran = await chat(
    "run_command",
    {
      calls: [
        { command: "draft.publish", input: big ?? {} },
        { command: "app.publish", input: { app: "check", version } },
      ],
    },
    { judge },
  );
  expect(ran).toMatchObject({ commits: 1, asked: 0, changed: ["draft.publish"] });
  expect(described(judge)).toMatchObject([
    expect.stringContaining("Big orders"),
    expect.stringMatching(/big/i),
  ]);
});

it("makes several changes unasked through run_command batch, and says how each went", async () => {
  const ran = await chat("run_command", TOGETHER);
  expect(ran).toMatchObject({ commits: 2, asked: 0, changed: ["term.publish"] });
  expect(ran.told).toMatch(/1\. term\.publish.*2\. term\.publish/s);
});

/** What the judge was told each change does, in Dipper's words. */
const described = (judge: ReturnType<typeof vi.fn<Judge>>): (string | undefined)[] =>
  judge.mock.calls.map(([{ description }]) => description);

it("tells Jev all a cube.edit changes, and that it changes who can see the cube", async () => {
  const judge = vi.fn<Judge>(clear);
  const version = await saved("cube.edit", {
    cube: "orders",
    edits: [
      { old: "title: Orders", new: "title: Orders placed" },
      { old: "excludes: [cogs]", new: "excludes: []" },
    ],
  });
  await chat("run_command", publish({ kind: "cube.edit", name: "orders", version }), { judge });
  const [description, ...more] = described(judge);
  expect(more).toEqual([]);
  expect(description).toStartWith("Edits the cube orders.");
  expect(description).toContain("Retitles the metric count.");
  expect(description).toContain("Changes who can see orders: its access policy");
});

it("tells Jev who a cube.view.edit shows more to", async () => {
  const judge = vi.fn<Judge>(clear);
  // Cube, reading the model as drafted, shows everyone the field only finance had.
  const everyone = cube.members.get("everyone") ?? [];
  cube.draftMembers.set("everyone", everyone);
  cube.members.set(
    "everyone",
    everyone.filter(({ name }) => name !== "totals.count"),
  );
  await chat("run_command", publish(await viewEdit()), { judge });
  const [description] = described(judge);
  expect(description).toStartWith("Edits the Cube view totals.");
  expect(description).toContain("Changes who can see totals: everyone gains count");
});

it("tells Jev what each draft in a batch does", async () => {
  const judge = vi.fn<Judge>(clear);
  await chat("run_command", await metricBatch(), { judge });
  const [big, huge, ...more] = described(judge);
  expect(more).toEqual([]);
  expect(big).toMatch(/^Adds the metric "Big orders" to orders, for .*order_value > 200/s);
  expect(huge).toMatch(/^Adds the metric "Huge orders" to orders, for .*order_value > 200/s);
});

it("tells Jev what every draft of one draft.publish does", async () => {
  const judge = vi.fn<Judge>(clear);
  await chat("run_command", publish(await metrics()), { judge });
  const [both, ...more] = described(judge);
  expect(more).toEqual([]);
  expect(both).toMatch(/"Big orders".*"Huge orders"/s);
});

it("asks about a batch when Jev can't be sent all one draft changes", async () => {
  const decide = vi.fn<Decider>(async () => Promise.resolve({ ok: true, probabilities: YES }));
  const judge = jevJudge(decide, () => undefined);
  const long = await metricBatch("Long. ".repeat(700));
  expect(await chat("run_command", long, { judge })).toMatchObject({
    commits: 0,
    asked: 1,
  });
});

const unsure: Judge = async () => Promise.resolve({ allow: false });
const onlyFirst = (): Judge => {
  let asked = 0;
  return async () => Promise.resolve({ allow: asked++ === 0, probabilities: YES });
};
const calls: [string, string, () => Promise<JsonObject>][] = [
  ["cube.edit", "run_command", async () => publish(await cubeEdit())],
  ["cube.view.edit", "run_command", async () => publish(await viewEdit())],
  ["model batch", "run_command", metricBatch],
  ["general batch", "run_command", async () => Promise.resolve(TOGETHER)],
];

it.each(calls)("asks once about %s when Jev is unsure, or in Manual", async (_name, tool, args) => {
  const input = await args();
  for (const options of [{ judge: unsure }, { approval: "manual" as const }]) {
    const { commits, asked, unasked } = await chat(tool, input, options);
    expect({ commits, asked, unasked }).toEqual({ commits: 0, asked: 1, unasked: [] });
  }
});

it.each(calls.slice(2))(
  "asks about all of %s when one isn't a clear yes",
  async (_n, tool, args) => {
    const { commits, asked } = await chat(tool, await args(), { judge: onlyFirst() });
    expect({ commits, asked }).toEqual({ commits: 0, asked: 1 });
  },
);

const RECURRING: StoredRoutine = {
  id: "weekly",
  owner: OMAR,
  name: "Weekly tidy",
  kind: "recurring",
  schedule: "0 9 * * 1",
  runAt: null,
  prompt: "Tidy the model",
  skill: null,
  skillInputs: {},
  delivery: "always",
  conversation: "2",
  grants: [],
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-18T14:00:00.000Z",
  updatedAt: "2026-11-18T14:00:00.000Z",
};

it.each(calls.slice(2))("asks about %s in a recurring routine", async (_n, tool, args) => {
  const input = await args();
  const { routines } = memoryStores(() => undefined);
  await routines.create(RECURRING);
  // The chat under test is the routine's own, whatever ID it gets.
  const list = async () => routines.list({ owner: OMAR });
  author = { ...author, routines: { ...routines, list } };
  const judge = vi.fn(clear);
  const { commits, asked } = await chat(tool, input, { judge });
  expect({ commits, asked }).toEqual({ commits: 0, asked: 1 });
  expect(judge).not.toHaveBeenCalled();
});

it("asks, without Jev, when the draft moved past the version the publish names", async () => {
  const judge = vi.fn(clear);
  const edit = await cubeEdit();
  await saved("cube.edit", {
    cube: "orders",
    version: edit.version,
    edits: [{ old: "Cost of goods", new: "Cost" }],
  });
  const view = await viewEdit();
  await saved("cube.view.edit", {
    view: "totals",
    version: view.version,
    edits: [{ old: "title: Totals", new: "title: All" }],
  });
  for (const draft of [edit, view]) {
    const { commits, asked } = await chat("run_command", publish(draft), { judge });
    expect({ commits, asked }).toEqual({ commits: 0, asked: 1 });
  }
  expect(judge).not.toHaveBeenCalled();
});

it("sends a batch back to the agent when a draft moved past the version it names", async () => {
  const judge = vi.fn(clear);
  const [first, second] = [await metricBatch(), await metricBatch()];
  expect(second).not.toEqual(first);
  const { commits, told } = await chat("run_command", first, { judge });
  expect(commits).toBe(0);
  expect(told).toContain("Read the draft again");
  expect(judge).not.toHaveBeenCalled();
});
