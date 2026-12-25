// workflow.* and what is around it, with the real commands: from a draft an editor publishes to a
// send they allow in Inbox, by hand and on a routine (concept/workflows.md).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import type { Context } from "../command.ts";
import {
  analysisFixture,
  functionSandbox,
  returnedFixture,
  type Start,
} from "../functions/fixtures.ts";
import { memoryDrafts } from "../drafts/store.ts";
import type { DraftStores } from "../drafts/stores.ts";
import { openDraftStores } from "./draft.ts";
import { InboxItem, InboxList } from "../inbox/schema.ts";
import { drain } from "../kernel/steps.ts";
import { runCommand } from "../registry.ts";
import { workflowKernel } from "../test/workflows.ts";
import { memoryStores } from "../stores.ts";
import { WorkRun } from "../tasks/schema.ts";
import { clientRepo } from "../test/client-repo.ts";
import { salesCube } from "../test/drafts-repo.ts";
import { answer } from "../test/result.ts";
import { dueRoutines } from "../test/routines.ts";
import { RoutineView } from "../routines/schema.ts";
import { validateRepo } from "../validate-repo.ts";
import { everyCommand } from "../registry.ts";

const SOURCE = `"""Groups customers."""

import pandas as pd


def run(data: pd.DataFrame, groups: int):
    return {}
`;
const GROUPS = {
  name: "weekly_groups",
  title: "Customer groups",
  inputs: {
    from: { type: "date" },
    to: { type: "date", default: "2026-11-18" },
    groups: { type: "number", default: 2 },
  },
  steps: [
    {
      id: "customers",
      task: "command:query.run",
      input: {
        measures: ["orders.count"],
        dimensions: ["orders.region"],
        timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["$from", "$to"] }],
      },
    },
    {
      id: "grouped",
      task: "function:workspace.groups",
      input: { tables: { data: { rows: "$customers.rows" } }, params: { groups: "$groups" } },
    },
    {
      id: "names",
      task: "command:ai.ask",
      input: {
        ask: "Name each group.",
        source: { rows: "$grouped.tables.trends.rows" },
        columns: [{ name: "group_name", type: "string", about: "Two or three words" }],
      },
    },
    {
      id: "tell",
      task: "command:inbox.send",
      input: { to: ["sam@acme.com"], text: "$grouped.summary" },
    },
  ],
  output: { groups: "$names.tables.rows", note: "$grouped.summary" },
};
const REFUSED = (code: string, words: string) => ({
  ok: false,
  error: { code, message: saying(words) },
});

const saying = (words: string): unknown => expect.stringContaining(words);

const cube = salesCube();
let repo: string;
let at: Date;
let received: Start[];
let asked: string[];
let stores: ReturnType<typeof memoryStores> & { draftStores: DraftStores };

beforeEach(async () => {
  repo = await clientRepo(true);
  at = new Date("2026-11-18T14:00:00.000Z"); // Wednesday, 9:00 in New York.
  [received, asked] = [[], []];
  await mkdir(join(repo, "functions"));
  await writeFile(join(repo, "functions/groups.py"), SOURCE);
  await writeFile(join(repo, "dipper.config.yaml"), "timezone: America/New_York\n");
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.region", kind: "dimension", type: "string" },
    { name: "orders.ordered_at", kind: "dimension", type: "time" },
  ]);
  cube.replies.length = 0;
  const reply = {
    annotation: {
      measures: { "orders.count": { title: "Orders", shortTitle: "Orders", type: "number" } },
      dimensions: { "orders.region": { title: "Region", shortTitle: "Region", type: "string" } },
      timeDimensions: {},
    },
    data: [{ "orders.region": "East", "orders.count": 3 }],
  };
  cube.replies.push(reply, reply, reply);
  const draftStores = openDraftStores(memoryDrafts);
  stores = {
    ...memoryStores((error) => {
      throw error;
    }),
    draftStores,
  };
});

const usage = {
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0,
};
const as = (person = "li"): Context => ({
  ...{ ...cube.as(`${person}@acme.com`, repo), ...stores },
  ...{ now: () => at, timezone: "America/New_York" },
  sandbox: functionSandbox(() => returnedFixture(analysisFixture()), received),
  quickWriter: {
    model: "faux/one",
    ask: async ({ data }) => {
      asked.push(data);
      const value = { rows: [{ row: 1, group_name: "Regulars" }] };
      return Promise.resolve({ usage, hostKey: false, value });
    },
  },
});
const run = async (name: string, input: object, person = "li") =>
  runCommand(name, input, as(person));
