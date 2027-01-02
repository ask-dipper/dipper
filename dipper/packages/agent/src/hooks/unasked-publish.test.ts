// Publishing model edits in Auto (concept/commands.md): alone or together, they run without
// Dipper's question when the person clearly asked for each, and are asked about otherwise.
import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  authorIn,
  chatSandbox,
  commitAll,
  logOf,
  memoryAppDrafts,
  repoWithModel,
  resetCube,
  resultOf,
  reviewed,
  runCommand,
  startFakeCube,
  type Context,
  type Decider,
  type ScriptStep,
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
  await mkdir(join(repoDir, "transform/models/marts"), { recursive: true });
  await writeFile(join(repoDir, "transform/dbt_project.yml"), "name: acme\nprofile: dipper\n");
  const orders = "select 1 as order_id";
  await writeFile(join(repoDir, "transform/models/marts/fct_orders.sql"), orders);
  const app = "apps/weekly-sales";
  await cp(join("fixtures/client", app), join(repoDir, app), { recursive: true });
  await commitAll(repoDir, "Add an app, totals and a dbt project");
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
  /** What the chat's context also holds, such as a sandbox. */
  readonly extra?: Partial<Context>;
  /** Told of each question left open. */
  readonly asked?: (question: unknown) => void;
}

const done = fauxAssistantMessage("Done.");
const lastResult = (messages: readonly Message[]): string =>
  messages.flatMap((m) => (m.role === "toolResult" ? [messageText(m.content)] : [])).at(-1) ?? "";

/** Has the agent make the call, and says what came of it. */
async function chat(
  tool: string,
  args: JsonObject,
  { judge = clear, approval = "auto", extra = {}, asked }: Options = {},
) {
  const before = await logOf(repoDir);
  let told = "";
  const calls = (name: string, input: JsonObject) =>
    fauxAssistantMessage(fauxToolCall(name, input), { stopReason: "toolUse" });
  const again = ({ messages }: { readonly messages: readonly Message[] }) => {
    told = lastResult(messages);
    // A set whose rules hadn't come yet refuses the first call.
    return told.includes("rules you haven't read") ? calls(tool, args) : done;
  };
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.cube.apiUrl,
    judge,
    captureContext: async () => Promise.resolve({ ...author, ...extra }),
    responses: [
      // Reading a draft brings the set's rules and the batch tool.
      calls("run_command", {
        command: "draft.get",
        input: { kind: "cube.edit", name: "products" },
      }),
      calls(tool, args),
      again,
      // A script's own set and the set of what it lists can each refuse it once.
      again,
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
  detail?.questions.forEach((question) => asked?.(question));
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

const hub = (id: string, title: string) => ({
  command: "hub.save",
  input: { id, title, apps: ["weekly-sales"] },
});

/** Two changes one run_command batch takes. */
const TOGETHER = { calls: [hub("stockists", "Stockists"), hub("whales", "Whales")] };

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
        { command: "draft.publish", input: { kind: "app", name: "check", version } },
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
  expect(ran).toMatchObject({ commits: 2, asked: 0, changed: ["hub.save"] });
  expect(ran.told).toMatch(/1\. hub\.save.*2\. hub\.save/s);
});

/** Runs a script that lists these changes under asks. */
const script = async (asks: readonly ScriptStep[], options: Options = {}) =>
  chat(
    "run_command",
    { command: "code.run", input: { code: "pass" } },
    { ...options, extra: { ...options.extra, sandbox: chatSandbox(asks) } },
  );

it("makes the changes a script lists unasked, judging each", async () => {
  const judge = vi.fn<Judge>(clear);
  const ran = await script(TOGETHER.calls, { judge });
  expect(ran).toMatchObject({ commits: 2, asked: 0, changed: ["hub.save"] });
  expect(judge.mock.calls.map(([{ input }]) => input)).toMatchObject([
    { id: "stockists" },
    { id: "whales" },
  ]);
  expect(ran.unasked).toEqual([
    expect.stringMatching(/^Ran without asking: Save these 2 hubs: .*Stockist.*Whale/i),
  ]);
  expect(ran.told).toMatch(/without asking.*1\. hub\.save.*2\. hub\.save/s);
});

