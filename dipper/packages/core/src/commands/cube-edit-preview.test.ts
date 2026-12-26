// What draft.preview shows of an edit of a cube's file (concept/metrics.md#changing-the-model): the
// file now and as drafted, the numbers it moves before and after, and why any has none.
import { beforeEach, expect, it } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { resultOf } from "../calls/command.ts";
import type { Context } from "../command.ts";
import { CubeEditPreviewResult } from "../cubes/edit-told.ts";
import { runCommand } from "../registry.ts";
import { replyForModel } from "../reply-for-model.ts";
import { commitAll } from "../test/client-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";

const fake = fakeCube(resetCube);
const FILE = "model/cubes/orders.yml";
const COUNT = "        type: count\n        meta:";
const POLICY = "    access_policy:\n";

let repoDir: string;
let who: Context;

const members = (names: readonly string[]) =>
  names.map((name) => ({ name: `orders.${name}`, kind: "measure" as const }));

/** What the person can query now, and as drafted. */
function visible(now: readonly string[], drafted: readonly string[]): void {
  fake.members.delete("finance");
  fake.members.set("everyone", members(now));
  fake.draftMembers.set("everyone", members(drafted));
}

/** Cube answers each check of a member, then these numbers in order: as drafted, then as it is now. */
function answers(numbers: readonly (number | undefined)[]): void {
  const left = [...numbers];
  fake.replies.push(
    ...Array.from({ length: 30 }, () => (query: unknown) => {
      const asked = parsedQuery(query);
      // Validation asks for one row. A normal preview has Cube's default row limit.
      const value = asked.limit === 1 ? 1 : left.shift();
      return value === undefined
        ? undefined
        : cubeReply([Object.fromEntries(asked.measures.map((name) => [name, value]))], {
            measures: Object.fromEntries(asked.measures.map((name) => [name, name])),
          });
    }),
  );
}

const Asked = Type.Object({
  measures: Type.Optional(Type.Array(Type.String())),
  limit: Type.Optional(Type.Number()),
});

function parsedQuery(query: unknown): { measures: string[]; limit: number | undefined } {
  const { measures = [], limit } = Value.Parse(Asked, query);
  return { measures, limit };
}

async function previewOf(edits: readonly (readonly [string, string])[], cube = "orders") {
  resultOf(
    await runCommand(
      "cube.edit",
      { cube, edits: edits.map(([old, next]) => ({ old, new: next })) },
      who,
    ),
  );
  const outcome = await runCommand("draft.preview", { kind: "cube.edit", name: cube }, who);
  return Value.Parse(CubeEditPreviewResult, resultOf(outcome));
}

beforeEach(async () => {
  repoDir = await repoWithModel();
  who = authorIn(fake, "omar@acme.com", repoDir);
});

const total = (name: string, value: number) => ({
  total: { rows: [{ [`orders.${name}`]: value }] },
  byMonth: null,
});

it("shows the file now and as drafted, and a changed metric before and after", async () => {
  visible(["count"], ["count"]);
  answers([7, 10]);
  const preview = await previewOf([
    [COUNT, `        type: count\n        filters: [{ sql: "{CUBE}.paid" }]\n        meta:`],
  ]);
  expect(preview.files).toEqual([
    {
      file: FILE,
      before: ORDERS,
      text: ORDERS.replace(
        COUNT,
        `        type: count\n        filters: [{ sql: "{CUBE}.paid" }]\n        meta:`,
      ),
    },
  ]);
  expect(await ordersIn(repoDir)).toBe(ORDERS);
  expect(preview.numbers).toMatchObject([
    {
      cube: "orders",
      change: "changed",
      metrics: ["orders.count"],
      before: total("count", 10),
      after: total("count", 7),
    },
  ]);
  expect(preview.noNumbers).toEqual([]);
});