const work = async () => {
  const later = new Date(at.getTime() + 1000);
  await drain(workflowKernel({ ...as(), now: () => later }, async () => Promise.resolve(as())));
};
const publish = async (
  flow: Omit<typeof GROUPS, "inputs" | "output" | "steps"> & {
    readonly steps: readonly object[];
  } = GROUPS,
  person = "li",
) => {
  const { name } = flow;
  expect(await run("workflow.draft", flow, person)).toMatchObject({ ok: true });
  return run("draft.publish", { kind: "workflow", name, version: 1 }, person);
};
const asks = async () =>
  answer(InboxList, await run("inbox.list", {})).items.filter(({ needsAnswer }) => needsAnswer);

it("goes from an editor's draft to a send they allow, with each step in sight", async () => {
  expect(await publish()).toMatchObject({
    ok: true,
    result: { file: "workflows/weekly_groups.yaml", changes: false, usedBy: [] },
  });
  expect(await run("workflow.list", {}, "sam")).toEqual({
    ...{ ok: true, result: [{ name: "weekly_groups", title: "Customer groups" }] },
  });
  const start = { name: "weekly_groups", input: { from: "2026-11-02" }, seconds: 0 };
  const started = answer(WorkRun, await run("workflow.run", start));
  expect(started.steps?.map(({ state }) => state)).toEqual(Array(4).fill("not_started"));
  await work();
  expect(received.at(-1)?.given).toMatchObject({
    ...{ name: "workspace.groups", params: { groups: 2 } },
    tables: { data: { columns: [{ name: "orders.region" }, { name: "orders.count" }] } },
  });
  expect(asked).toHaveLength(1);
  const waits = answer(WorkRun, await run("run.get", { run: started.id }));
  expect(waits).toMatchObject({
    title: "Customer groups",
    state: "waiting",
    page: `/runs/${started.id}`,
  });
  expect(waits.steps?.map(({ id, state }) => [id, state])).toEqual([
    ["customers", "done"],
    ["grouped", "done"],
    ["names", "done"],
    ["tell", "waiting"],
  ]);
  const [thread] = await asks();
  const item = answer(InboxItem, await run("inbox.get", { id: thread?.id }));
  const [message] = item.messages;
  expect(item).toMatchObject({ source: "workflow", subject: "Customer groups" });
  expect(message?.request?.description).toContain("Orders grew by about 3 per week.");
  const yes = { id: item.id, message: message?.id, version: item.version, decision: "allow" };
  expect(await run("inbox.answer", yes)).toMatchObject({ ok: true });
  await work();
  const sent = answer(InboxList, await run("inbox.list", {}, "sam")).items;
  expect(sent.map(({ preview }) => preview)).toEqual(["Orders grew by about 3 per week."]);
  expect(answer(WorkRun, await run("run.get", { run: started.id }))).toMatchObject({
    state: "done",
    result: {
      ...{ note: "Orders grew by about 3 per week." },
      groups: { rows: [{ change_per_period: 3, group_name: "Regulars" }] },
    },
  });
  const after = answer(InboxItem, await run("inbox.get", { id: item.id }));
  expect(after.messages[0]?.request).toMatchObject({ state: "succeeded", result: "It ran." });
  expect(await asks()).toEqual([]);
});

it("shows a run only to its person, and no more than its state to an admin", async () => {
  await publish();
  const start = { name: "weekly_groups", input: { from: "2026-11-02" }, seconds: 0 };
  const { id } = answer(WorkRun, await run("workflow.run", start));
  expect(await run("run.get", { run: id }, "sam")).toMatchObject(REFUSED("not_found", "no such"));
  const seen = answer(WorkRun, await run("run.get", { run: id }, "maya"));
  expect([seen.state, seen.steps, seen.title]).toEqual(["ready", undefined, undefined]);
});

it("declines from Inbox, and says so in the run", async () => {
  await publish();
  const start = { name: "weekly_groups", input: { from: "2026-11-02" }, seconds: 0 };
  const { id } = answer(WorkRun, await run("workflow.run", start));
  await work();
  const [thread] = await asks();
  const item = answer(InboxItem, await run("inbox.get", { id: thread?.id }));
  const no = { id: item.id, version: item.version, decision: "decline" };
  expect(await run("inbox.answer", { ...no, message: item.messages[0]?.id })).toMatchObject({
    result: { messages: [{ request: { state: "declined" } }] },
  });
  await work();
  expect(answer(WorkRun, await run("run.get", { run: id }))).toMatchObject({
    ...{ state: "failed", error: "tell: It was turned down." },
  });
  const told = answer(InboxItem, await run("inbox.get", { id: item.id }));
  expect(told.messages.at(-1)?.text).toBe("tell: It was turned down.");
});