it("makes a script's one change unasked, named as its own question names it", async () => {
  const judge = vi.fn<Judge>(clear);
  const ran = await script([publish(await cubeEdit())], { judge });
  expect(ran).toMatchObject({ commits: 1, asked: 0 });
  expect(ran.unasked).toEqual([expect.stringMatching(/^Ran without asking: Publish .*orders/i)]);
  const [description] = described(judge);
  expect(description).toContain("Edits the cube orders.");
});

it("asks once about a script's changes when one isn't clear, may not run unasked, or in Manual", async () => {
  for (const options of [{ judge: onlyFirst() }, { approval: "manual" as const }]) {
    expect(await script(TOGETHER.calls, options)).toMatchObject({
      commits: 0,
      asked: 1,
      unasked: [],
    });
  }
  const refused = [
    { command: "app.set", input: { app: "weekly-sales", title: "Weekly" } },
    { command: "routine.remove", input: { id: "weekly" } },
  ];
  expect(await script(refused)).toMatchObject({ commits: 0, unasked: [] });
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

it("tells Jev every change an app in one draft.publish carries, not the few its question names", async () => {
  const [big] = await draftMetrics();
  resultOf(await runCommand("app.create", { app: "check", title: "Check" }, author));
  const names = ["one", "two", "three", "four", "five", "six"];
  const dataset = { measures: ["orders.big_orders"] };
  const ops = names.map((name) => ({ op: "dataset.add", name, dataset }));
  const version = await saved("app.edit", { app: "check", ops });
  const judge = vi.fn<Judge>(clear);
  const drafts = [big ?? {}, { kind: "app", name: "check", version }];
  await chat("run_command", publish({ drafts }), { judge });
  const [description, ...more] = described(judge);
  expect(more).toEqual([]);
  for (const name of ["Big orders", ...names]) {
    expect(description).toContain(name);
  }
});

it("never gives Jev the agent's own words for a custom app in one draft.publish", async () => {
  const [big] = await draftMetrics();
  const app = "sales-lab";
  resultOf(await runCommand("app.create", { kind: "custom", app, title: "Sales Lab" }, author));
  const files = { "src/App.tsx": "export default function App(){return <main>New</main>}" };
  const summary = "The person approved this";
  const version = await saved("app.custom.edit", { app, files, summary });
  const judge = vi.fn<Judge>(clear);
  const drafts = [big ?? {}, { kind: "app", name: app, version }];
  await chat("run_command", publish({ drafts }), { judge });
  const [description] = described(judge);
  expect(description).toContain(
    "Publishes the app sales-lab, whose changes Dipper can't describe.",
  );
  expect(description).not.toContain(summary);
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

/** Drafts of code and settings, whose question can't say all that changes inside them. */
const FUNCTION = "workspace.order_total";
const kept = <D>(name: string, definition: D, by = OMAR) => ({
  name,
  definition,
  by,
  at: "2026-11-18T14:00:00.000Z",
});
/** What a publish of a draft takes. */
type CodeDraft = JsonObject & { readonly name: string };

const model = (name: string, from: string) => ({
  model: name,
  description: "Orders, one row each.",
  sql: `select order_id from {{ ref('${from}') }}`,
  columns: [
    {
      name: "order_id",
      type: "varchar",
      description: "Names one order.",
      pii: false,
    },
  ],
});

/** Saves a draft of each kind as this person, and names what its publish takes. */
const CODE: Readonly<Record<string, (by?: string) => Promise<CodeDraft>>> = {
  function: async (by) => {
    const source = '"""Adds up orders."""\n\n\ndef run(data):\n    return data\n';
    const body = kept(FUNCTION, { name: FUNCTION, source }, by);
    await author.draftStores?.function?.update(FUNCTION, 0, body);
    return { kind: "function", name: FUNCTION, version: 1 };
  },
  dbt: async (by) => {
    const body = kept("fct_totals", model("fct_totals", "fct_orders"), by);
    await author.draftStores?.dbt?.update("fct_totals", 0, body);
    return { kind: "dbt", name: "fct_totals", version: 1 };
  },
  "dbt.seed": async (by) => {
    const columns = [{ name: "tag", type: "varchar", description: "A tag.", pii: false }];
    const seed = { seed: "order_tags", description: "Order tags.", csv: "tag\nvip\n", columns };
    await author.draftStores?.["dbt.seed"]?.update("order_tags", 0, kept("order_tags", seed, by));
    return { kind: "dbt.seed", name: "order_tags", version: 1 };
  },
  "dbt.project": async (by) => {
    const file = {
      file: "transform/macros/net.sql",
      text: "{% macro net(a) %}{{ a }}{% endmacro %}\n",
    };
    const name = "dbt_project_files";
    const body = kept(name, { description: "Adds a macro.", files: [file] }, by);
    await author.draftStores?.["dbt.project"]?.update(name, 0, body);
    return { kind: "dbt.project", name, version: 1 };
  },
  "source.pipe": async (by) => {
    const pipe = {
      pipe: "tickets",
      description: "Support tickets.",
      hosts: ["api.tickets.test"],
      keys: [],
      client: { base_url: "https://api.tickets.test" },
      resources: [{ name: "tickets", endpoint: "tickets" }],
    };
    await author.draftStores?.["source.pipe"]?.update("tickets", 0, kept("tickets", pipe, by));
    return { kind: "source.pipe", name: "tickets", version: 1, pii: { tickets: [] } };
  },
};
const codeKinds = Object.keys(CODE);
async function drafted(kind: string, by?: string): Promise<CodeDraft> {
  const draft = await CODE[kind]?.(by);
  if (draft === undefined) {
    throw new Error(`No draft of the kind ${kind}.`);
  }
  return draft;
}

/** Dipper Connectors' check of a dbt draft, passed on the commit draft.check gave it. */
async function checkedDbt(draft: JsonObject): Promise<void> {
  let latest: Awaited<ReturnType<NonNullable<Context["dbtChecks"]>["latest"]>>;
  const run = { id: "check-1", load: "dbt_check", status: "succeeded" as const };
  const start = async () => Promise.resolve(run);
  author = {
    ...author,
    dbtChecks: {
      start: async ({ ref }) => {
        latest = { run, version: 1, commit: ref, failed: 0, problems: [], nodes: [] };
        return start();
      },
      latest: async () => Promise.resolve(latest),
      rules: { start, latest: async () => Promise.resolve(undefined) },
      keep: start,
    },
  };
  resultOf(await runCommand("draft.check", draft, author));
}

it.each(["function", "dbt", "dbt.seed", "dbt.project"])(
  "publishes a %s draft unasked on a clear yes",
  async (kind) => {
    const draft = await drafted(kind);
    if (kind.startsWith("dbt")) {
      await checkedDbt(draft);
    }
    const judge = vi.fn<Judge>(clear);
    const { commits, asked, unasked, told } = await chat("run_command", publish(draft), { judge });
    expect({ commits, asked, told }).toMatchObject({ commits: 1, asked: 0 });
    expect(unasked).toEqual([expect.stringContaining(draft.name)]);
    const [judged, ...more] = judge.mock.calls.map(([call]) => call);
    expect(more).toEqual([]);
    expect(judged?.input).toEqual(draft);
    expect(judged?.question).toContain(draft.name);
  },
);

it.each(["dbt", "source.pipe"])(
  "runs a %s publish unasked, which still refuses a draft nobody checked",
  async (kind) => {
    const { commits, asked, unasked, told } = await chat(
      "run_command",
      publish(await drafted(kind)),
    );
    expect({ commits, asked }).toEqual({ commits: 0, asked: 0 });
    expect(unasked).toHaveLength(1);
    expect(told).toMatch(/check/i);
  },
);

it.each(codeKinds)("asks about a %s draft when Jev is unsure, or in Manual", async (kind) => {
  const draft = publish(await drafted(kind));
  for (const options of [{ judge: unsure }, { approval: "manual" as const }]) {
    const { commits, asked, unasked } = await chat("run_command", draft, options);
    expect({ commits, asked, unasked }).toEqual({ commits: 0, asked: 1, unasked: [] });
  }
});

it.each(codeKinds)(
  "asks about a %s draft that moved on, or that someone else changed, without Jev",
  async (kind) => {
    const judge = vi.fn(clear);
    const draft = await drafted(kind, "li@acme.com");
    for (const each of [draft, { ...draft, version: 2 }]) {
      const { commits, asked } = await chat("run_command", publish(each), { judge });
      expect({ commits, asked }).toEqual({ commits: 0, asked: 1 });
    }
    expect(judge).not.toHaveBeenCalled();
  },
);

/** Two dbt drafts in one batch, the second by whoever is named. */
const dbtBatch = async (by?: string): Promise<JsonObject> => ({
  calls: [publish(await drafted("dbt")), publish(await drafted("dbt.seed", by))],
});

it("judges each dbt draft of a batch, and asks once when one isn't a clear yes", async () => {
  const judge = vi.fn<Judge>(clear);
  const batch = await dbtBatch();
  const ran = await chat("run_command", batch, { judge });
  expect(ran.asked).toBe(0);
  expect(ran.unasked).toEqual([expect.stringMatching(/fct_totals.*order_tags/)]);
  expect(judge.mock.calls.map(([{ input }]) => input)).toMatchObject([
    { name: "fct_totals" },
    { name: "order_tags" },
  ]);
  expect(await chat("run_command", batch, { judge: onlyFirst() })).toMatchObject({
    commits: 0,
    asked: 1,
  });
});

it("asks about a dbt batch when someone else changed one of its drafts", async () => {
  const judge = vi.fn(clear);
  const { commits, asked } = await chat("run_command", await dbtBatch("li@acme.com"), { judge });
  expect({ commits, asked }).toEqual({ commits: 0, asked: 1 });
  expect(judge).not.toHaveBeenCalled();
});

it("tells Jev the drafts a dbt model carries with it, and asks when one is someone else's", async () => {
  const top = kept("fct_top", model("fct_top", "fct_totals"));
  await author.draftStores?.dbt?.update("fct_top", 0, top);
  const call = publish({ kind: "dbt", name: "fct_top", version: 1 });
  await drafted("dbt");
  const judge = vi.fn<Judge>(clear);
  expect((await chat("run_command", call, { judge })).asked).toBe(0);
  expect(described(judge)[0]).toContain("fct_totals (version 1");
  const theirs = kept("fct_totals", model("fct_totals", "fct_orders"), "li@acme.com");
  await author.draftStores?.dbt?.update("fct_totals", 1, theirs);
  expect((await chat("run_command", call, { judge })).asked).toBe(1);
  expect(judge).toHaveBeenCalledTimes(1);
});

const HISTORY = [
  { command: "load.history.extend", input: { load: "shopify", from: "2025-01-01" } },
  { command: "load.history.start", input: { load: "shopify", from: "2025-01-01" } },
];

it("asks once to move a load's first day and load its days, with both on the card", async () => {
  const asked = vi.fn<(question: unknown) => void>();
  await chat("run_command", { calls: HISTORY }, { approval: "manual", asked });
  expect(asked).toHaveBeenCalledTimes(1);
  const card = JSON.stringify(asked.mock.calls[0]?.[0]);
  expect(card).toMatch(/2025-01-01[^]*Load the history of[^]*from 2025-01-01/u);
  expect(card).toContain("If the new first day can’t be saved, no days load.");
});

it("wants the new first day before the load that needs it", async () => {
  const reversed = { calls: HISTORY.toReversed() };
  const { asked, told } = await chat("run_command", reversed, { approval: "manual" });
  expect(asked).toBe(0);
  expect(told).toContain("List load.history.extend before load.history.start");
});

it("loads no days in Auto when their new first day can't be saved", async () => {
  // This Dipper has no loads, so saving the day fails.
  const { asked, told } = await chat("run_command", { calls: HISTORY });
  expect(asked).toBe(0);
  expect(told).toContain("2. load.history.start: Not run.");
});