it("shows an added metric's numbers as drafted, and none from before", async () => {
  visible(["count"], ["count", "paid"]);
  answers([4]);
  const preview = await previewOf([
    ["    dimensions:\n", "      - name: paid\n        type: count\n    dimensions:\n"],
  ]);
  expect(preview.numbers).toMatchObject([
    {
      change: "added",
      metrics: ["orders.paid"],
      before: null,
      after: total("paid", 4),
    },
  ]);
  expect(preview.noNumbers).toEqual([]);
});

it("shows a removed metric's numbers as they are now", async () => {
  const spare = "      - name: spare\n        type: count\n";
  await writeFile(
    join(repoDir, FILE),
    ORDERS.replace("    dimensions:\n", `${spare}    dimensions:\n`),
  );
  await commitAll(repoDir, "Add spare");
  visible(["count", "spare"], ["count"]);
  answers([12]);
  const preview = await previewOf([[spare, ""]]);
  expect(preview.numbers).toMatchObject([
    { change: "removed", metrics: ["orders.spare"], before: total("spare", 12), after: null },
  ]);
  expect(preview.noNumbers).toEqual([]);
});

it("shows every metric a change to what the cube reads may move", async () => {
  visible(["count"], ["count"]);
  answers([5, 9]);
  const preview = await previewOf([
    ["sql_table: lake.marts.fct_orders", "sql: SELECT * FROM lake.marts.fct_orders WHERE paid"],
  ]);
  expect(preview.numbers).toMatchObject([
    {
      change: "reached",
      metrics: ["orders.count"],
      before: total("count", 9),
      after: total("count", 5),
    },
  ]);
  // The cost is absent from the caller's member list.
  expect(preview.noNumbers.join(" ")).toContain("You can't query orders.cogs");
});

async function joinedCost(): Promise<void> {
  const text = ORDERS.replace("sql: cost", 'sql: "{products}.cost"');
  await writeFile(join(repoDir, FILE), text);
  await commitAll(repoDir, "Read cost from the products table");
  visible(["count", "cogs"], ["count", "cogs"]);
  answers([5, 9]);
}

it("follows a raw column of a joined cube when its table changes", async () => {
  await joinedCost();
  const preview = await previewOf([["dim_products", "dim_products_v2"]], "products");
  expect(preview.numbers).toMatchObject([
    {
      change: "reached",
      metrics: ["orders.cogs"],
      before: total("cogs", 9),
      after: total("cogs", 5),
    },
  ]);
});

it("follows a raw column of a joined cube when the join changes", async () => {
  await joinedCost();
  const preview = await previewOf([["many_to_one", "one_to_one"]]);
  expect(preview.numbers).toMatchObject([
    {
      change: "reached",
      metrics: ["orders.cogs"],
      before: total("cogs", 9),
      after: total("cogs", 5),
    },
  ]);
});

it("shows a metric that reads a changed one, and leaves out one that doesn't", async () => {
  const text = ORDERS.replace(
    "    dimensions:\n",
    `      - name: doubled\n        sql: "{count} * 2"\n        type: number\n    dimensions:\n`,
  );
  await writeFile(join(repoDir, FILE), text);
  await commitAll(repoDir, "Add doubled");
  visible(["count", "cogs", "doubled"], ["count", "cogs", "doubled"]);
  answers([7, 10, 14, 20]);
  const preview = await previewOf([
    [COUNT, `        type: count_distinct\n        sql: id\n        meta:`],
  ]);
  expect(preview.numbers).toMatchObject([
    { change: "changed", metrics: ["orders.count"] },
    {
      change: "reached",
      metrics: ["orders.doubled"],
      before: total("doubled", 20),
      after: total("doubled", 14),
    },
  ]);
});