it("tries a draft as its author, and names mistakes before it is saved", async () => {
  const broken = { ...GROUPS, steps: [{ ...GROUPS.steps[1], input: { params: { grps: 2 } } }] };
  expect(await run("workflow.draft", broken)).toMatchObject(
    REFUSED("invalid_input", "grouped: It needs data and groups. It takes no grps."),
  );
  await run("workflow.draft", GROUPS);
  const start = { name: "weekly_groups", input: { from: "2026-11-02" }, seconds: 0 };
  expect(await run("workflow.run", start)).toMatchObject(REFUSED("not_found", "no published"));
  expect(await run("workflow.run", { ...start, draft: true })).toMatchObject({ ok: true });
  expect(await run("workflow.run", { ...start, draft: true }, "ana")).toMatchObject(
    REFUSED("not_found", "no published"),
  );
  expect(await run("workflow.run", { ...start, draft: true, input: {} })).toMatchObject(
    REFUSED("invalid_input", "It needs from."),
  );
});

it("lets an editor publish a workflow of theirs, and still no function", async () => {
  expect(await run("workflow.draft", GROUPS, "sam")).toMatchObject(REFUSED("forbidden", "editor"));
  await run("workflow.draft", GROUPS);
  const theirs = { kind: "workflow", name: "weekly_groups", version: 1 };
  expect(await run("draft.publish", theirs, "ana")).toMatchObject({ ok: false });
  expect(await run("function.draft", { name: "workspace.mine", source: SOURCE })).toMatchObject({
    ok: true,
  });
  const mine = { kind: "function", name: "workspace.mine", version: 1 };
  for (const name of ["draft.publish", "draft.summary"]) {
    expect(await run(name, mine)).toMatchObject(REFUSED("forbidden", "A developer or an admin"));
  }
  expect(await run("draft.publish", { ...mine, kind: "metric", name: "orders.x" })).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  const several = { drafts: [{ kind: "metric", name: "orders.x", version: 1 }] };
  expect(await run("draft.publish", several)).toMatchObject({ error: { code: "forbidden" } });
  expect(await run("draft.publish", mine, "omar")).toMatchObject({ ok: true });
  expect(await run("draft.publish", theirs)).toMatchObject({ ok: true });
});

it("keeps what a routine or a workflow uses, and finds what is wrong in a file", async () => {
  await publish();
  await publish({
    ...{ name: "outer", title: "Outer" },
    steps: [{ id: "all", task: "workflow:weekly_groups", input: { from: "2026-11-02" } }],
  });
  expect(await run("workflow.remove", { name: "weekly_groups" })).toMatchObject(
    REFUSED("invalid_input", "the workflow outer"),
  );
  expect(await run("function.remove", { name: "workspace.groups" }, "omar")).toMatchObject(
    REFUSED("invalid_input", "the workflow weekly_groups"),
  );
  expect(await run("workflow.remove", { name: "outer" })).toMatchObject({ ok: true });
  const file = join(repo, "workflows/weekly_groups.yaml");
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace("$customers.rows", "$custmers.rows"));
  const reports = await validateRepo({ repoDir: repo, cube: cube.cube }, everyCommand);
  expect(reports).toContainEqual({
    file: "workflows/weekly_groups.yaml",
    problems: ["grouped uses $custmers, which is no input or step."],
  });
});

it("runs on a routine for the day it is due, and reports what it gives", async () => {
  await publish({ ...GROUPS, steps: GROUPS.steps.slice(0, 3) });
  const task = { name: "workflow:weekly_groups", input: { from: "$due-7d", to: "$due" } };
  const routine = { name: "Groups", schedule: "0 9 * * 1", task };
  const wrong = { ...task, input: { from: "$duty" } };
  expect(await run("routine.create", { ...routine, task: wrong })).toMatchObject(
    REFUSED("invalid_input", "from must be a date"),
  );
  const { id } = answer(RoutineView, await run("routine.create", routine));
  at = new Date("2026-11-24T04:30:00.000Z"); // Late on Monday the 23rd.
  expect(await dueRoutines(as(), undefined, async () => Promise.resolve(as()))).toBe(1);
  expect(cube.queries.at(-1)).toMatchObject({
    timeDimensions: [{ dateRange: ["2026-11-16", "2026-11-23"] }],
  });
  const item = answer(InboxItem, await run("inbox.get", { id: `routine-${id}` }));
  expect(item.messages.at(-1)?.text).toBe(
    "Groups\nchange_per_period: 3 · Group name (AI): Regulars\n\nNote: Orders grew by about 3 per week.",
  );
});

it("starts a routine's next run while a step of the last one still waits for a yes", async () => {
  await publish();
  const task = { name: "workflow:weekly_groups", input: { from: "$due-7d" } };
  await run("routine.create", { name: "Groups", schedule: "0 9 * * 1", task });
  const due = async (when: string) => {
    at = new Date(when);
    return dueRoutines(as(), undefined, async () => Promise.resolve(as()));
  };
  expect([await due("2026-11-23T15:00:00.000Z"), await due("2026-11-30T15:00:00.000Z")]).toEqual([
    1, 1,
  ]);
  expect((await asks()).map(({ source }) => source)).toEqual(["workflow", "workflow"]);
});