it("counts the rows an added segment keeps", async () => {
  visible(["count"], ["count"]);
  fake.draftMembers.get("everyone")?.push({ name: "orders.paid_orders", kind: "segment" });
  answers([3]);
  const preview = await previewOf([
    [POLICY, `    segments:\n      - name: paid_orders\n        sql: "{CUBE}.paid"\n${POLICY}`],
  ]);
  expect(preview.numbers).toMatchObject([
    {
      change: "added",
      segment: "orders.paid_orders",
      metrics: ["orders.count"],
      before: null,
      after: total("count", 3),
    },
  ]);
  expect(fake.queries.at(-1)).toMatchObject({ segments: ["orders.paid_orders"] });
});

const PAID = '    segments:\n      - name: paid_orders\n        sql: "{CUBE}.paid"\n';

async function ordersWithSegment(): Promise<void> {
  await writeFile(join(repoDir, FILE), ORDERS.replace(POLICY, PAID + POLICY));
  await commitAll(repoDir, "Add paid orders");
  visible(["count"], ["count"]);
  for (const list of [fake.members, fake.draftMembers]) {
    list.get("everyone")?.push({ name: "orders.paid_orders", kind: "segment" });
  }
}

it("compares the same metric for a changed segment on both sides", async () => {
  await ordersWithSegment();
  answers([3, 8]);
  const preview = await previewOf([["{CUBE}.paid", "{CUBE}.paid AND NOT {CUBE}.refunded"]]);
  expect(preview.numbers).toMatchObject([
    {
      segment: "orders.paid_orders",
      change: "changed",
      before: total("count", 8),
      after: total("count", 3),
    },
  ]);
});

it("shows the effect on a segment as well as the total when the cube changes tables", async () => {
  await ordersWithSegment();
  answers([10, 10, 7, 4]);
  const preview = await previewOf([["fct_orders", "fct_orders_v2"]]);
  expect(preview.numbers).toMatchObject([
    { metrics: ["orders.count"], before: total("count", 10), after: total("count", 10) },
    {
      segment: "orders.paid_orders",
      change: "reached",
      before: total("count", 4),
      after: total("count", 7),
    },
  ]);
});

it("says why a dimension, a title, and who sees the cube have no numbers", async () => {
  visible(["count"], ["count"]);
  fake.draftMembers.get("everyone")?.push({ name: "orders.email", kind: "dimension" });
  answers([]);
  const preview = await previewOf([
    ["title: Orders\n", "title: Order count\n"],
    ["sql: customer_email", "sql: lower(customer_email)"],
    ["      - group: finance\n", "      - group: sales\n"],
  ]);
  expect(preview.numbers).toEqual([]);
  const why = preview.noNumbers.join("\n");
  expect(why).toContain("orders.email is a dimension");
  expect(why).toContain("draft.query");
  expect(why).toContain("orders.count only gets another title");
  expect(why).toContain("who can see orders");
});

it("does not recalculate the cube when only its date description changes", async () => {
  const dated = ORDERS.replace("    joins:", "    meta: { date: placed }\n    joins:").replace(
    "    dimensions:\n",
    "    dimensions:\n      - name: placed\n        description: Placed\n        type: time\n        sql: placed_at\n",
  );
  await writeFile(join(repoDir, FILE), dated);
  await commitAll(repoDir, "Set the date");
  visible(["count"], ["count"]);
  for (const list of [fake.members, fake.draftMembers]) {
    list.get("everyone")?.push({ name: "orders.placed", kind: "dimension", type: "time" });
  }
  answers([2, 2, 2, 2]);
  const preview = await previewOf([["description: Placed", "description: Date placed"]]);
  expect(preview.numbers).toEqual([]);
  expect(preview.noNumbers.join(" ")).toContain("orders.placed");
  expect(preview.noNumbers.join(" ")).not.toContain("new values");
  expect(fake.queries).toMatchObject([{ limit: 1 }]);
});

it("does not rerun a metric or its readers when only its description changes", async () => {
  const text = ORDERS.replace(
    "    dimensions:\n",
    '      - name: doubled\n        sql: "{count} * 2"\n        type: number\n    dimensions:\n',
  );
  await writeFile(join(repoDir, FILE), text);
  await commitAll(repoDir, "Add doubled");
  visible(["count", "doubled"], ["count", "doubled"]);
  answers([10, 10, 20, 20]);
  const preview = await previewOf([
    ["Orders placed, less those", "Orders placed, excluding those"],
  ]);
  expect(preview.numbers).toEqual([]);
  expect(preview.noNumbers.join(" ")).toContain("orders.count");
  expect(fake.queries).toMatchObject([{ limit: 1 }]);
});

it("says so when the draft changes only the file's comments", async () => {
  visible(["count"], ["count"]);
  answers([]);
  const preview = await previewOf([["# Acme's orders.", "# Every order Acme took."]]);
  expect(preview.numbers).toEqual([]);
  expect(preview.noNumbers).toEqual([
    "No metric or segment calculation changed, so there are no numbers to compare.",
  ]);
  expect(preview.files[0]?.text).toStartWith("# Every order Acme took.");
});

it("says Cube couldn't run the metric as it is now, and still shows the draft", async () => {
  visible(["count"], ["count"]);
  answers([7]);
  const preview = await previewOf([
    [COUNT, "        type: count_distinct\n        sql: id\n        meta:"],
  ]);
  expect(preview.numbers).toMatchObject([{ before: null, after: total("count", 7) }]);
  expect(preview.noNumbers.join(" ")).toContain("Cube couldn't run orders.count as published");
});

it("keeps a healthy metric when the published query fails for another metric", async () => {
  visible(["count", "cogs"], ["count", "cogs"]);
  // Draft group succeeds. Published group fails, then just the cost fails on its own.
  answers([7, undefined, 10, undefined]);
  const preview = await previewOf([
    [COUNT, "        type: count_distinct\n        sql: id\n        meta:"],
    ["sql: cost", "sql: cost * 2"],
  ]);
  expect(preview.numbers).toMatchObject([
    { metrics: ["orders.count"], before: total("count", 10), after: total("count", 7) },
    { metrics: ["orders.cogs"], before: null, after: total("cogs", 7) },
  ]);
  expect(preview.numbers[0]?.after?.total.columns.map(({ name }) => name)).toEqual([
    "orders.count",
  ]);
  expect(preview.numbers[0]?.after?.total.rows).toEqual([{ "orders.count": 7 }]);
  expect(preview.noNumbers.join(" ")).toContain("orders.cogs as published");
  expect(preview.noNumbers.join(" ")).not.toContain("orders.count");
  expect(fake.queries.filter((query) => parsedQuery(query).limit !== 1)).toHaveLength(4);
});

it("shows both versions of a view's file without returning data", async () => {
  const before =
    "views:\n  - name: totals\n    title: Totals\n    cubes:\n      - join_path: orders\n        includes: [count]\n";
  const file = "model/views/totals.yml";
  await mkdir(join(repoDir, "model/views"), { recursive: true });
  await writeFile(join(repoDir, file), before);
  await commitAll(repoDir, "Add totals view");
  fake.members.set("everyone", [{ name: "totals.count", kind: "measure" }]);
  answers([]);
  resultOf(
    await runCommand(
      "cube.view.edit",
      { view: "totals", edits: [{ old: "Totals", new: "Order totals" }] },
      who,
    ),
  );
  const preview = resultOf(
    await runCommand("draft.preview", { kind: "cube.view.edit", name: "totals" }, who),
  );
  expect(preview).toMatchObject({
    files: [{ file, before, text: before.replace("Totals", "Order totals") }],
    version: 1,
  });
  expect(preview).not.toHaveProperty("numbers");
});

it("uses each version's own date when the cube starts counting by a different time dimension", async () => {
  const dates = ["placed", "paid"];
  const timeFields = dates
    .map((date) => `      - name: ${date}\n        type: time\n        sql: ${date}_at\n`)
    .join("");
  const dated = ORDERS.replace("    joins:", "    meta: { date: placed }\n    joins:").replace(
    "    dimensions:\n",
    `    dimensions:\n${timeFields}`,
  );
  await writeFile(join(repoDir, FILE), dated);
  await commitAll(repoDir, "Add order dates");
  visible(["count"], ["count"]);
  for (const list of [fake.members, fake.draftMembers]) {
    for (const date of dates) {
      list.get("everyone")?.push({ name: `orders.${date}`, kind: "dimension", type: "time" });
    }
  }
  answers([7, 7, 10, 10]);
  const preview = await previewOf([["date: placed", "date: paid"]]);
  expect(preview.numbers).toMatchObject([
    {
      change: "reached",
      metrics: ["orders.count"],
      before: { total: { rows: [{ "orders.count": 10 }] } },
      after: { total: { rows: [{ "orders.count": 7 }] } },
    },
  ]);
  expect(fake.queries).toMatchObject(
    ["paid", "paid", "placed", "placed"].map((date) => ({
      timeDimensions: [{ dimension: `orders.${date}` }],
    })),
  );
});

it("does not query a changed metric unless this person can read both versions", async () => {
  visible(["count"], ["count", "cogs"]);
  answers([]);
  const preview = await previewOf([["sql: cost", "sql: cost * 2"]]);
  expect(preview.numbers).toEqual([]);
  expect(preview.noNumbers).toEqual(["You can't query orders.cogs as published."]);
  // Only Cube's one-row check, never the before/after totals.
  expect(fake.queries).toMatchObject([{ limit: 1 }]);
});

it("keeps a model's copy of very long files small when the edit is near the end", () => {
  const before = `${"# No change.\n".repeat(4100)}title: Old\n`;
  const text = before.replace("title: Old", "title: New");
  const envelope = {
    ok: true as const,
    result: { files: [{ file: FILE, before, text }], numbers: [] },
  };
  const reply = replyForModel("draft.preview", envelope);
  expect(JSON.stringify(reply).length).toBeLessThan(500);
  expect(reply).toMatchObject({
    result: {
      files: [
        {
          file: FILE,
          diff: "... 4098 unchanged\n # No change.\n # No change.\n-title: Old\n+title: New",
        },
      ],
    },
  });
  expect(envelope.result.files).toEqual([{ file: FILE, before, text }]);
});

it("runs only the first of a large cube's metrics, and names the rest", async () => {
  const names = Array.from({ length: 40 }, (_, at) => `m${String(at)}`);
  const more = names.map((name) => `      - name: ${name}\n        type: count\n`).join("");
  await writeFile(
    join(repoDir, FILE),
    ORDERS.replace("    dimensions:\n", `${more}    dimensions:\n`),
  );
  await commitAll(repoDir, "Add many");
  visible(["count", ...names], ["count", ...names]);
  answers([5, 9]);
  const preview = await previewOf([["fct_orders", "fct_orders_v2"]]);
  expect(preview.numbers).toHaveLength(1);
  expect(preview.numbers[0]?.metrics.length).toBeLessThanOrEqual(12);
  expect(preview.noNumbers.join(" ")).toContain("orders.m20");
  expect(preview.noNumbers.join(" ")).toContain("and 18 more");
  // One read of the drafted model, and one of the published.
  expect(fake.queries).toHaveLength(2);
  // An AI model reads a long file as its changed lines, after the numbers.
  const reply = replyForModel("draft.preview", {
    ok: true,
    result: {
      ...preview,
      files: [
        { file: FILE, before: "a: 1\n".repeat(2000), text: `${"a: 1\n".repeat(2000)}b: 2\n` },
      ],
    },
  });
  expect(reply).toMatchObject({
    result: {
      numbers: [{ change: "reached" }],
      files: [{ file: FILE, diff: "... 1998 unchanged\n a: 1\n a: 1\n+b: 2" }],
    },
  });
});
